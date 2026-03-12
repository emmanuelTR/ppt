#!/usr/bin/env node
/**
 * 从 YouTube 导入歌曲到敬拜播放器
 *
 * 流程：YouTube → yt-dlp → audio.mp3 → ffmpeg → audio.wav (16kHz mono)
 * 之后可运行 mp3-to-alignment 用 Aeneas 对 lyrics.txt + audio.wav 生成 song.json 时间轴。
 *
 * 依赖：系统已安装 yt-dlp、ffmpeg（ffprobe）
 * 仅用于你已拥有使用权限的素材，请遵守版权与平台条款。
 */
import { mkdir, readFile, stat, writeFile, readdir, rename } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync, spawnSync } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const PLAYLIST_FILE = path.join(ROOT_DIR, "playlist.json");
const AUDIO_MP3 = "audio.mp3";
const AUDIO_WAV = "audio.wav";
const WAV_SAMPLE_RATE = 16000;
const WAV_MONO = 1;

const YOUTUBE_URL_REGEX = /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\/.+/i;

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
    throw new Error("`--slug` 只能包含字母、数字和连字符。");
  }
  return slug;
}

function splitLyricsIntoSlides(rawLyrics) {
  return rawLyrics
    .split(/\n\s*\n/g)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseTimeline(rawTimeline, slideCount) {
  if (!rawTimeline) return [];
  return rawTimeline
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v >= 0)
    .map((v) => Number(v.toFixed(3)))
    .slice(0, slideCount);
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

function readAudioBitrate(audioPath) {
  try {
    const out = execFileSync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=bit_rate",
      "-of", "default=noprint_wrappers=1:nokey=1",
      audioPath
    ]);
    const b = Number(out.toString().trim());
    if (Number.isFinite(b) && b > 0) return Math.round(b / 1000);
  } catch {}
  return null;
}

async function downloadYouTubeAudio(url, songDir, targetMp3Path) {
  const templatePath = path.join(songDir, "%(id)s.%(ext)s");
  const result = spawnSync(
    "yt-dlp",
    [
      "-f", "bestaudio/best",
      "-x",
      "--audio-format", "mp3",
      "--audio-quality", "0",
      "--postprocessor-args", "ffmpeg:-b:a 320k",
      "--no-playlist",
      "-o", templatePath,
      url
    ],
    { stdio: "pipe", encoding: "utf8" }
  );
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`yt-dlp 下载失败: ${err || `exit ${result.status}`}`);
  }
  const files = await readdir(songDir);
  const mp3 = files.find((f) => f.endsWith(".mp3"));
  if (mp3 && path.join(songDir, mp3) !== targetMp3Path) {
    await rename(path.join(songDir, mp3), targetMp3Path);
  }
}

/** MP3 → audio.wav 16kHz mono，供 Aeneas 對齊使用。 */
function mp3ToWav16kMono(mp3Path, wavPath) {
  const result = spawnSync("ffmpeg", [
    "-y", "-i", mp3Path,
    "-vn", "-acodec", "pcm_s16le",
    "-ar", String(WAV_SAMPLE_RATE),
    "-ac", String(WAV_MONO),
    "-f", "wav",
    wavPath
  ], { stdio: "pipe", encoding: "utf8" });
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`ffmpeg MP3→WAV 失败: ${err.slice(-400)}`);
  }
}

function buildSlides(lyricsSlides, timeline, duration) {
  if (lyricsSlides.length === 0) {
    return [{ text: "（请编辑 song.json 添加歌词与时间轴）", startTime: 0 }];
  }
  const computedTimeline = [...timeline];
  if (computedTimeline.length === 0) {
    computedTimeline.push(0);
    if (duration && lyricsSlides.length > 1) {
      const step = duration / lyricsSlides.length;
      for (let i = 1; i < lyricsSlides.length; i += 1) {
        computedTimeline.push(Number((step * i).toFixed(3)));
      }
    }
  }
  return lyricsSlides.map((text, index) => ({
    text,
    startTime: Number.isFinite(computedTimeline[index]) ? computedTimeline[index] : null
  }));
}

async function updatePlaylist(slug, append) {
  if (!append) return;
  const playlist = JSON.parse(await readFile(PLAYLIST_FILE, "utf8"));
  if (!playlist.includes(slug)) {
    playlist.push(slug);
    await writeFile(PLAYLIST_FILE, `${JSON.stringify(playlist, null, 2)}\n`, "utf8");
  }
}

function usage() {
  console.log(`
从 YouTube 导入歌曲（仅限你拥有使用权限的素材）:

  node scripts/import-from-youtube.mjs \\
    --url "https://www.youtube.com/watch?v=xxx" \\
    --slug my-song \\
    --title "歌曲标题" \\
    [--lyrics /path/to/lyrics.txt] \\
    [--timeline 0,24.8,48.6] \\
    [--artist "歌手"] \\
    [--source-url "https://..."] \\
    [--append]

  --url    必填，YouTube 视频/短片链接
  --slug   必填，歌曲目录名（字母、数字、连字符）
  --title  必填，显示标题
  --lyrics 可选，歌词文件（空行分页），不提供则生成占位页
  --timeline 可选，每页开始时间（秒），逗号分隔
  --append 可选，将本首追加到 playlist.json
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const url = String(args.url || "").trim();
  const slug = assertSafeSlug(String(args.slug || ""));
  const title = String(args.title || "").trim();
  const lyricsPath = args.lyrics ? String(args.lyrics).trim() : "";

  if (!url || !YOUTUBE_URL_REGEX.test(url)) {
    usage();
    throw new Error("请提供有效的 YouTube 网址（--url）。");
  }
  if (!title) {
    usage();
    throw new Error("请提供歌曲标题（--title）。");
  }

  const songDir = path.join(SONGS_DIR, slug);
  await mkdir(songDir, { recursive: true });
  const targetMp3Path = path.join(songDir, AUDIO_MP3);
  const targetWavPath = path.join(songDir, AUDIO_WAV);
  const manifestPath = path.join(songDir, "song.json");
  const backgroundPath = path.join(songDir, "background.jpg");

  console.log("正在从 YouTube 下载音频 (yt-dlp → audio.mp3)…");
  await downloadYouTubeAudio(url, songDir, targetMp3Path);
  console.log("正在生成 16kHz 单声道 WAV (ffmpeg → audio.wav)…");
  mp3ToWav16kMono(targetMp3Path, targetWavPath);
  const duration = readAudioDuration(targetMp3Path);
  const bitrateKbps = readAudioBitrate(targetMp3Path);

  let lyricsSlides = [];
  if (lyricsPath) {
    await stat(lyricsPath);
    const text = await readFile(lyricsPath, "utf8");
    lyricsSlides = splitLyricsIntoSlides(text);
  }
  const timeline = parseTimeline(args.timeline || "", lyricsSlides.length);
  const slides = buildSlides(lyricsSlides, timeline, duration);

  const manifest = {
    title,
    artist: typeof args.artist === "string" ? args.artist : "",
    sourceUrl: typeof args["source-url"] === "string" ? args["source-url"] : url,
    duration,
    slides
  };
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  try {
    await stat(backgroundPath);
  } catch {
    await writeFile(backgroundPath, "");
  }

  await updatePlaylist(slug, Boolean(args.append));

  console.log("已导入歌曲:", title);
  console.log("目录:", songDir);
  console.log("歌词页数:", slides.length);
  console.log("音频时长:", duration ?? "未识别，可手工在 song.json 中补充");
  if (bitrateKbps != null) {
    console.log("MP3 位元率:", bitrateKbps, "kbps", bitrateKbps >= 256 ? "(佳)" : bitrateKbps >= 192 ? "(可)" : "（若來源較差屬正常）");
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
