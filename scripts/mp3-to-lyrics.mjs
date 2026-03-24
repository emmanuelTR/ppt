#!/usr/bin/env node
import { readFile, stat, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync, spawnSync } from "child_process";
import { serializeLrc } from "../lib/lyrics-engine.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const AUDIO_FILE = "audio.mp3";
const LYRICS_TEXT_FILE = "lyrics.txt";
const LRC_OUTPUT_FILE = "lyrics.lrc";
const TRANSCRIPT_FILE = "whisper-transcript.json";
const GEMINI_ALIGNMENT_FILE = "gemini-alignment.json";
const GPT_VALIDATION_FILE = "gpt-validation.json";

const WHISPER_MODEL = "large-v3-turbo";
const GEMINI_MODEL = "gemini-2.0-flash";
const GPT_MODEL = "gpt-5.4";

async function loadEnvLocal() {
  try {
    const envPath = path.join(ROOT_DIR, ".env.local");
    const content = await readFile(envPath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const index = trimmed.indexOf("=");
      if (index <= 0) continue;
      const key = trimmed.slice(0, index).trim();
      let value = trimmed.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  } catch {}
}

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
    throw new Error("--slug 只能包含字母、数字和连字符。");
  }
  return slug;
}

function readAudioDuration(audioPath) {
  try {
    const out = execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioPath
    ]);
    const duration = Number(out.toString().trim());
    if (Number.isFinite(duration) && duration > 0) {
      return Number(duration.toFixed(3));
    }
  } catch {}
  return null;
}

function parseJsonResponse(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function normalizeLyricText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSegments(data) {
  const segments = Array.isArray(data?.segments) ? data.segments : [];
  return segments
    .map((segment, index) => ({
      id: index,
      start: Number(segment.start),
      end: Number(segment.end),
      text: normalizeLyricText(segment.text)
    }))
    .filter((segment) => Number.isFinite(segment.start) && Number.isFinite(segment.end) && segment.text);
}

function normalizeAlignedEntries(items) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => ({
      id: index,
      startTime: Number(item.startTime ?? item.time ?? item.start ?? 0),
      text: normalizeLyricText(item.text)
    }))
    .filter((item) => Number.isFinite(item.startTime) && item.startTime >= 0 && item.text)
    .sort((a, b) => a.startTime - b.startTime)
    .map((item, index) => ({ ...item, id: index, startTime: Number(item.startTime.toFixed(3)) }));
}

function buildSlidesFromEntries(entries, linesPerSlide) {
  const size = Math.max(1, Number(linesPerSlide) || 4);
  const slides = [];
  for (let i = 0; i < entries.length; i += size) {
    const chunk = entries.slice(i, i + size);
    if (chunk.length === 0) continue;
    slides.push({
      text: chunk.map((entry) => entry.text).join("\n"),
      startTime: chunk[0].startTime,
      endTime: chunk[chunk.length - 1]?.startTime ?? chunk[0].startTime
    });
  }
  if (slides.length > 0 && slides[0].startTime !== 0) {
    slides[0].startTime = 0;
  }
  return slides;
}

function runMlxWhisper(audioPath, outputPath, language) {
  const script = String.raw`
import json
import sys
from mlx_whisper import transcribe

audio_path = sys.argv[1]
out_path = sys.argv[2]
language = sys.argv[3] or None
result = transcribe(
    audio_path,
    path_or_hf_repo="${WHISPER_MODEL}",
    language=language,
    word_timestamps=False,
)
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(result, fh, ensure_ascii=False, indent=2)
`;

  const pythonCandidates = [
    path.join(ROOT_DIR, ".venv", "bin", "python"),
    "python3",
    "python"
  ];

  let lastError = "";
  for (const python of pythonCandidates) {
    const result = spawnSync(python, ["-c", script, audioPath, outputPath, language || ""], {
      stdio: "pipe",
      encoding: "utf8",
      cwd: ROOT_DIR
    });

    if (result.status === 0) {
      return;
    }

    lastError = (result.stderr || result.stdout || "").trim() || `exit ${result.status}`;
  }

  throw new Error(`MLX Whisper 转写失败: ${lastError}`);
}

async function callGeminiAlignment(apiKey, lyricsText, segments) {
  const prompt = [
    "You align worship-song lyrics to transcript timestamps.",
    "Return JSON only.",
    "Output format: [{\"startTime\":12.34,\"text\":\"lyric line\"}]",
    "Rules:",
    "- Use the provided lyrics text as the canonical wording.",
    "- Use transcript timestamps only for timing.",
    "- One output item per lyric line.",
    "- Preserve lyric order exactly.",
    "- startTime must be seconds as numbers.",
    "- Do not include commentary.",
    "Lyrics text:",
    lyricsText,
    "Transcript segments JSON:",
    JSON.stringify(segments)
  ].join("\n");

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json"
        }
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini 对齐失败 ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("\n") || "";
  return parseJsonResponse(text);
}

async function callGptValidation(apiKey, lyricsText, segments, alignedEntries) {
  const system = [
    "You validate lyric-to-audio alignment for a worship presentation pipeline.",
    "Return JSON only.",
    "Output format: [{\"startTime\":12.34,\"text\":\"lyric line\"}]",
    "Rules:",
    "- Keep the canonical lyric wording from the provided lyrics text.",
    "- Fix obvious timestamp mistakes.",
    "- Ensure times are monotonically increasing.",
    "- Keep one item per lyric line.",
    "- No commentary."
  ].join("\n");

  const user = JSON.stringify({
    canonicalLyrics: lyricsText,
    transcriptSegments: segments,
    geminiAlignment: alignedEntries
  });

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: GPT_MODEL,
      temperature: 0.1,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    })
  });

  if (!response.ok) {
    throw new Error(`GPT 校验失败 ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content || "";
  return parseJsonResponse(text);
}

function usage() {
  console.log(`
AI 预处理：MP3 → Whisper timestamps → Gemini alignment → GPT validation → lyrics.lrc

用法:
  node scripts/mp3-to-lyrics.mjs --slug <歌曲目录名> [选项]

选项:
  --slug      必填，songs/ 下的目录名
  --lyrics    可选，歌词文本路径；默认 songs/<slug>/lyrics.txt
  --language  可选，语种代码，如 zh / en
  --lines     可选，同时生成 song.json slides 时每页几行，默认 4

环境变量:
  GEMINI_API_KEY
  OPENAI_API_KEY

说明:
  - AI 只在预处理阶段运行
  - 播放阶段只读取 audio.currentTime 与 lyrics.lrc
  - 输出文件: songs/<slug>/lyrics.lrc
`);
}

async function main() {
  await loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const slug = assertSafeSlug(String(args.slug || ""));
  const linesPerSlide = Math.max(1, parseInt(String(args.lines || 4), 10) || 4);
  const language = args.language ? String(args.language).trim() : "";
  const songDir = path.join(SONGS_DIR, slug);
  const audioPath = path.join(songDir, AUDIO_FILE);
  const manifestPath = path.join(songDir, "song.json");
  const lyricsPath = args.lyrics ? path.resolve(String(args.lyrics)) : path.join(songDir, LYRICS_TEXT_FILE);
  const transcriptPath = path.join(songDir, TRANSCRIPT_FILE);
  const geminiPath = path.join(songDir, GEMINI_ALIGNMENT_FILE);
  const gptPath = path.join(songDir, GPT_VALIDATION_FILE);
  const lrcPath = path.join(songDir, LRC_OUTPUT_FILE);

  await stat(audioPath);
  await stat(lyricsPath);

  const geminiKey = process.env.GEMINI_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!geminiKey) throw new Error("缺少 GEMINI_API_KEY，无法执行对齐。");
  if (!openaiKey) throw new Error("缺少 OPENAI_API_KEY，无法执行 GPT 校验。");

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const lyricsText = (await readFile(lyricsPath, "utf8")).trim();
  if (!lyricsText) throw new Error("歌词文本为空，无法对齐。");

  console.log("1/4 正在用 MLX Whisper large-v3-turbo 转写音频…");
  runMlxWhisper(audioPath, transcriptPath, language);
  const transcript = JSON.parse(await readFile(transcriptPath, "utf8"));
  const segments = normalizeSegments(transcript);
  if (segments.length === 0) throw new Error("Whisper 未生成有效时间戳段落。");

  console.log("2/4 正在用 Gemini Flash 对齐歌词…");
  const geminiAlignment = normalizeAlignedEntries(await callGeminiAlignment(geminiKey, lyricsText, segments));
  if (geminiAlignment.length === 0) throw new Error("Gemini 未返回可用对齐结果。");
  await writeFile(geminiPath, `${JSON.stringify(geminiAlignment, null, 2)}\n`, "utf8");

  console.log("3/4 正在用 GPT-5.4 校验时间轴…");
  const validatedAlignment = normalizeAlignedEntries(
    await callGptValidation(openaiKey, lyricsText, segments, geminiAlignment)
  );
  if (validatedAlignment.length === 0) throw new Error("GPT 未返回可用校验结果。");
  await writeFile(gptPath, `${JSON.stringify(validatedAlignment, null, 2)}\n`, "utf8");

  console.log("4/4 正在生成 lyrics.lrc …");
  await writeFile(lrcPath, serializeLrc(validatedAlignment), "utf8");

  const duration = readAudioDuration(audioPath) ?? manifest.duration ?? null;
  const updatedManifest = {
    ...manifest,
    duration,
    slides: buildSlidesFromEntries(validatedAlignment, linesPerSlide)
  };
  await writeFile(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`, "utf8");

  console.log("预处理完成");
  console.log(`LRC: ${lrcPath}`);
  console.log(`歌词行数: ${validatedAlignment.length}`);
  console.log(`时长: ${duration ?? "(未检测)"}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
