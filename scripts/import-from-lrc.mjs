#!/usr/bin/env node
/**
 * 从 MP3 + LRC 导入歌曲到敬拜播放器
 *
 * 典型来源：
 * - Zanmei 等网站下载的 MP3 + LRC
 * - 已经手上有 LRC（带时间戳）的歌词
 *
 * 流程：
 *   1) 拷贝 MP3 → songs/<slug>/audio.mp3
 *   2) 解析 LRC，得到每一句的时间戳与文字
 *   3) 每 N 句合并成一屏，生成带 startTime/endTime 的 slides
 *   4) 写入/更新 songs/<slug>/song.json，播放器按时间自动切页
 *
 * 依赖：系统已安装 ffmpeg（ffprobe）
 */
import { copyFile, mkdir, readFile, stat, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const PLAYLIST_FILE = path.join(ROOT_DIR, "playlist.json");
const AUDIO_MP3 = "audio.mp3";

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

function normalizeLyricText(text) {
  if (!text) return "";

  const normalized = String(text)
    .replace(/^\uFEFF/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return "";

  const metadataPatterns = [
    /^《.+》$/,
    /^www\./i,
    /^LRC制作[:：]/i,
    /^专辑[:：]/,
    /^演唱[:：]/,
    /^作词[:：]/,
    /^作曲[:：]/,
    /^编曲[:：]/,
    /^作曲\/编曲[:：]/,
    /^录音[:：]/,
    /^词[、,，\/]曲[:：]/,
    /^.+\s-\s.+$/,
    /^[A-Za-z0-9_-]+[_-].*$/,
    /^\d+\s*[._-]?.*$/,
    /制作$/
  ];

  if (metadataPatterns.some((pattern) => pattern.test(normalized))) {
    return "";
  }

  return normalized.replace(/^(?:合|众|领|启|应|男|女|李|马)[:：]\s*/, "").trim();
}

function assertSafeSlug(slug) {
  if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
    throw new Error("`--slug` 只能包含字母、数字和连字符。");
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
    const d = Number(out.toString().trim());
    if (Number.isFinite(d) && d > 0) return Number(d.toFixed(3));
  } catch {}
  return null;
}

async function updatePlaylist(slug, append) {
  if (!append) return;
  let playlist = [];
  try {
    playlist = JSON.parse(await readFile(PLAYLIST_FILE, "utf8"));
    if (!Array.isArray(playlist)) {
      playlist = [];
    }
  } catch {
    playlist = [];
  }

  if (!playlist.includes(slug)) {
    playlist.push(slug);
    await writeFile(PLAYLIST_FILE, `${JSON.stringify(playlist, null, 2)}\n`, "utf8");
  }
}

/**
 * 解析 LRC：返回按时间排序的 [{ time, text }]
 * 支持一行多个时间标签，例如：
 *   [00:10.00][00:12.50] 副歌
 */
function parseLrc(lrcText) {
  const phrases = [];
  const lines = lrcText.split(/\r?\n/);
  const timeTagRegex = /\[(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    let match;
    const timestamps = [];
    while ((match = timeTagRegex.exec(line)) != null) {
      const minutes = Number(match[1] || "0");
      const seconds = Number(match[2] || "0");
      const millis = Number(match[3] || "0");
      const timeSeconds = minutes * 60 + seconds + millis / 1000;
      if (Number.isFinite(timeSeconds) && timeSeconds >= 0) {
        timestamps.push(Number(timeSeconds.toFixed(3)));
      }
    }

    const text = normalizeLyricText(line.replace(timeTagRegex, "").trim());
    if (!text || timestamps.length === 0) continue;

    for (const t of timestamps) {
      phrases.push({ time: t, text });
    }
  }

  phrases.sort((a, b) => a.time - b.time);

  return phrases;
}

/**
 * 從 LRC 短句產生基礎 slides（每句一行），帶 startTime/endTime。
 * endTime 預設為下一句開始時間；最後一句以歌曲時長或 +10 秒截斷。
 */
function phrasesToSlides(phrases, duration) {
  if (!Array.isArray(phrases) || phrases.length === 0) {
    return [];
  }

  const slides = [];
  for (let i = 0; i < phrases.length; i += 1) {
    const current = phrases[i];
    const next = phrases[i + 1] || null;
    const startTime = Number(current.time.toFixed(3));
    let endTime = next ? Number(next.time.toFixed(3)) : null;

    if (!Number.isFinite(endTime) || endTime <= startTime) {
      if (Number.isFinite(duration) && duration > startTime) {
        endTime = Number(duration.toFixed(3));
      } else {
        endTime = Number((startTime + 10).toFixed(3));
      }
    }

    slides.push({
      text: current.text,
      startTime,
      endTime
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
    const text = chunk
      .map((s) => String(s.text || "").trim())
      .filter(Boolean)
      .join("\n");
    if (!text) continue;
    const startTime = chunk[0]?.startTime ?? 0;
    const endTime = chunk[chunk.length - 1]?.endTime ?? null;
    const item = {
      text,
      startTime: Number(startTime.toFixed(3))
    };
    if (Number.isFinite(endTime)) {
      item.endTime = Number(endTime.toFixed(3));
    }
    merged.push(item);
  }
  return merged;
}

function usage() {
  console.log(`
从 MP3 + LRC 导入歌曲（仅限你拥有使用权限的素材）:

  node scripts/import-from-lrc.mjs \\
    --slug my-song \\
    --title "歌曲标题" \\
    --mp3 /绝对路径/audio.mp3 \\
    --lrc /绝对路径/lyrics.lrc \\
    [--lines-per-slide 4] \\
    [--artist "歌手"] \\
    [--source-url "https://..."] \\
    [--append]

说明：
  - LRC 中的时间标签会被用来生成精确的 startTime/endTime
  - 默认每 4 句合并一屏，可用 --lines-per-slide 调整
  - 若 songs/<slug>/song.json 已存在，将只覆盖 slides 与 duration，保留其它字段
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const slug = assertSafeSlug(String(args.slug || ""));
  const title = String(args.title || "").trim();
  const mp3PathArg = String(args.mp3 || args.audio || "").trim();
  const lrcPathArg = String(args.lrc || "").trim();
  const linesPerSlide = args["lines-per-slide"] ?? 4;

  if (!title) {
    usage();
    throw new Error("请提供歌曲标题（--title）。");
  }
  if (!mp3PathArg) {
    usage();
    throw new Error("请提供 MP3 路径（--mp3）。");
  }
  if (!lrcPathArg) {
    usage();
    throw new Error("请提供 LRC 路径（--lrc）。");
  }

  const songDir = path.join(SONGS_DIR, slug);
  await mkdir(songDir, { recursive: true });
  const targetMp3Path = path.join(songDir, AUDIO_MP3);
  const manifestPath = path.join(songDir, "song.json");

  // 拷贝 MP3 到 songs/<slug>/audio.mp3
  await stat(mp3PathArg);
  if (path.resolve(mp3PathArg) !== path.resolve(targetMp3Path)) {
    await copyFile(mp3PathArg, targetMp3Path);
  }

  const duration = readAudioDuration(targetMp3Path);

  // 解析 LRC
  await stat(lrcPathArg);
  const lrcText = await readFile(lrcPathArg, "utf8");
  const phrases = parseLrc(lrcText);
  if (phrases.length === 0) {
    throw new Error("LRC 中未解析出任何带时间戳的歌词行，请检查格式。");
  }

  const baseSlides = phrasesToSlides(phrases, duration);
  const slides = mergeSlidesByLines(baseSlides, linesPerSlide);

  // 讀取現有 manifest（若有），僅覆蓋 slides 與 duration，其它欄位保留
  let manifest = {};
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    manifest = {};
  }

  manifest.title = title || manifest.title || slug;
  if (typeof args.artist === "string") {
    manifest.artist = String(args.artist);
  }
  if (typeof args["source-url"] === "string") {
    manifest.sourceUrl = String(args["source-url"]);
  }
  if (duration != null) {
    manifest.duration = duration;
  }
  manifest.slides = slides;

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  await updatePlaylist(slug, Boolean(args.append));

  console.log("已从 MP3 + LRC 导入歌曲:", manifest.title);
  console.log("目录:", songDir);
  console.log("歌词句数:", phrases.length);
  console.log("分页数（每屏合并）:", slides.length);
  console.log("音频时长:", duration ?? "未识别，可手工在 song.json 中补充");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

