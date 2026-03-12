"use client";

import { useEffect, useRef, useState } from "react";
import { usePresentationSession } from "@/components/use-presentation-session";
import { getSlideIndexForTime, getSlideStartTime } from "@/lib/lyrics-engine";

const STATUS_LABELS = {
  connecting: "连接中",
  connected: "已连接",
  disconnected: "已断开"
};

const PLAYBACK_SYNC_INTERVAL = 800;
const LYRICS_TICK_MS = 100;
const SLIDE_LEAD_SECONDS = 1;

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

export function PresentationScreen() {
  const audioRef = useRef(null);
  const lastCommandIdRef = useRef(0);
  const lastPlaybackSyncRef = useRef(0);
  const lastTimelineSlideRef = useRef(0);
  const lastTimeUpdateRef = useRef(0);
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const [progressDragValue, setProgressDragValue] = useState(0);
  const isDraggingProgressRef = useRef(false);
  const progressDragValueRef = useRef(0);
  const handleScreenClickRef = useRef(() => {});
  const { currentSong, sendAction, session, socketStatus } = usePresentationSession();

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

  const [lyricOffsetSeconds, setLyricOffsetSeconds] = useState(0);
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [audioError, setAudioError] = useState(false);

  const displayedSlideIndex = hasTimeline ? currentSlideIndex : session.slideIndex;
  const slideNumber = Math.min(displayedSlideIndex + 1, slideCount);
  const slideText = slides[displayedSlideIndex]?.text ?? "等待加载本周歌单";

  /**
   * ① 音訊自由拖動：唯一入口。先改 audio.currentTime，再依時間重算歌詞，不依賴 server。
   * 拖動 / seek 後立即跳轉、立即更新歌詞。
   */
  function seekToTime(newTime) {
    const audio = audioRef.current;
    if (!audio) return;
    const unclamped = Number(newTime) || 0;
    const min = Math.max(0, playbackStart || 0);
    const max = Number.isFinite(playbackEnd) && playbackEnd > 0 ? playbackEnd : duration || unclamped;
    const t = Math.min(Math.max(unclamped, min), max);
    audio.currentTime = t;
    const idx = hasTimeline
      ? getSlideIndexForTime(slides, t + lyricOffsetSeconds, { leadSeconds: SLIDE_LEAD_SECONDS })
      : session.slideIndex;
    setCurrentSlideIndex(idx);
    lastTimelineSlideRef.current = idx;
    sendAction("seekTo", t);
    tryPlay(audio).then(() => syncPlayback(true, idx));
  }

  function syncPlayback(force = false, slideIndex = displayedSlideIndex) {
    if (isDraggingProgressRef.current && !force) return;
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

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

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    audio.volume = session.volume ?? 0.8;
  }, [session.volume, currentSong?.slug]);

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

    setAudioError(false);
    const startPos = Math.max(0, Number(playbackStart) || 0);
    audio.currentTime = startPos;
    setCurrentSlideIndex(0);
    lastTimelineSlideRef.current = 0;
    syncPlayback(true, 0);
  }, [currentSong?.slug, playbackStart]);

  useEffect(() => {
    const audio = audioRef.current;

    if (!audio) {
      return;
    }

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
      const nextPosition = getSlideStartTime(slides, 0);
      audio.currentTime = nextPosition;
      setCurrentSlideIndex(0);
      lastTimelineSlideRef.current = 0;
      syncPlayback(true, 0);
      return;
    }

    if (
      command.action === "nextSlide" ||
      command.action === "previousSlide" ||
      command.action === "selectSong"
    ) {
      const nextPosition = getSlideStartTime(slides, session.slideIndex);
      audio.currentTime = nextPosition;
      const idx = hasTimeline
        ? getSlideIndexForTime(slides, nextPosition, { leadSeconds: SLIDE_LEAD_SECONDS })
        : session.slideIndex;
      setCurrentSlideIndex(idx);
      lastTimelineSlideRef.current = idx;
      tryPlay(audio).then(() => syncPlayback(true, idx));
      return;
    }

    if (command.action === "setSlide") {
      if (command.origin !== "timeline") {
        const nextPosition = getSlideStartTime(slides, session.slideIndex);
        audio.currentTime = nextPosition;
        const idx = hasTimeline
          ? getSlideIndexForTime(slides, nextPosition, { leadSeconds: SLIDE_LEAD_SECONDS })
          : session.slideIndex;
        setCurrentSlideIndex(idx);
        lastTimelineSlideRef.current = idx;
        tryPlay(audio).then(() => syncPlayback(true, idx));
        return;
      }
      setCurrentSlideIndex(session.slideIndex);
      lastTimelineSlideRef.current = session.slideIndex;
      syncPlayback(true, session.slideIndex);
      return;
    }

    if (command.action === "seekTo") {
      seekToTime(session.playbackPosition ?? 0);
    }
  }, [
    hasTimeline,
    lyricOffsetSeconds,
    session.lastCommand,
    session.playbackPosition,
    session.slideIndex,
    slides
  ]);

  function unlockAudio() {
    const audio = audioRef.current;

    if (!audio) return;

    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        setNeedsUnlock(false);
        syncPlayback(true);
      }).catch(() => {
        setNeedsUnlock(true);
      });
    } else {
      setNeedsUnlock(false);
      syncPlayback(true);
    }
  }

  /** 點擊畫面：若需解鎖則解鎖音訊，否則切換播放/暫停。必須在點擊當下直接調用 play() 通過瀏覽器手勢檢查。 */
  function handleScreenClick() {
    const audio = audioRef.current;
    if (needsUnlock) {
      unlockAudio();
      return;
    }
    if (!session.isPlaying && audio) {
      const p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          setNeedsUnlock(false);
          sendAction("playPause");
          syncPlayback(true);
        }).catch(() => {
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

  function handleProgressChange(e) {
    const v = Number(e.target.value);
    progressDragValueRef.current = v;
    setProgressDragValue(v);
    if (!isDraggingProgressRef.current) seekToTime(v);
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
      const nextSlideIndex = getSlideIndexForTime(slides, effectiveTime, {
        leadSeconds: SLIDE_LEAD_SECONDS
      });
      setCurrentSlideIndex(nextSlideIndex);
      lastTimelineSlideRef.current = nextSlideIndex;
      syncPlayback(false, nextSlideIndex);
    } else {
      syncPlayback(false, session.slideIndex);
    }
  }

  useEffect(() => {
    handleScreenClickRef.current = handleScreenClick;
  });

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        sendAction("nextSlide");
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        sendAction("previousSlide");
      }
      if (e.key === " ") {
        e.preventDefault();
        handleScreenClickRef.current();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sendAction]);

  const contentMode = session.contentMode ?? "song";
  const sermon = session.sermon;
  const sermonSlides = sermon?.slides ?? [];
  const sermonSlideIndex = Math.min(session.sermonSlideIndex ?? 0, Math.max(sermonSlides.length - 1, 0));
  const sermonSlideCount = Math.max(sermonSlides.length, 1);
  const currentSermonSlide = sermonSlides[sermonSlideIndex];

  if (contentMode === "sermon") {
    return (
      <main className="presentation-zoom-friendly relative flex min-h-screen flex-col overflow-hidden bg-neutral-950 text-white">
        <div className="absolute inset-0 bg-slate-950" />
        <div className="relative z-10 flex min-h-screen flex-col">
          <header className="flex shrink-0 items-center justify-between gap-4 px-6 py-4 text-sm uppercase tracking-widest text-white/80 md:text-base">
            <div className="max-w-[60vw] truncate">
              {sermon?.title ?? "講道"}
            </div>
            <div>
              第 {sermonSlideIndex + 1} / {sermonSlideCount} 頁
            </div>
          </header>
          <section className="relative flex flex-1 items-center justify-center p-4">
            {currentSermonSlide?.url ? (
              <img
                src={currentSermonSlide.url}
                alt={`投影片 ${sermonSlideIndex + 1}`}
                className="max-h-full max-w-full object-contain drop-shadow-2xl"
              />
            ) : (
              <p className="display-font text-center text-2xl text-white/70 md:text-4xl">
                尚無講道投影片，請在 sermon-slides.json 設定並將圖片放入 public/sermon/
              </p>
            )}
          </section>
          <footer className="shrink-0 px-6 py-3 text-center text-xs text-white/50">
            {STATUS_LABELS[socketStatus] ?? socketStatus} · 左右鍵換頁
          </footer>
        </div>
      </main>
    );
  }

  return (
    <main className="presentation-zoom-friendly relative min-h-screen overflow-hidden bg-neutral-950 text-white">
      <div
        className="absolute inset-0 scale-110 bg-cover bg-center blur-xl"
        style={{
          backgroundImage: currentSong?.backgroundUrl
            ? `url(${currentSong.backgroundUrl})`
            : undefined
        }}
      />
      <div className="absolute inset-0 bg-slate-950/65" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.15),transparent_35%),radial-gradient(circle_at_bottom,rgba(249,115,22,0.16),transparent_28%)]" />

      <div className="relative z-10 flex min-h-screen flex-col px-6 py-6 md:px-10 md:py-8">
        <header className="flex items-center justify-between gap-4 text-xs uppercase tracking-[0.4em] text-white/70">
          <div className="max-w-[60vw] truncate">
            {currentSong?.title ?? "教会敬拜投影系统"}
          </div>
          <div>
            第 {slideNumber}/{slideCount} 页
          </div>
        </header>

        <section
          className="flex flex-1 cursor-pointer items-center justify-center"
          role="button"
          tabIndex={0}
          onClick={handleScreenClick}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleScreenClick();
            }
            if (e.key === "ArrowRight") {
              e.preventDefault();
              sendAction("nextSlide");
            }
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              sendAction("previousSlide");
            }
          }}
          title={needsUnlock ? "點擊啟用音訊" : session.isPlaying ? "點擊暫停" : "點擊播放"}
        >
          <div
            key={`${currentSong?.slug ?? "empty"}-${displayedSlideIndex}`}
            className="animate-lyric-fade display-font max-w-6xl text-center text-4xl leading-tight text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] drop-shadow-[0_8px_24px_rgba(0,0,0,0.6)] md:text-6xl xl:text-7xl"
          >
            {slideText.split("\n").map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
            {!session.isPlaying && !needsUnlock && currentSong && (
              <p className="mt-8 text-lg font-normal tracking-wide text-white/50">
                點擊畫面播放
              </p>
            )}
          </div>
        </section>

        <footer
          className="flex flex-wrap items-center justify-between gap-4 text-sm text-white/75"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
            {session.isPlaying ? "播放中" : "已暂停"} · {STATUS_LABELS[socketStatus] ?? socketStatus}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 px-2">
            <div className="flex items-center justify-between text-xs text-white/60">
              <span>{formatTime(displayProgress)} / {formatTime(duration)}</span>
              <span>{hasTimeline ? " 时间轴自动跟随" : " 手动翻页"}</span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(duration, 1)}
              step={0.1}
              value={displayProgress}
              className="input-slider w-full cursor-pointer"
              onMouseDown={handleProgressDragStart}
              onMouseUp={handleProgressDragEnd}
              onTouchStart={handleProgressDragStart}
              onTouchEnd={handleProgressDragEnd}
              onChange={handleProgressChange}
              aria-label="播放进度"
            />
            {hasTimeline && (
              <div className="mt-2 rounded border border-white/10 bg-black/20 px-3 py-2 text-xs text-white/60">
                <div className="mb-1.5 font-medium text-white/80">歌詞時間軸調試</div>
                <div className="mb-1">
                  <span className="text-white/50">當前時間：</span>
                  <span className="font-mono">{formatTime(displayProgress)}</span>
                </div>
                <div className="mb-2 line-clamp-2">
                  <span className="text-white/50">當前歌詞：</span>
                  <span className="text-white/90">{slideText.split("\n")[0] || "—"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-white/50">微調:</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLyricOffsetSeconds((o) => Math.max(-10, o - 0.2));
                    }}
                    className="rounded bg-white/10 px-2 py-1 hover:bg-white/20"
                  >
                    −0.2s
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLyricOffsetSeconds((o) => Math.min(10, o + 0.2));
                    }}
                    className="rounded bg-white/10 px-2 py-1 hover:bg-white/20"
                  >
                    +0.2s
                  </button>
                  <span className="mx-1 text-white/40">|</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLyricOffsetSeconds((o) => Math.max(-10, o - 0.5));
                    }}
                    className="rounded bg-white/10 px-2 py-1 hover:bg-white/20"
                  >
                    −0.5s
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLyricOffsetSeconds((o) => Math.min(10, o + 0.5));
                    }}
                    className="rounded bg-white/10 px-2 py-1 hover:bg-white/20"
                  >
                    +0.5s
                  </button>
                  <span className="min-w-[3.5rem] text-center font-mono text-white/70">
                    {lyricOffsetSeconds === 0 ? "0s" : `${lyricOffsetSeconds > 0 ? "+" : ""}${lyricOffsetSeconds}s`}
                  </span>
                </div>
              </div>
            )}
          </div>

          {audioError ? (
            <div className="rounded-full border border-amber-300/40 bg-amber-500/20 px-5 py-3 text-amber-100">
              音訊無法載入，請檢查歌曲檔案
            </div>
          ) : needsUnlock ? (
            <button
              type="button"
              onClick={unlockAudio}
              className="rounded-full border border-sky-300/30 bg-sky-400/20 px-5 py-3 font-medium text-sky-50 transition hover:bg-sky-400/30"
            >
              點擊啟用本屏音訊（瀏覽器需手勢解鎖）
            </button>
          ) : null}
        </footer>
      </div>

      <audio
        ref={audioRef}
        src={currentSong?.audioUrl}
        preload="auto"
        onLoadedMetadata={() => { setAudioError(false); syncPlayback(true); }}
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
