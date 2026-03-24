"use client";

import { useEffect, useRef, useState } from "react";
import { usePresentationSession } from "@/components/use-presentation-session";
import { getLyricIndexForTime, getSlideIndexForTime, getSlideStartTime } from "@/lib/lyrics-engine";

const STATUS_LABELS = {
  connecting: "连接中",
  connected: "已连接",
  disconnected: "已断开"
};

const PLAYBACK_SYNC_INTERVAL = 800;
const LYRICS_TICK_MS = 100;

async function tryPlay(audio) {
  try {
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

function formatTime(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = String(safeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

function renderSlideText(text) {
  return String(text || "")
    .split("\n")
    .map((line, index) => (
      <span key={`${index}-${line}`} className="block">
        {line}
      </span>
    ));
}

export function PresentationScreen() {
  const audioRef = useRef(null);
  const lastCommandIdRef = useRef(0);
  const lastPlaybackSyncRef = useRef(0);
  const lastTimelineSlideRef = useRef(0);
  const lastTimeUpdateRef = useRef(0);
  const isDraggingProgressRef = useRef(false);
  const progressDragValueRef = useRef(0);
  const handleScreenClickRef = useRef(() => {});

  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const [progressDragValue, setProgressDragValue] = useState(0);
  const [lyricOffsetSeconds, setLyricOffsetSeconds] = useState(0);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [audioError, setAudioError] = useState(false);

  const { currentSong, sendAction, session, socketStatus } = usePresentationSession();

  const contentMode = session.contentMode ?? "song";
  const sermon = session.sermon;
  const sermonSlides = sermon?.slides ?? [];
  const sermonSlideCount = Math.max(sermonSlides.length, 1);
  const sermonSlideIndex = Math.min(
    session.sermonSlideIndex ?? 0,
    Math.max(sermonSlides.length - 1, 0)
  );
  const currentSermonSlide = sermonSlides[sermonSlideIndex] ?? null;

  const slides =
    currentSong?.slides?.length > 0
      ? currentSong.slides
      : (currentSong?.lyrics ?? []).map((text, index) => ({
          id: index,
          text,
          startTime: index === 0 ? 0 : null
        }));

  const slideCount = slides.length || 1;
  const hasTimeline = slides.some((slide) => Number.isFinite(slide.startTime));
  const rawDuration = session.duration || currentSong?.duration || 0;
  const playbackStart =
    Number.isFinite(currentSong?.playbackStart) && (currentSong?.playbackStart ?? 0) >= 0
      ? currentSong.playbackStart
      : 0;
  const playbackEndRaw =
    Number.isFinite(currentSong?.playbackEnd) && (currentSong?.playbackEnd ?? 0) > 0
      ? currentSong.playbackEnd
      : rawDuration;
  const playbackEnd =
    Number.isFinite(playbackEndRaw) && playbackEndRaw > playbackStart ? playbackEndRaw : rawDuration;
  const duration = rawDuration;
  const progressValue = Math.min(session.playbackPosition ?? 0, duration || 0);
  const displayProgress = isDraggingProgressRef.current ? progressDragValueRef.current : progressValue;

  const displayedSongSlideIndex = hasTimeline
    ? currentSlideIndex
    : Math.min(session.slideIndex ?? 0, Math.max(slides.length - 1, 0));
  const displayedSlideIndex = contentMode === "sermon" ? sermonSlideIndex : displayedSongSlideIndex;
  const displayedSlideCount = contentMode === "sermon" ? sermonSlideCount : slideCount;
  const currentStageTitle =
    contentMode === "sermon"
      ? sermon?.title ?? "讲道信息"
      : currentSong?.title ?? "教会敬拜投影系统";
  const currentStageSubtitle =
    contentMode === "sermon"
      ? "讲道投影片"
      : hasTimeline
        ? "诗歌歌词 · 自动时间轴"
        : "诗歌歌词 · 手动翻页";
  const slideText = slides[displayedSongSlideIndex]?.text ?? "等待加载本周歌单";

  function syncPlayback(force = false, slideIndex = displayedSongSlideIndex) {
    if (isDraggingProgressRef.current && !force) return;
    const audio = audioRef.current;

    if (!audio) return;

    const now = Date.now();
    if (!force && now - lastPlaybackSyncRef.current < PLAYBACK_SYNC_INTERVAL) {
      return;
    }

    lastPlaybackSyncRef.current = now;
    sendAction("syncPlayback", audio.currentTime, {
      playbackPosition: audio.currentTime,
      duration: Number.isFinite(audio.duration) ? audio.duration : duration,
      isPlaying: !audio.paused && !audio.ended,
      slideIndex
    });
  }

  function seekToTime(newTime) {
    const audio = audioRef.current;
    if (!audio) return;

    const unclamped = Number(newTime) || 0;
    const min = Math.max(0, playbackStart || 0);
    const max = Number.isFinite(playbackEnd) && playbackEnd > 0 ? playbackEnd : duration || unclamped;
    const nextTime = Math.min(Math.max(unclamped, min), max);
    audio.currentTime = nextTime;

    const nextSongSlide = hasTimeline
      ? getSlideIndexForTime(slides, nextTime, { offsetSeconds: lyricOffsetSeconds })
      : session.slideIndex ?? 0;

    setCurrentSlideIndex(nextSongSlide);
    lastTimelineSlideRef.current = nextSongSlide;
    sendAction("seekTo", nextTime);
    tryPlay(audio).then(() => syncPlayback(true, nextSongSlide));
  }

  function unlockAudio() {
    const audio = audioRef.current;
    if (!audio) return;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          setNeedsUnlock(false);
          syncPlayback(true);
        })
        .catch(() => {
          setNeedsUnlock(true);
        });
      return;
    }

    setNeedsUnlock(false);
    syncPlayback(true);
  }

  function handleScreenClick() {
    const audio = audioRef.current;

    if (needsUnlock) {
      unlockAudio();
      return;
    }

    if (!session.isPlaying && audio) {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            setNeedsUnlock(false);
            sendAction("playPause");
            syncPlayback(true);
          })
          .catch(() => {
            setNeedsUnlock(true);
          });
      } else {
        sendAction("playPause");
        syncPlayback(true);
      }
      return;
    }

    sendAction("playPause");
  }

  function handleProgressDragStart() {
    const audio = audioRef.current;
    const startTime = audio ? audio.currentTime : progressValue;
    isDraggingProgressRef.current = true;
    progressDragValueRef.current = startTime;
    setProgressDragValue(startTime);
    setIsDraggingProgress(true);
  }

  function handleProgressDragEnd() {
    if (!isDraggingProgressRef.current) return;
    const value = progressDragValueRef.current;
    isDraggingProgressRef.current = false;
    setIsDraggingProgress(false);
    seekToTime(value);
  }

  function handleProgressChange(event) {
    const value = Number(event.target.value);
    progressDragValueRef.current = value;
    setProgressDragValue(value);
    if (!isDraggingProgressRef.current) seekToTime(value);
  }

  function handleTimeUpdate() {
    const audio = audioRef.current;
    if (!audio) return;

    const now = Date.now();
    if (now - lastTimeUpdateRef.current < LYRICS_TICK_MS) return;
    lastTimeUpdateRef.current = now;

    if (Number.isFinite(playbackEnd) && playbackEnd > 0 && audio.currentTime >= playbackEnd) {
      audio.currentTime = playbackEnd;
      audio.pause();
      setNeedsUnlock(false);
      syncPlayback(true);
      return;
    }

    if (hasTimeline) {
      const effectiveTime = audio.currentTime + lyricOffsetSeconds;
      const nextSongSlide = getLyricIndexForTime(slides, effectiveTime);
      setCurrentSlideIndex(nextSongSlide);
      lastTimelineSlideRef.current = nextSongSlide;
      syncPlayback(false, nextSongSlide);
      return;
    }

    syncPlayback(false, session.slideIndex ?? 0);
  }

  useEffect(() => {
    handleScreenClickRef.current = handleScreenClick;
  });

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = session.volume ?? 0.8;
  }, [session.volume, currentSong?.slug]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    setAudioError(false);
    const startPosition = Math.max(0, Number(playbackStart) || 0);
    audio.currentTime = startPosition;
    setCurrentSlideIndex(0);
    lastTimelineSlideRef.current = 0;
    syncPlayback(true, 0);
  }, [currentSong?.slug, playbackStart]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (session.isPlaying) {
      tryPlay(audio).then((didPlay) => {
        setNeedsUnlock(!didPlay);
      });
      return;
    }

    audio.pause();
    setNeedsUnlock(false);
    syncPlayback(true);
  }, [session.isPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    const command = session.lastCommand;

    if (!audio || !command?.id || command.id === lastCommandIdRef.current) {
      return;
    }

    lastCommandIdRef.current = command.id;

    if (command.action === "restartSong" || command.action === "nextSong") {
      const nextPosition = session.playbackPosition ?? getSlideStartTime(slides, 0);
      audio.currentTime = nextPosition;
      setCurrentSlideIndex(0);
      lastTimelineSlideRef.current = 0;
      syncPlayback(true, 0);
      return;
    }

    if (command.action === "selectSong") {
      const nextPosition = session.playbackPosition ?? getSlideStartTime(slides, session.slideIndex ?? 0);
      audio.currentTime = nextPosition;
      const nextSongSlide = hasTimeline
        ? getSlideIndexForTime(slides, nextPosition, { offsetSeconds: lyricOffsetSeconds })
        : session.slideIndex ?? 0;
      setCurrentSlideIndex(nextSongSlide);
      lastTimelineSlideRef.current = nextSongSlide;
      tryPlay(audio).then(() => syncPlayback(true, nextSongSlide));
      return;
    }

    if (command.action === "setContentMode") {
      if (contentMode === "song") {
        const nextSongSlide = hasTimeline
          ? getSlideIndexForTime(slides, audio.currentTime, { offsetSeconds: lyricOffsetSeconds })
          : session.slideIndex ?? 0;
        setCurrentSlideIndex(nextSongSlide);
        lastTimelineSlideRef.current = nextSongSlide;
        syncPlayback(true, nextSongSlide);
      }
      return;
    }

    if (command.action === "seekTo") {
      seekToTime(session.playbackPosition ?? 0);
      return;
    }

    if (contentMode === "sermon") {
      return;
    }

    if (command.action === "nextSlide" || command.action === "previousSlide") {
      const nextPosition = session.playbackPosition ?? getSlideStartTime(slides, session.slideIndex ?? 0);
      audio.currentTime = nextPosition;
      const nextSongSlide = hasTimeline
        ? getSlideIndexForTime(slides, nextPosition, { offsetSeconds: lyricOffsetSeconds })
        : session.slideIndex ?? 0;
      setCurrentSlideIndex(nextSongSlide);
      lastTimelineSlideRef.current = nextSongSlide;
      tryPlay(audio).then(() => syncPlayback(true, nextSongSlide));
      return;
    }

    if (command.action === "setSlide") {
      if (command.origin !== "timeline") {
        const nextPosition = session.playbackPosition ?? getSlideStartTime(slides, session.slideIndex ?? 0);
        audio.currentTime = nextPosition;
        const nextSongSlide = hasTimeline
          ? getSlideIndexForTime(slides, nextPosition, { offsetSeconds: lyricOffsetSeconds })
          : session.slideIndex ?? 0;
        setCurrentSlideIndex(nextSongSlide);
        lastTimelineSlideRef.current = nextSongSlide;
        tryPlay(audio).then(() => syncPlayback(true, nextSongSlide));
        return;
      }

      const nextSongSlide = getSlideIndexForTime(slides, session.playbackPosition ?? 0, { offsetSeconds: lyricOffsetSeconds });
      setCurrentSlideIndex(nextSongSlide);
      lastTimelineSlideRef.current = nextSongSlide;
      syncPlayback(true, nextSongSlide);
    }
  }, [
    contentMode,
    hasTimeline,
    lyricOffsetSeconds,
    sendAction,
    session.lastCommand,
    session.playbackPosition,
    session.slideIndex,
    slides
  ]);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        sendAction("nextSlide");
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        sendAction("previousSlide");
        return;
      }

      if (
        event.key === " " ||
        event.key === "k" ||
        event.key === "K" ||
        event.key === "MediaPlayPause"
      ) {
        event.preventDefault();
        handleScreenClickRef.current();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sendAction]);

  const modeBadgeLabel = contentMode === "sermon" ? "讲道模式" : "诗歌模式";
  const footerHint =
    contentMode === "sermon"
      ? "左右键换页，空格或播放键控制音频"
      : "左右键换歌词，空格或播放键控制音频";

  return (
    <main className="presentation-zoom-friendly relative min-h-screen overflow-hidden bg-neutral-950 text-white">
      <div
        className="absolute inset-0 scale-110 bg-cover bg-center blur-2xl"
        style={{
          backgroundImage:
            contentMode === "song" && currentSong?.backgroundUrl
              ? `url(${currentSong.backgroundUrl})`
              : undefined
        }}
      />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.18),transparent_32%),radial-gradient(circle_at_bottom,rgba(249,115,22,0.14),transparent_26%),linear-gradient(180deg,rgba(2,6,23,0.76),rgba(2,6,23,0.96))]" />
      <div className="absolute inset-0 opacity-50 [background-image:linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] [background-size:48px_48px]" />

      <div className="relative z-10 flex min-h-screen flex-col px-5 py-5 md:px-8 md:py-7 xl:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-[0.45em] text-sky-200/75 md:text-xs">
              Zoom Livestream Presenter
            </div>
            <h1 className="mt-3 max-w-[72vw] truncate text-2xl font-semibold text-white md:text-3xl xl:text-4xl">
              {currentStageTitle}
            </h1>
            <p className="mt-2 text-sm text-slate-200/75 md:text-base">{currentStageSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-sm text-white/80 md:text-base">
            <div className="rounded-full border border-white/10 bg-white/6 px-4 py-2 uppercase tracking-[0.25em] text-white/70">
              {modeBadgeLabel}
            </div>
            <div className="rounded-full border border-white/10 bg-white/6 px-4 py-2">
              第 {displayedSlideIndex + 1} / {displayedSlideCount} 页
            </div>
          </div>
        </header>

        <section
          className="relative mt-5 flex flex-1 cursor-pointer items-center justify-center overflow-hidden rounded-[2rem] border border-white/10 bg-black/20 px-4 py-6 shadow-[0_30px_120px_rgba(2,6,23,0.55)] backdrop-blur-sm md:px-8 md:py-8"
          role="button"
          tabIndex={0}
          onClick={handleScreenClick}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              handleScreenClick();
            }
          }}
          title={needsUnlock ? "点击启用音频" : session.isPlaying ? "点击暂停音频" : "点击播放音频"}
        >
          {contentMode === "sermon" ? (
            currentSermonSlide?.url ? (
              <div className="flex h-full w-full items-center justify-center">
                <img
                  src={currentSermonSlide.url}
                  alt={`讲道投影片 ${sermonSlideIndex + 1}`}
                  className="max-h-[78vh] max-w-full rounded-[1.5rem] object-contain shadow-[0_25px_80px_rgba(15,23,42,0.7)]"
                />
              </div>
            ) : (
              <div className="mx-auto max-w-4xl text-center">
                <div className="display-font text-4xl leading-tight text-white md:text-6xl xl:text-7xl">
                  尚无讲道投影片
                </div>
                <p className="mx-auto mt-6 max-w-2xl text-lg leading-8 text-slate-200/75 md:text-2xl">
                  请在 /Users/daihuo/PPT/sermon-slides.json 配置图片路径，
                  并将图片放到 public/sermon/ 后再打开直播窗口。
                </p>
              </div>
            )
          ) : (
            <div
              key={`${currentSong?.slug ?? "empty"}-${displayedSongSlideIndex}`}
              className="animate-lyric-fade mx-auto max-w-6xl text-center"
            >
              <div className="display-font text-[2.25rem] leading-[1.22] text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.65)] md:text-[4.1rem] xl:text-[5.45rem]">
                {renderSlideText(slideText)}
              </div>
              {!session.isPlaying && !needsUnlock && currentSong && (
                <p className="mt-8 text-base tracking-[0.25em] text-white/48 md:text-lg">
                  点击画面开始播放，Zoom 请勾选 Share computer sound
                </p>
              )}
            </div>
          )}
        </section>

        <footer
          className="mt-5 grid gap-4 xl:grid-cols-[1fr_minmax(340px,520px)]"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="rounded-[1.6rem] border border-white/10 bg-slate-950/55 p-4 shadow-[0_20px_80px_rgba(2,6,23,0.38)] backdrop-blur-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-white/78">
              <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
                {session.isPlaying ? "音频播放中" : "音频已暂停"} · {STATUS_LABELS[socketStatus] ?? socketStatus}
              </div>
              <div className="text-xs uppercase tracking-[0.35em] text-white/45">{footerHint}</div>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between text-xs uppercase tracking-[0.35em] text-white/55">
                <span>音频进度</span>
                <span>
                  {formatTime(displayProgress)} / {formatTime(duration)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(duration, 1)}
                step={0.1}
                value={displayProgress}
                className="input-slider mt-3 w-full cursor-pointer"
                onMouseDown={handleProgressDragStart}
                onMouseUp={handleProgressDragEnd}
                onTouchStart={handleProgressDragStart}
                onTouchEnd={handleProgressDragEnd}
                onChange={handleProgressChange}
                aria-label="播放进度"
              />
            </div>

            {hasTimeline && contentMode === "song" ? (
              <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-3 text-xs text-white/65">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium uppercase tracking-[0.3em] text-white/75">歌词微调</span>
                  <button
                    type="button"
                    onClick={() => setLyricOffsetSeconds((value) => Math.max(-10, value - 0.2))}
                    className="rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/20"
                  >
                    -0.2s
                  </button>
                  <button
                    type="button"
                    onClick={() => setLyricOffsetSeconds((value) => Math.min(10, value + 0.2))}
                    className="rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/20"
                  >
                    +0.2s
                  </button>
                  <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-white/75">
                    {lyricOffsetSeconds === 0
                      ? "0s"
                      : `${lyricOffsetSeconds > 0 ? "+" : ""}${lyricOffsetSeconds.toFixed(1)}s`}
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          <div className="rounded-[1.6rem] border border-white/10 bg-slate-950/55 p-4 shadow-[0_20px_80px_rgba(2,6,23,0.38)] backdrop-blur-sm">
            <div className="text-[11px] uppercase tracking-[0.45em] text-sky-200/75">当前输出</div>
            <div className="mt-3 text-lg font-semibold text-white md:text-xl">
              {contentMode === "sermon" ? `讲道第 ${sermonSlideIndex + 1} 页` : `歌词第 ${displayedSongSlideIndex + 1} 页`}
            </div>
            <div className="mt-3 min-h-[7rem] rounded-2xl border border-white/8 bg-black/20 p-4 text-sm leading-7 text-slate-100/88 md:text-base">
              {contentMode === "sermon" ? (
                <p className="text-slate-200/80">
                  当前正在输出讲道投影片，继续使用左右方向键即可切换下一张或上一张。
                </p>
              ) : (
                <div className="whitespace-pre-line">{slideText}</div>
              )}
            </div>

            {audioError ? (
              <div className="mt-4 rounded-2xl border border-amber-300/35 bg-amber-500/18 px-4 py-3 text-sm text-amber-50">
                音频无法载入，请检查当前歌曲的 MP3 文件。
              </div>
            ) : needsUnlock ? (
              <button
                type="button"
                onClick={unlockAudio}
                className="mt-4 w-full rounded-2xl border border-sky-300/30 bg-sky-400/20 px-4 py-3 text-sm font-semibold text-sky-50 transition hover:bg-sky-400/30"
              >
                点击启用本窗口音频
              </button>
            ) : null}
          </div>
        </footer>
      </div>

      <audio
        ref={audioRef}
        src={currentSong?.audioUrl}
        preload="auto"
        onLoadedMetadata={() => {
          setAudioError(false);
          syncPlayback(true);
        }}
        onCanPlay={() => setAudioError(false)}
        onError={() => setAudioError(true)}
        onPlay={() => syncPlayback(true)}
        onPause={() => syncPlayback(true)}
        onSeeked={() => syncPlayback(true)}
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => {
          sendAction("pause");
          syncPlayback(true, slideCount - 1);
        }}
      />
    </main>
  );
}
