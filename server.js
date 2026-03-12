import { createReadStream, promises as fs } from "fs";
import { createServer } from "http";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import next from "next";
import { WebSocketServer } from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname);
const SERMON_SLIDES_FILE = path.join(PROJECT_ROOT, "sermon-slides.json");
import {
  createFallbackBackgroundSvg,
  createSilentWavBuffer,
  getSongLibrary,
  getSongsDir,
  resolveSongMediaPath
} from "./lib/song-library.js";

const dev = process.env.NODE_ENV !== "production";
const hostname = "0.0.0.0";
const port = Number(process.env.PORT || 7777);
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
const silentAudioBuffer = createSilentWavBuffer(12);

const session = {
  songIndex: 0,
  slideIndex: 0,
  contentMode: "song",
  sermonSlideIndex: 0,
  isPlaying: false,
  volume: 0.8,
  playbackPosition: 0,
  duration: 0,
  commandId: 0,
  lastCommand: {
    id: 0,
    action: "init",
    at: new Date().toISOString()
  }
};

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function parseFiniteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function getNetworkUrls(serverPort) {
  const entries = Object.values(os.networkInterfaces()).flatMap((addresses) =>
    (addresses || []).filter(
      (address) => address.family === "IPv4" && !address.internal
    )
  );

  return entries.map((address) => `http://${address.address}:${serverPort}`);
}

function markCommand(action, extra = {}) {
  session.commandId += 1;
  session.lastCommand = {
    id: session.commandId,
    action,
    at: new Date().toISOString(),
    ...extra
  };
}

function getCurrentSong(library) {
  const playlist = library.playlist ?? [];
  const currentSlug = playlist[session.songIndex] ?? null;
  return currentSlug ? library.songs[currentSlug] ?? null : null;
}

async function getSermonSlides() {
  try {
    const raw = await fs.readFile(SERMON_SLIDES_FILE, "utf-8");
    const data = JSON.parse(raw);
    const title = typeof data.title === "string" ? data.title : "講道";
    const list = Array.isArray(data.slides) ? data.slides : [];
    const slides = list.map((s) => (typeof s === "string" ? { url: s } : { url: s?.url ?? "" })).filter((s) => s.url);
    return { title, slides };
  } catch {
    return { title: "講道", slides: [] };
  }
}

function getCurrentSlideCount(library, sermonSlides = []) {
  if (session.contentMode === "sermon") {
    return Math.max(sermonSlides.length, 1);
  }
  const currentSong = getCurrentSong(library);
  return currentSong?.slides?.length ?? currentSong?.lyrics?.length ?? 1;
}

function normalizeSession(library, sermonSlideCount = 0) {
  const playlistLength = library.playlist?.length ?? 0;

  if (session.contentMode === "sermon") {
    session.sermonSlideIndex = clamp(session.sermonSlideIndex ?? 0, 0, Math.max(sermonSlideCount - 1, 0));
    return;
  }

  if (playlistLength === 0) {
    session.songIndex = 0;
    session.slideIndex = 0;
    session.isPlaying = false;
    session.playbackPosition = 0;
    session.duration = 0;
    return;
  }

  session.songIndex = clamp(session.songIndex, 0, playlistLength - 1);
  const currentSong = getCurrentSong(library);
  const slideLength = currentSong?.slides?.length ?? currentSong?.lyrics?.length ?? 1;
  session.slideIndex = clamp(session.slideIndex, 0, Math.max(slideLength - 1, 0));
  session.volume = clamp(session.volume, 0, 1);
  session.duration = clamp(
    Number.isFinite(currentSong?.duration) ? currentSong.duration : session.duration,
    0,
    60 * 60 * 4
  );
  session.playbackPosition = clamp(
    Number.isFinite(session.playbackPosition) ? session.playbackPosition : 0,
    0,
    Math.max(session.duration, currentSong?.duration ?? 0, 0)
  );
}

function buildState(library) {
  return {
    playlist: library.playlist,
    songIndex: session.songIndex,
    slideIndex: session.slideIndex,
    contentMode: session.contentMode ?? "song",
    sermonSlideIndex: session.sermonSlideIndex ?? 0,
    isPlaying: session.isPlaying,
    volume: session.volume,
    playbackPosition: session.playbackPosition,
    duration: session.duration,
    lastCommand: session.lastCommand,
    updatedAt: new Date().toISOString()
  };
}

async function sendState(socket) {
  const library = await getSongLibrary();
  const sermon = await getSermonSlides();
  normalizeSession(library, sermon.slides.length);
  socket.send(
    JSON.stringify({
      type: "state",
      state: { ...buildState(library), sermon }
    })
  );
}

async function broadcastState(wss, library) {
  const resolvedLibrary = library ?? (await getSongLibrary());
  const sermon = await getSermonSlides();
  normalizeSession(resolvedLibrary, sermon.slides.length);
  const payload = JSON.stringify({
    type: "state",
    state: { ...buildState(resolvedLibrary), sermon }
  });

  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}

async function applyAction(message, library) {
  normalizeSession(library);

  switch (message.action) {
    case "playPause":
      session.isPlaying = !session.isPlaying;
      markCommand("playPause", { isPlaying: session.isPlaying });
      break;

    case "play":
      session.isPlaying = true;
      markCommand("play", { isPlaying: true });
      break;

    case "pause":
      session.isPlaying = false;
      markCommand("pause", { isPlaying: false });
      break;

    case "volumeUp":
      session.volume = clamp(Number((session.volume + 0.1).toFixed(2)), 0, 1);
      markCommand("setVolume", { value: session.volume });
      break;

    case "volumeDown":
      session.volume = clamp(Number((session.volume - 0.1).toFixed(2)), 0, 1);
      markCommand("setVolume", { value: session.volume });
      break;

    case "setVolume":
      session.volume = clamp(
        parseFiniteNumber(message.value, session.volume),
        0,
        1
      );
      markCommand("setVolume", { value: session.volume });
      break;

    case "nextSlide": {
      if (session.contentMode === "sermon") {
        const sermon = await getSermonSlides();
        const count = Math.max(sermon.slides.length, 1);
        session.sermonSlideIndex = clamp(session.sermonSlideIndex + 1, 0, count - 1);
        markCommand("nextSlide", { sermonSlideIndex: session.sermonSlideIndex });
      } else {
        const slideCount = getCurrentSlideCount(library, []);
        session.slideIndex = clamp(session.slideIndex + 1, 0, Math.max(slideCount - 1, 0));
        markCommand("nextSlide", { slideIndex: session.slideIndex });
      }
      break;
    }

    case "previousSlide": {
      if (session.contentMode === "sermon") {
        const sermon = await getSermonSlides();
        const count = Math.max(sermon.slides.length, 1);
        session.sermonSlideIndex = clamp(session.sermonSlideIndex - 1, 0, count - 1);
        markCommand("previousSlide", { sermonSlideIndex: session.sermonSlideIndex });
      } else {
        const slideCount = getCurrentSlideCount(library, []);
        session.slideIndex = clamp(session.slideIndex - 1, 0, Math.max(slideCount - 1, 0));
        markCommand("previousSlide", { slideIndex: session.slideIndex });
      }
      break;
    }

    case "setSlide": {
      if (session.contentMode === "sermon") {
        const sermon = await getSermonSlides();
        const count = Math.max(sermon.slides.length, 1);
        session.sermonSlideIndex = clamp(
          parseFiniteNumber(message.value, 0),
          0,
          count - 1
        );
        markCommand("setSlide", {
          sermonSlideIndex: session.sermonSlideIndex,
          origin: typeof message.origin === "string" ? message.origin : "remote"
        });
      } else {
        const slideCount = getCurrentSlideCount(library, []);
        session.slideIndex = clamp(
          parseFiniteNumber(message.value, 0),
          0,
          Math.max(slideCount - 1, 0)
        );
        markCommand("setSlide", {
          slideIndex: session.slideIndex,
          origin: typeof message.origin === "string" ? message.origin : "remote"
        });
      }
      break;
    }

    case "setContentMode": {
      const mode = message.value === "sermon" ? "sermon" : "song";
      session.contentMode = mode;
      if (mode === "sermon") {
        const sermon = await getSermonSlides();
        session.sermonSlideIndex = clamp(session.sermonSlideIndex ?? 0, 0, Math.max(sermon.slides.length - 1, 0));
      }
      markCommand("setContentMode", { contentMode: session.contentMode });
      break;
    }

    case "nextSong": {
      const playlistLength = library.playlist?.length ?? 0;
      session.songIndex =
        playlistLength > 0 ? (session.songIndex + 1) % playlistLength : 0;
      session.slideIndex = 0;
      session.playbackPosition = 0;
      session.duration = getCurrentSong(library)?.duration ?? 0;
      markCommand("nextSong", { songIndex: session.songIndex });
      break;
    }

    case "selectSong": {
      const playlistLength = library.playlist?.length ?? 0;
      session.songIndex = clamp(
        parseFiniteNumber(message.value, 0),
        0,
        Math.max(playlistLength - 1, 0)
      );
      session.slideIndex = 0;
      session.playbackPosition = 0;
      session.duration = getCurrentSong(library)?.duration ?? 0;
      markCommand("selectSong", { songIndex: session.songIndex });
      break;
    }

    case "restartSong":
      session.slideIndex = 0;
      session.playbackPosition = 0;
      markCommand("restartSong", { songIndex: session.songIndex, slideIndex: 0 });
      break;

    case "seekTo":
      session.playbackPosition = clamp(
        parseFiniteNumber(message.value, 0),
        0,
        Math.max(session.duration, getCurrentSong(library)?.duration ?? 0, 0)
      );
      markCommand("seekTo", { value: session.playbackPosition });
      break;

    case "syncPlayback": {
      const nextDuration = parseFiniteNumber(message.duration, NaN);
      const nextPosition = parseFiniteNumber(
        message.value ?? message.playbackPosition,
        NaN
      );

      if (Number.isFinite(nextDuration) && nextDuration >= 0) {
        session.duration = clamp(nextDuration, 0, 60 * 60 * 4);
      }

      if (Number.isFinite(nextPosition) && nextPosition >= 0) {
        session.playbackPosition = clamp(nextPosition, 0, Math.max(session.duration, 0));
      }

      if (typeof message.isPlaying === "boolean") {
        session.isPlaying = message.isPlaying;
      }

      if (Number.isFinite(parseFiniteNumber(message.slideIndex, NaN))) {
        session.slideIndex = clamp(
          parseFiniteNumber(message.slideIndex, 0),
          0,
          Math.max(getCurrentSlideCount(library) - 1, 0)
        );
      }
      break;
    }

    default:
      break;
  }
}

function getContentType(filename) {
  if (filename.endsWith(".mp3")) {
    return "audio/mpeg";
  }
  if (filename.endsWith(".wav")) {
    return "audio/wav";
  }

  if (filename.endsWith(".jpg") || filename.endsWith(".jpeg")) {
    return "image/jpeg";
  }

  return "application/octet-stream";
}

async function serveMedia(pathname, res) {
  const parts = pathname.split("/").filter(Boolean);

  if (parts.length !== 3) {
    res.writeHead(404).end("Not found");
    return;
  }

  const [, slug, filename] = parts;
  const mediaPath = resolveSongMediaPath(slug, filename);

  if (!mediaPath) {
    res.writeHead(404).end("Not found");
    return;
  }

  try {
    const stat = await fs.stat(mediaPath);

    if (stat.size > 0) {
      res.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Length": stat.size,
        "Content-Type": getContentType(filename)
      });
      createReadStream(mediaPath).pipe(res);
      return;
    }
  } catch {}

  if (filename === "audio.mp3" || filename === "audio.wav") {
    res.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Length": silentAudioBuffer.length,
      "Content-Type": "audio/wav"
    });
    res.end(silentAudioBuffer);
    return;
  }

  const fallbackImage = createFallbackBackgroundSvg(slug.replaceAll("-", " "));
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Length": fallbackImage.length,
    "Content-Type": "image/svg+xml"
  });
  res.end(fallbackImage);
}

await app.prepare();

const server = createServer(async (req, res) => {
  try {
    const requestUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? `localhost:${port}`}`
    );

    if (requestUrl.pathname.startsWith("/media/")) {
      await serveMedia(requestUrl.pathname, res);
      return;
    }

    await handle(req, res);
  } catch (error) {
    console.error("Request handling failed:", error);
    res.statusCode = 500;
    res.end("Internal server error");
  }
});

const wss = new WebSocketServer({ noServer: true });

wss.on("connection", async (socket) => {
  await sendState(socket);

  socket.on("message", async (rawMessage) => {
    try {
      const message = JSON.parse(rawMessage.toString());
      const library = await getSongLibrary();
      await applyAction(message, library);
      await broadcastState(wss, library);
    } catch (error) {
      console.error("WebSocket action failed:", error);
      await sendState(socket);
    }
  });
});

server.on("upgrade", (request, socket, head) => {
  const requestUrl = new URL(
    request.url ?? "/",
    `http://${request.headers.host ?? `localhost:${port}`}`
  );

  if (requestUrl.pathname !== "/ws") {
    socket.destroy();
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit("connection", ws, request);
  });
});

server.listen(port, hostname, async () => {
  console.log("");
  console.log(`教会敬拜投影系统已启动：http://localhost:${port}`);
  console.log(`歌曲目录：${getSongsDir()}`);

  try {
    const library = await getSongLibrary();
    const list = library?.playlist ?? [];
    console.log(`歌单：${list.length} 首`, list.length ? list : "");
  } catch (e) {
    console.warn("歌单加载失败:", e?.message ?? e);
  }

  for (const url of getNetworkUrls(port)) {
    console.log(`局域网访问地址：${url}`);
  }

  console.log("页面入口：");
  console.log(`  投影屏幕： http://localhost:${port}/present`);
  console.log(`  手机遥控： http://localhost:${port}/remote`);
  console.log("");
});
