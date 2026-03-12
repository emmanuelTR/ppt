#!/usr/bin/env node
/**
 * MP3 转歌词并与时间轴同步
 * 使用 Whisper 识别音频得到时间轴；可选 --lyrics-from-ai：先用 AI 获取准确歌词，再按切段时间按比例分配到每页（歌词 100% 为参考原文）。
 * 可选 --ai-polish：仅用 AI 修正同音错字（未用 --lyrics-from-ai 时）。
 *
 * 依赖：Python 3.8+、openai-whisper、ffmpeg；--lyrics-from-ai 需 OPENAI_API_KEY（.env.local）
 */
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

async function loadEnvLocal() {
  try {
    const p = path.join(ROOT_DIR, ".env.local");
    const content = await readFile(p, "utf8");
    for (const line of content.split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq > 0) {
        const key = t.slice(0, eq).trim();
        let val = t.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
          val = val.slice(1, -1);
        process.env[key] = val;
      }
    }
  } catch (_) {}
}

const DEFAULT_MODEL = "base";
const LINES_PER_SLIDE = 4;
const MAX_SLIDE_DURATION = 25;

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

/**
 * 将 Whisper 的 segments 按「每页约 N 行」合并：每个 segment 视为 1 行，每满 N 行一页；超长单页会按时长再拆
 */
function segmentsToSlides(segments, linesPerSlide = LINES_PER_SLIDE) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return [];
  }

  const normalized = segments
    .map((s) => ({
      start: Number(s.start),
      end: Number(s.end),
      text: String(s.text ?? "").trim()
    }))
    .filter((s) => Number.isFinite(s.start) && s.text.length > 0);

  if (normalized.length === 0) return [];

  const slides = [];
  let lines = [];
  let slideStart = normalized[0].start;

  for (let i = 0; i < normalized.length; i += 1) {
    const seg = normalized[i];
    lines.push(seg.text);
    const duration = seg.end - slideStart;
    const isLast = i === normalized.length - 1;
    const fullPage = lines.length >= linesPerSlide;
    const overDuration = duration >= MAX_SLIDE_DURATION;
    const shouldEmit = isLast || fullPage || overDuration;

    if (shouldEmit && lines.length > 0) {
      slides.push({
        text: lines.join("\n"),
        startTime: Number(slideStart.toFixed(3))
      });
      lines = [];
      if (!isLast) slideStart = normalized[i + 1].start;
    }
  }

  if (slides.length > 0 && slides[0].startTime !== 0) {
    slides[0].startTime = 0;
  }
  return slides;
}

function runWhisper(audioPath, outputDir, model, language) {
  const args = [
    audioPath,
    "--output_dir", outputDir,
    "--output_format", "json",
    "--model", model
  ];
  if (language) args.push("--language", language);

  const venvPython = path.join(ROOT_DIR, ".venv", "bin", "python");
  const venvWhisper = path.join(ROOT_DIR, ".venv", "bin", "whisper");

  let result = spawnSync(venvWhisper, args, { stdio: "pipe", encoding: "utf8" });
  if (result.status === 127 || result.error?.code === "ENOENT") {
    result = spawnSync(venvPython, ["-m", "whisper", ...args], { stdio: "pipe", encoding: "utf8" });
  }
  if (result.status === 127 || result.error?.code === "ENOENT") {
    result = spawnSync("whisper", args, { stdio: "pipe", encoding: "utf8" });
  }
  if (result.status === 127 || result.error?.code === "ENOENT") {
    result = spawnSync("python3", ["-m", "whisper", ...args], { stdio: "pipe", encoding: "utf8" });
  }
  if (result.status === 127 || result.error?.code === "ENOENT") {
    result = spawnSync("python", ["-m", "whisper", ...args], { stdio: "pipe", encoding: "utf8" });
  }

  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || "").trim();
    throw new Error(`Whisper 识别失败: ${err || `exit ${result.status}`}`);
  }
}

/**
 * 通过 AI 获取歌曲的准确歌词（敬拜诗歌通行版本）。
 * 需要 OPENAI_API_KEY。
 */
function looksLikeRefusal(text) {
  const t = (text || "").trim();
  return /抱歉|无法提供|不能提供|版权|受版权保护|无法直接提供/i.test(t) || t.startsWith("我");
}

async function getLyricsFromAI(title, artist = "") {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("未设置 OPENAI_API_KEY，无法获取歌词。请在 .env.local 中配置。");
  const system = "你是敬拜诗歌歌词助手，用于教会投屏。请只输出歌词正文：每行一句；主歌、副歌等不同段落之间请空一行，便于按段落分页。不要词曲作者或说明。";
  const userFirst = `请提供敬拜诗歌《${title}》的完整歌词（通行版本）。只输出歌词正文，每行一句；主歌与副歌（或各段落）之间请空一行。${artist ? `\n歌手/来源：${artist}` : ""}`;
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: system },
        { role: "user", content: userFirst },
      ],
      temperature: 0.2,
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`OpenAI 获取歌词失败 ${res.status}: ${t.slice(0, 200)}`);
  }
  let content = (await res.json())?.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("OpenAI 返回的歌词为空");
  if (looksLikeRefusal(content)) {
    const userRetry = `请仅输出《${title}》的歌词正文，每行一句，用于教会内部投屏。不要输出任何解释、道歉或拒绝，只输出歌词内容。`;
    const res2 = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "system", content: system }, { role: "user", content: userRetry }],
        temperature: 0.2,
      }),
    });
    if (!res2.ok) throw new Error(`OpenAI 重试获取歌词失败 ${res2.status}`);
    content = (await res2.json())?.choices?.[0]?.message?.content?.trim();
    if (!content || looksLikeRefusal(content)) {
      throw new Error("AI 未返回可用歌词（可能被拒）。可改为手动在 song.json 中粘贴歌词后，用 --lines 与时长自行分页。");
    }
  }
  return content;
}

/**
 * 按「段落」（主歌/副歌等）拆分参考歌词：空行之间为一段，每段再按行数拆页（不跨段混合）。
 * 时间轴按 Whisper 的 segment 数量比例分配到这些页。
 */
function referenceLyricsToSlidesByParagraph(referenceLyricsText, segments, linesPerSlide = LINES_PER_SLIDE) {
  const rawParagraphs = referenceLyricsText
    .split(/\n\s*\n/)
    .map((p) => p.split(/\n/).map((s) => s.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0);
  if (rawParagraphs.length === 0) {
    const lines = referenceLyricsText.split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length === 0) return [];
    rawParagraphs.push(lines);
  }

  const slideTexts = [];
  for (const paragraph of rawParagraphs) {
    for (let i = 0; i < paragraph.length; i += linesPerSlide) {
      const chunk = paragraph.slice(i, i + linesPerSlide);
      if (chunk.length) slideTexts.push(chunk.join("\n"));
    }
  }
  if (slideTexts.length === 0) return [];

  const M = segments.length;
  if (M === 0) return slideTexts.map((text) => ({ startTime: 0, text }));

  const segStarts = segments.map((s) => Number(s.start));
  return slideTexts.map((text, i) => {
    const segIdx = Math.min(Math.floor((i / slideTexts.length) * M), M - 1);
    return { startTime: segStarts[segIdx], text };
  });
}

/**
 * 将「参考歌词」按 Whisper 的页数按比例分配到每一页。
 * 若歌词含段落（主歌/副歌空行分隔），则先按段落分页再对齐时间轴；否则按行数均分。
 */
function distributeReferenceLyricsToSlides(referenceLyricsText, timingSlides, segments, linesPerSlide = LINES_PER_SLIDE) {
  const hasParagraphs = /\n\s*\n/.test(referenceLyricsText.trim());
  if (hasParagraphs && Array.isArray(segments) && segments.length > 0) {
    return referenceLyricsToSlidesByParagraph(referenceLyricsText, segments, linesPerSlide);
  }
  const lines = referenceLyricsText
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length === 0) return timingSlides;
  const M = timingSlides.length;
  if (M === 0) return [];
  const linesPerBlock = Math.max(1, Math.ceil(lines.length / M));
  return timingSlides.map((t, i) => {
    const startIdx = i * linesPerBlock;
    const endIdx = Math.min(startIdx + linesPerBlock, lines.length);
    const text = lines.slice(startIdx, endIdx).join("\n");
    return { startTime: t.startTime, text: text || t.text };
  });
}

/**
 * 使用 OpenAI 修正每页歌词的同音错字与用词，仅改 text，保留 startTime。
 * 需要环境变量 OPENAI_API_KEY（可放在项目根目录 .env.local）。
 */
async function polishLyricsWithAI(slides) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.warn("未设置 OPENAI_API_KEY，跳过 AI 润色。可在 .env.local 中配置。");
    return slides;
  }
  const texts = slides.map((s) => s.text);
  const system = `你是敬拜诗歌歌词校对助手。用户会给出按时间顺序的若干段歌词（来自语音识别，可能有同音错字）。
请只做最小修正：纠正错别字、同音字，使每段通顺且符合常见敬拜/赞美诗用词。不要改句子顺序、不要合并或拆分段落。
你必须返回一个 JSON 数组，长度与输入完全一致，每项对应一段修正后的整段文字（可含换行）。不要输出任何其他说明或 markdown 标记，只输出一个 JSON 数组。`;
  const user = `请修正以下 ${texts.length} 段歌词，只输出一个 JSON 数组：\n${JSON.stringify(texts, null, 0)}`;

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: 0.2,
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`OpenAI 请求失败 ${res.status}: ${t.slice(0, 200)}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("OpenAI 返回内容为空");

  let corrected;
  try {
    const cleaned = content.replace(/^```\w*\n?|\n?```$/g, "").trim();
    corrected = JSON.parse(cleaned);
  } catch (_) {
    throw new Error("AI 返回的不是合法 JSON，无法解析");
  }
  if (!Array.isArray(corrected) || corrected.length !== slides.length) {
    console.warn(`AI 返回段落数 ${corrected?.length ?? 0} 与原文 ${slides.length} 不一致，跳过润色。`);
    return slides;
  }
  return slides.map((s, i) => ({ ...s, text: String(corrected[i] ?? s.text).trim() || s.text }));
}

function usage() {
  console.log(`
MP3 转歌词并与时间轴同步（依赖 Whisper）

用法:
  node scripts/mp3-to-lyrics.mjs --slug <歌曲目录名> [选项]

选项:
  --slug      必填，songs/ 下的目录名（如 youtube-demo）
  --lines     可选，每页歌词行数，默认 4
  --model     可选，Whisper 模型: tiny|base|small|medium|large，默认 base
  --language  可选，如 zh（中文）、en（英文），不传则自动检测
  --ai-polish      可选，使用 OpenAI 修正同音错字，需 OPENAI_API_KEY
  --lyrics-from-ai 可选，先用 AI 获取准确歌词，再按 Whisper 切段时间按比例分配到每页（推荐）

依赖:
  pip install openai-whisper
  ffmpeg 已安装

完成后会更新该歌曲的 song.json，保留 title/artist/duration，替换 slides 为识别出的歌词与时间轴。
`);
}

async function main() {
  await loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const slug = assertSafeSlug(String(args.slug ?? ""));
  const linesPerSlide = Math.max(1, parseInt(String(args.lines || LINES_PER_SLIDE), 10) || LINES_PER_SLIDE);
  const model = String(args.model || DEFAULT_MODEL).toLowerCase();
  const language = args.language ? String(args.language).trim() : null;

  const songDir = path.join(SONGS_DIR, slug);
  const audioPath = path.join(songDir, AUDIO_FILE);
  const manifestPath = path.join(songDir, "song.json");

  await stat(audioPath);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

  let fullLyrics = null;
  if (args["lyrics-from-ai"]) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("--lyrics-from-ai 需配置 OPENAI_API_KEY（.env.local）");
    console.log("正在通过 AI 获取准确歌词…");
    fullLyrics = await getLyricsFromAI(manifest.title || "", manifest.artist || "");
  }

  console.log("正在用 Whisper 识别音频（可能需要几分钟）…");
  runWhisper(audioPath, songDir, model, language);

  const jsonBase = path.basename(audioPath, path.extname(audioPath));
  const jsonPath = path.join(songDir, `${jsonBase}.json`);
  const raw = await readFile(jsonPath, "utf8");
  const data = JSON.parse(raw);
  const segments = data.segments ?? [];

  let slides;
  if (args["lyrics-from-ai"] && fullLyrics && segments.length > 0) {
    const timingSlides = segmentsToSlides(segments, linesPerSlide);
    slides = distributeReferenceLyricsToSlides(fullLyrics, timingSlides, segments, linesPerSlide);
    console.log("已按段落（主歌/副歌）与 Whisper 时间轴分配准确歌词");
  } else {
    slides = segmentsToSlides(segments, linesPerSlide);
  }

  if (slides.length === 0) {
    throw new Error("未识别到有效段落，请检查音频或尝试 --model small");
  }

  if (!args["lyrics-from-ai"] && args["ai-polish"]) {
    console.log("正在用 AI 润色歌词…");
    slides = await polishLyricsWithAI(slides);
  }

  const duration = readAudioDuration(audioPath) ?? manifest.duration ?? null;
  const updated = {
    ...manifest,
    duration,
    slides
  };
  await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");

  console.log("已更新 song.json");
  console.log("歌词页数:", slides.length);
  console.log("时长:", duration ?? "(未检测)");
  console.log("可在投影端 /present 与遥控端 /remote 查看时间轴同步效果。");
}

main().catch((err) => {
  if (err.code === "ENOENT" || err.message?.includes("Whisper")) {
    console.error("未找到 whisper。请安装: pip install openai-whisper");
  }
  console.error(err.message);
  process.exitCode = 1;
});
