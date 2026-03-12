#!/usr/bin/env node
/**
 * Forced alignment: lyrics.txt + audio.mp3 → Aeneas → song.json slides
 *
 * Replaces speech-recognition-based lyrics with accurate text + timing.
 * Requires lyrics.txt (one fragment per line; blank line = new fragment).
 *
 * Pipeline:
 *   lyrics.txt + (audio.wav 16kHz mono | audio.mp3) → Aeneas → alignment.json → slides → song.json
 *   Prefer audio.wav when present (from import: ffmpeg 16kHz mono); else convert MP3 to temp WAV.
 *
 * Dependencies: Python 3, aeneas (pip install aeneas), ffmpeg (for duration)
 * Backward compatible: only updates slides in song.json; existing fields preserved.
 */
import { unlinkSync } from "fs";
import { readFile, writeFile, stat } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import { execFileSync } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const AUDIO_FILE = "audio.mp3";
const AUDIO_WAV = "audio.wav";
const LYRICS_FILE = "lyrics.txt";
const ALIGNMENT_OUTPUT = "alignment.json";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    i += 1;
  }
  return args;
}

function assertSafeSlug(slug) {
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    throw new Error("--slug must be alphanumeric and hyphens only.");
  }
  return slug;
}

function readAudioDuration(audioPath) {
  try {
    const out = execFileSync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      audioPath
    ]);
    const d = Number(out.toString().trim());
    if (Number.isFinite(d) && d > 0) return Number(d.toFixed(3));
  } catch {}
  return null;
}

/** Aeneas 使用 WAV；若為 MP3 則轉成 16kHz mono 暫存檔（與 import 產生的 audio.wav 規格一致）。 */
function ensureWavForAeneas(audioPath, songDir) {
  const ext = path.extname(audioPath).toLowerCase();
  if (ext === ".wav") return { path: audioPath, cleanup: null };
  const wavPath = path.join(songDir, "_align_temp.wav");
  const result = spawnSync("ffmpeg", [
    "-y", "-i", audioPath,
    "-vn", "-acodec", "pcm_s16le", "-ar", "16000", "-ac", "1",
    "-f", "wav",
    wavPath
  ], { stdio: "pipe", encoding: "utf8" });
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`ffmpeg MP3→WAV failed: ${err.slice(-300)}`);
  }
  return { path: wavPath, cleanup: () => unlinkSync(wavPath) };
}

/**
 * Run Aeneas execute_task: audio + text → alignment JSON.
 * Uses WAV (converts MP3 via ffmpeg if needed). Config: plain text, one fragment per line.
 * pythonPath: optional path to Python (e.g. .venv-aeneas/bin/python for Python 3.11 + aeneas).
 */
function runAeneas(audioPath, lyricsPath, outputPath, songDir, language = "zh", pythonPath = null) {
  const { path: aeneasAudioPath, cleanup } = ensureWavForAeneas(audioPath, songDir);
  try {
    const config = `task_language=${language}|is_text_type=plain|os_task_file_format=json`;
    const python = pythonPath
      ? path.resolve(ROOT_DIR, pythonPath)
      : path.join(ROOT_DIR, ".venv", "bin", "python");
    const args = [aeneasAudioPath, lyricsPath, config, outputPath];
    let result = spawnSync(python, ["-m", "aeneas.tools.execute_task", ...args], {
      stdio: "pipe",
      encoding: "utf8",
      cwd: ROOT_DIR
    });
    if (result.status === 127 || result.error?.code === "ENOENT") {
      result = spawnSync("python3", ["-m", "aeneas.tools.execute_task", ...args], {
        stdio: "pipe",
        encoding: "utf8",
        cwd: ROOT_DIR
      });
    }
    if (result.status === 127 || result.error?.code === "ENOENT") {
      result = spawnSync("python", ["-m", "aeneas.tools.execute_task", ...args], {
        stdio: "pipe",
        encoding: "utf8",
        cwd: ROOT_DIR
      });
    }
    if (result.status !== 0 && /Both the C extension and the pure Python code failed/i.test((result.stderr || result.stdout || ""))) {
      throw new Error(
        "Aeneas alignment failed (pure Python path). Try Python 3.11: python3.11 -m venv .venv-aeneas && .venv-aeneas/bin/pip install \"numpy<2\" aeneas && npm run mp3-to-alignment -- --slug " + path.basename(songDir) + " --python .venv-aeneas/bin/python"
      );
    }
    if (result.status !== 0) {
      const err = (result.stderr || result.stdout || "").trim();
      if (/No module named ['"]?aeneas['"]?/i.test(err)) {
        throw new Error("Aeneas not installed. Install with: pip install py3-aeneas");
      }
      throw new Error(`Aeneas alignment failed: ${err || `exit ${result.status}`}`);
    }
  } finally {
    if (cleanup) cleanup();
  }
}

/** 單句最長允許秒數，避免 Aeneas 誤把整段間奏算進一句。 */
const MAX_PHRASE_DURATION = 45;

/**
 * Parse Aeneas JSON: { "fragments": [ { "begin", "end", "lines": [...] }, ... ] }
 * Convert to slides: [{ text, startTime, endTime }].
 * 若某句 end - begin 過長則截斷，避免歌詞與音訊對不上。
 */
function alignmentJsonToSlides(rawJson) {
  const data = JSON.parse(rawJson);
  const fragments = data?.fragments ?? [];
  const slides = [];
  for (let i = 0; i < fragments.length; i += 1) {
    const frag = fragments[i];
    const begin = frag.begin != null ? String(frag.begin).trim() : "";
    const end = frag.end != null ? String(frag.end).trim() : "";
    const lines = Array.isArray(frag.lines) ? frag.lines : [];
    const text = lines.map((l) => String(l ?? "").trim()).filter(Boolean).join("\n");
    if (!text) continue;
    const startTime = Number(begin);
    if (!Number.isFinite(startTime) || startTime < 0) continue;
    let endTime = Number(end);
    if (!Number.isFinite(endTime) || endTime <= startTime) {
      const next = fragments[i + 1];
      const nextBegin = next != null && next.begin != null ? Number(String(next.begin).trim()) : NaN;
      endTime = Number.isFinite(nextBegin) ? nextBegin : startTime + 10;
    }
    if (endTime - startTime > MAX_PHRASE_DURATION) {
      endTime = Number((startTime + MAX_PHRASE_DURATION).toFixed(3));
    }
    slides.push({
      text,
      startTime: Number(startTime.toFixed(3)),
      endTime: Number(endTime.toFixed(3))
    });
  }
  if (slides.length > 0 && slides[0].startTime !== 0) {
    slides[0].startTime = 0;
  }
  return slides;
}

/** 每 N 句合併為一屏：第一句的 startTime，最後一句的 endTime，文字用換行拼接。 */
function mergeSlidesByLines(slides, linesPerSlide) {
  const n = Math.max(1, Math.floor(Number(linesPerSlide) || 1));
  if (n <= 1) return slides;
  const merged = [];
  for (let i = 0; i < slides.length; i += n) {
    const chunk = slides.slice(i, i + n);
    const text = chunk.map((s) => s.text).filter(Boolean).join("\n");
    const startTime = chunk[0]?.startTime ?? 0;
    const endTime = chunk[chunk.length - 1]?.endTime ?? null;
    merged.push({
      text,
      startTime: Number(startTime.toFixed(3)),
      ...(Number.isFinite(endTime) ? { endTime: Number(endTime.toFixed(3)) } : {})
    });
  }
  return merged;
}

function usage() {
  console.log(`
Forced alignment: lyrics.txt + audio.mp3 → song.json slides

Usage:
  node scripts/mp3-to-alignment.mjs --slug <song-slug> [options]

Options:
  --slug       Required. Song directory under songs/ (e.g. youtube-demo).
  --lyrics     Path to lyrics file. Default: songs/<slug>/lyrics.txt
  --language        Language code for Aeneas (default: zh).
  --lines-per-slide Merge every N lines into one screen (default: 4). Use 1 for one line per screen.
  --python          Path to Python with aeneas (e.g. .venv-aeneas/bin/python). Use if
                    alignment fails with "pure Python code failed" (Python 3.11 + numpy<2).

Requirements:
  - songs/<slug>/audio.wav (16kHz mono) or audio.mp3
  - songs/<slug>/lyrics.txt (or --lyrics path)
  - Python with aeneas: pip install aeneas
  - ffmpeg (for duration)

Lyrics format: plain text, one line per fragment (phrase/sentence).
  Blank lines start a new fragment. Output slides keep your exact text
  and get startTime from forced alignment.

Backward compatible: only slides in song.json are replaced; title,
artist, duration, sourceUrl are preserved.
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const slug = assertSafeSlug(String(args.slug ?? ""));
  const songDir = path.join(SONGS_DIR, slug);
  const audioWavPath = path.join(songDir, AUDIO_WAV);
  const audioMp3Path = path.join(songDir, AUDIO_FILE);
  let audioPath;
  try {
    await stat(audioWavPath);
    audioPath = audioWavPath;
  } catch {
    audioPath = audioMp3Path;
    await stat(audioPath);
  }
  const manifestPath = path.join(songDir, "song.json");
  const lyricsPath = args.lyrics ? path.resolve(String(args.lyrics)) : path.join(songDir, LYRICS_FILE);
  const alignmentPath = path.join(songDir, ALIGNMENT_OUTPUT);
  const language = String(args.language || "zh").trim() || "zh";

  await stat(lyricsPath);

  let manifest = {};
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }

  const pythonPath = args.python ? String(args.python).trim() : null;
  console.log("Running Aeneas forced alignment…");
  runAeneas(audioPath, lyricsPath, alignmentPath, songDir, language, pythonPath);

  const rawJson = await readFile(alignmentPath, "utf8");
  let slides = alignmentJsonToSlides(rawJson);
  const linesPerSlide = Math.max(1, Math.floor(Number(args["lines-per-slide"]) || 4));
  slides = mergeSlidesByLines(slides, linesPerSlide);
  if (slides.length === 0) {
    throw new Error("No fragments in alignment output. Check lyrics.txt format (one phrase per line).");
  }

  const duration = readAudioDuration(audioPath) ?? manifest.duration ?? null;
  const updated = {
    ...manifest,
    duration,
    slides
  };
  await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");

  console.log("Updated song.json");
  console.log("Slides:", slides.length);
  console.log("Duration:", duration ?? "(not detected)");
  console.log("Use /present and /remote for playback; slide switching uses aligned startTime.");
}

main().catch((err) => {
  if (err.code === "ENOENT") {
    console.error("Missing file. Ensure audio.wav or audio.mp3 and lyrics.txt exist for the slug.");
  }
  console.error(err.message);
  process.exitCode = 1;
});

