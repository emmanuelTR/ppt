import { promises as fs } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parseLrc } from "./lyrics-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const SONGS_DIR = path.join(ROOT_DIR, "songs");
const PLAYLIST_FILE = path.join(ROOT_DIR, "playlist.json");

const AUDIO_FILE_MP3 = "audio.mp3";
const AUDIO_FILE_WAV = "audio.wav";
const BACKGROUND_FILE = "background.jpg";
const LYRICS_FILE_LRC = "lyrics.lrc";
const ALLOWED_MEDIA_FILES = new Set([AUDIO_FILE_MP3, AUDIO_FILE_WAV, BACKGROUND_FILE]);

export function getSongsDir() {
  return SONGS_DIR;
}

function assertSafeSlug(slug) {
  if (!/^[a-z0-9-]+$/i.test(slug)) {
    throw new Error(`Invalid song slug: ${slug}`);
  }

  return slug;
}

function prettifySlug(slug) {
  return slug
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeTimestamp(value) {
  const number = Number(value);

  if (!Number.isFinite(number) || number < 0) {
    return null;
  }

  return Number(number.toFixed(3));
}

function normalizeSlides(manifest) {
  const timeline = Array.isArray(manifest.timeline) ? manifest.timeline : [];
  const sourceSlides = Array.isArray(manifest.slides)
    ? manifest.slides
    : Array.isArray(manifest.lyrics)
      ? manifest.lyrics
      : [];

  const slides = sourceSlides
    .map((entry, index) => {
      if (typeof entry === "string") {
        return {
          id: index,
          text: entry,
          startTime: normalizeTimestamp(timeline[index]),
          endTime: null
        };
      }

      if (!entry || typeof entry !== "object" || typeof entry.text !== "string") {
        return null;
      }

      return {
        id: index,
        text: entry.text,
        startTime: normalizeTimestamp(entry.startTime ?? timeline[index]),
        endTime: normalizeTimestamp(entry.endTime)
      };
    })
    .filter(Boolean);

  if (slides.length > 0 && slides[0].startTime == null) {
    slides[0].startTime = 0;
  }

  return slides;
}

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

async function readJson(filePath) {
  const file = await fs.readFile(filePath, "utf8");
  return JSON.parse(file);
}

async function readTextOrNull(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function statOrNull(filePath) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

export async function getSongLibrary() {
  const playlist = await readJson(PLAYLIST_FILE);
  const songs = {};

  for (const slug of playlist) {
    const safeSlug = assertSafeSlug(slug);
    const songDir = path.join(SONGS_DIR, safeSlug);
    const manifest = await readJson(path.join(songDir, "song.json"));
    const lrcText = await readTextOrNull(path.join(songDir, LYRICS_FILE_LRC));
    const lyricLines = lrcText ? parseLrc(lrcText) : [];
    const fallbackSlides = normalizeSlides(manifest);
    const activeLyrics = lyricLines.length > 0 ? lyricLines : fallbackSlides;

    const audioPathWav = path.join(songDir, AUDIO_FILE_WAV);
    const audioPathMp3 = path.join(songDir, AUDIO_FILE_MP3);
    const backgroundPath = path.join(songDir, BACKGROUND_FILE);
    const [audioStatWav, audioStatMp3, backgroundStat] = await Promise.all([
      statOrNull(audioPathWav),
      statOrNull(audioPathMp3),
      statOrNull(backgroundPath)
    ]);
    const hasWav = audioStatWav && audioStatWav.size > 0;
    const hasMp3 = audioStatMp3 && audioStatMp3.size > 0;
    const audioFilename = hasMp3 ? AUDIO_FILE_MP3 : hasWav ? AUDIO_FILE_WAV : AUDIO_FILE_MP3;
    const hasAudio = hasWav || hasMp3;

    songs[safeSlug] = {
      slug: safeSlug,
      title: manifest.title || prettifySlug(safeSlug),
      artist: typeof manifest.artist === "string" ? manifest.artist : "",
      sourceUrl: typeof manifest.sourceUrl === "string" ? manifest.sourceUrl : "",
      duration: normalizeTimestamp(manifest.duration),
      playbackStart: normalizeTimestamp(manifest.playbackStart),
      playbackEnd: normalizeTimestamp(manifest.playbackEnd),
      lyricsSource: lyricLines.length > 0 ? "lrc" : "song-json",
      lyricLines: activeLyrics,
      slides: activeLyrics,
      lyrics: activeLyrics.map((entry) => entry.text),
      timeline: activeLyrics.map((entry) => entry.startTime),
      audioUrl: `/media/${safeSlug}/${audioFilename}`,
      backgroundUrl: `/media/${safeSlug}/${BACKGROUND_FILE}`,
      media: {
        hasAudio,
        hasBackground: Boolean(backgroundStat && backgroundStat.size > 0)
      }
    };
  }

  return {
    playlist,
    songs
  };
}

export function resolveSongMediaPath(slug, filename) {
  const safeSlug = assertSafeSlug(slug);

  if (!ALLOWED_MEDIA_FILES.has(filename)) {
    return null;
  }

  return path.join(SONGS_DIR, safeSlug, filename);
}

export function createSilentWavBuffer(durationSeconds = 12) {
  const sampleRate = 22050;
  const channelCount = 1;
  const bitsPerSample = 16;
  const frameCount = durationSeconds * sampleRate;
  const byteRate = sampleRate * channelCount * (bitsPerSample / 8);
  const blockAlign = channelCount * (bitsPerSample / 8);
  const dataSize = frameCount * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channelCount, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  return buffer;
}

export function createFallbackBackgroundSvg(label) {
  const safeLabel = escapeXml(label);

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900">
      <defs>
        <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#0f172a" />
          <stop offset="55%" stop-color="#1d4ed8" />
          <stop offset="100%" stop-color="#ea580c" />
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#sky)" />
      <circle cx="280" cy="180" r="220" fill="rgba(255,255,255,0.12)" />
      <circle cx="1350" cy="720" r="280" fill="rgba(255,255,255,0.08)" />
      <rect x="120" y="120" width="1360" height="660" rx="48" fill="rgba(2,6,23,0.26)" stroke="rgba(255,255,255,0.12)" />
      <text x="800" y="420" fill="#ffffff" font-family="Palatino Linotype, serif" font-size="72" text-anchor="middle">${safeLabel}</text>
      <text x="800" y="490" fill="rgba(255,255,255,0.7)" font-family="Avenir Next, Segoe UI, sans-serif" font-size="26" text-anchor="middle">请替换 background.jpg 为教会自己的敬拜背景图</text>
    </svg>`
  );
}
