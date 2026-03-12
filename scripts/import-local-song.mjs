import { mkdir, readFile, stat, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { execFileSync } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const PLAYLIST_FILE = path.join(ROOT_DIR, "playlist.json");

function parseArgs(argv) {
  const args = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (!token.startsWith("--")) {
      continue;
    }

    const key = token.slice(2);
    const nextToken = argv[index + 1];

    if (!nextToken || nextToken.startsWith("--")) {
      args[key] = true;
      continue;
    }

    args[key] = nextToken;
    index += 1;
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
    .map((slide) => slide.trim())
    .filter(Boolean);
}

function parseTimeline(rawTimeline, slideCount) {
  if (!rawTimeline) {
    return [];
  }

  const timeline = rawTimeline
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .map((value) => Number(value.toFixed(3)));

  if (timeline.length > slideCount) {
    return timeline.slice(0, slideCount);
  }

  return timeline;
}

function readAudioDuration(audioPath) {
  try {
    const output = execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      audioPath
    ]);
    const duration = Number(output.toString().trim());

    if (Number.isFinite(duration) && duration > 0) {
      return Number(duration.toFixed(3));
    }
  } catch {}

  return null;
}

function exportMp3(sourcePath, targetPath) {
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        sourcePath,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-q:a",
        "2",
        targetPath
      ],
      {
        stdio: "ignore"
      }
    );
  } catch {
    throw new Error("无法调用 ffmpeg 转码，请先确认本机已安装 ffmpeg。");
  }
}

function buildSlides(lyricsSlides, timeline, duration) {
  if (lyricsSlides.length === 0) {
    return [];
  }

  const computedTimeline = [...timeline];

  if (computedTimeline.length === 0) {
    computedTimeline.push(0);

    if (duration && lyricsSlides.length > 1) {
      const step = duration / lyricsSlides.length;

      for (let index = 1; index < lyricsSlides.length; index += 1) {
        computedTimeline.push(Number((step * index).toFixed(3)));
      }
    }
  }

  return lyricsSlides.map((text, index) => ({
    text,
    startTime: Number.isFinite(computedTimeline[index]) ? computedTimeline[index] : null
  }));
}

async function updatePlaylist(slug, shouldAppend) {
  if (!shouldAppend) {
    return;
  }

  const playlist = JSON.parse(await readFile(PLAYLIST_FILE, "utf8"));

  if (!playlist.includes(slug)) {
    playlist.push(slug);
    await writeFile(PLAYLIST_FILE, `${JSON.stringify(playlist, null, 2)}\n`, "utf8");
  }
}

function usage() {
  console.log(`
用法:
  node scripts/import-local-song.mjs \\
    --slug follow-the-lord \\
    --title "今生跟随主耶稣" \\
    --audio /path/to/audio.mp3 \\
    --lyrics /path/to/lyrics.txt \\
    --timeline 0,24.8,48.6 \\
    --artist "示例歌手" \\
    --source-url "https://example.com" \\
    --append

说明:
  - lyrics.txt 通过空行分隔每一页 PPT 歌词。
  - --timeline 可选，单位为秒，按页填写开始时间。
  - 未提供 --timeline 时，会自动按整首歌时长做均分，后续可再手工微调。
  - 本脚本只处理你已经拥有使用权限的本地音频与歌词素材。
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
  const audioPath = String(args.audio || "");
  const lyricsPath = String(args.lyrics || "");

  if (!title || !audioPath || !lyricsPath) {
    usage();
    throw new Error("缺少必填参数：`--title`、`--audio`、`--lyrics`。");
  }

  await stat(audioPath);
  await stat(lyricsPath);

  const lyricsText = await readFile(lyricsPath, "utf8");
  const lyricsSlides = splitLyricsIntoSlides(lyricsText);

  if (lyricsSlides.length === 0) {
    throw new Error("歌词文件为空，无法生成 PPT 页面。");
  }

  const duration = readAudioDuration(audioPath);
  const timeline = parseTimeline(args.timeline, lyricsSlides.length);
  const songDir = path.join(SONGS_DIR, slug);
  const targetAudioPath = path.join(songDir, "audio.mp3");
  const targetBackgroundPath = path.join(songDir, "background.jpg");
  const manifestPath = path.join(songDir, "song.json");
  const manifest = {
    title,
    artist: typeof args.artist === "string" ? args.artist : "",
    sourceUrl: typeof args["source-url"] === "string" ? args["source-url"] : "",
    duration,
    slides: buildSlides(lyricsSlides, timeline, duration)
  };

  await mkdir(songDir, { recursive: true });
  exportMp3(audioPath, targetAudioPath);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  try {
    await stat(targetBackgroundPath);
  } catch {
    await writeFile(targetBackgroundPath, "");
  }

  await updatePlaylist(slug, Boolean(args.append));

  console.log(`已导入歌曲: ${title}`);
  console.log(`目录: ${songDir}`);
  console.log(`歌词页数: ${lyricsSlides.length}`);
  console.log(`音频时长: ${duration ?? "未识别，需手工补充"}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
