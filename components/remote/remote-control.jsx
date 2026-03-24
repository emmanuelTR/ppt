"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { usePresentationSession } from "@/components/use-presentation-session";
import { getLyricIndexForTime } from "@/lib/lyrics-engine";

const STATUS_LABELS = {
  connecting: "连接中",
  connected: "已连接",
  disconnected: "已断开"
};

function formatTime(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds || 0));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = String(safeSeconds % 60).padStart(2, "0");
  return `${minutes}:${remainingSeconds}`;
}

function ControlButton({ disabled, hint, label, onClick, tone = "default" }) {
  const tones = {
    default:
      "border-white/10 bg-slate-900/90 text-white hover:border-sky-300/40 hover:bg-slate-800",
    accent:
      "border-sky-300/30 bg-sky-400/20 text-sky-50 hover:bg-sky-400/30",
    warm:
      "border-orange-300/30 bg-orange-400/20 text-orange-50 hover:bg-orange-400/30"
  };

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`rounded-[1.6rem] border px-5 py-6 text-left transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]}`}
    >
      <div className="text-lg font-semibold">{label}</div>
      <div className="mt-2 text-xs uppercase tracking-[0.35em] text-white/60">{hint}</div>
    </button>
  );
}

export function RemoteControl() {
  const { currentSong, library, sendAction, session, socketStatus } = usePresentationSession();

  const sermon = session.sermon;
  const sermonSlides = sermon?.slides ?? [];
  const contentMode = session.contentMode ?? "song";
  const controlsDisabled = socketStatus !== "connected";

  const songSlides =
    currentSong?.slides?.length > 0
      ? currentSong.slides
      : (currentSong?.lyrics ?? []).map((text, index) => ({
          id: index,
          text,
          startTime: index === 0 ? 0 : null
        }));

  const currentSlides =
    contentMode === "sermon"
      ? sermonSlides.map((slide, index) => ({
          id: `sermon-${index}`,
          text: `讲道投影片 ${index + 1}`,
          imageUrl: slide.url
        }))
      : songSlides;

  const activeSlideIndex =
    contentMode === "sermon"
      ? Math.min(session.sermonSlideIndex ?? 0, Math.max(currentSlides.length - 1, 0))
      : Math.min(
          getLyricIndexForTime(currentSlides, session.playbackPosition ?? 0),
          Math.max(currentSlides.length - 1, 0)
        );

  const activeSlide = currentSlides[activeSlideIndex] ?? null;
  const duration = session.duration || currentSong?.duration || 0;
  const progressValue = Math.min(session.playbackPosition || 0, duration || 0);
  const volumeValue = Math.round((session.volume ?? 0.8) * 100);
  const hasTimeline = songSlides.some((slide) => Number.isFinite(slide.startTime));

  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const [progressDragValue, setProgressDragValue] = useState(0);
  const isDraggingRef = useRef(false);
  const progressDragValueRef = useRef(0);
  const displayProgress = isDraggingRef.current ? progressDragValueRef.current : progressValue;

  function handleProgressDragStart() {
    if (controlsDisabled) return;
    isDraggingRef.current = true;
    progressDragValueRef.current = progressValue;
    setProgressDragValue(progressValue);
    setIsDraggingProgress(true);
  }

  function handleProgressDragEnd() {
    if (!isDraggingRef.current) return;
    const value = progressDragValueRef.current;
    isDraggingRef.current = false;
    setIsDraggingProgress(false);
    sendAction("seekTo", value);
  }

  function handleProgressChange(event) {
    const value = Number(event.target.value);
    progressDragValueRef.current = value;
    setProgressDragValue(value);
    if (!isDraggingRef.current) sendAction("seekTo", value);
  }

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#07111c_0%,#020617_100%)] px-4 py-5 text-white sm:px-6">
      <div className="mx-auto flex min-h-[calc(100vh-2.5rem)] max-w-md flex-col gap-4">
        <section className="glass-panel rounded-[2rem] p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.45em] text-sky-200/70">直播遥控台</p>
              <h1 className="mt-3 text-2xl font-semibold text-white">
                {contentMode === "sermon"
                  ? sermon?.title ?? "讲道投影片"
                  : currentSong?.title ?? "正在加载歌单"}
              </h1>
              <p className="mt-2 text-sm text-slate-300/80">
                {contentMode === "sermon"
                  ? "同一直播窗口正在输出讲道投影片"
                  : "同一直播窗口正在输出歌曲与同步歌词"}
              </p>
            </div>
            <div className="rounded-full border border-white/10 bg-white/5 px-3 py-2 text-xs uppercase tracking-[0.25em] text-white/70">
              {STATUS_LABELS[socketStatus] ?? socketStatus}
            </div>
          </div>

          <div className="mt-5 rounded-[1.5rem] border border-white/8 bg-black/20 p-4">
            <div className="flex items-center justify-between text-xs uppercase tracking-[0.35em] text-slate-300/75">
              <span>
                第 {activeSlideIndex + 1}/{Math.max(currentSlides.length, 1)} 页
              </span>
              <span>
                {contentMode === "sermon"
                  ? "讲道投影片"
                  : hasTimeline
                    ? "自动时间轴"
                    : "手动翻页"}
              </span>
            </div>

            {contentMode === "sermon" && activeSlide?.imageUrl ? (
              <div className="mt-4 overflow-hidden rounded-[1.25rem] border border-white/8 bg-slate-950/70">
                <img
                  src={activeSlide.imageUrl}
                  alt={`讲道投影片 ${activeSlideIndex + 1}`}
                  className="h-44 w-full object-contain"
                />
              </div>
            ) : null}

            <div className="display-font mt-4 whitespace-pre-line text-2xl leading-tight text-white">
              {contentMode === "sermon"
                ? activeSlide?.text ?? "暂无讲道投影片"
                : activeSlide?.text ?? "暂无歌词内容"}
            </div>

            <div className="mt-5">
              <div className="flex items-center justify-between text-xs uppercase tracking-[0.35em] text-slate-300/75">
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
                disabled={controlsDisabled}
                onMouseDown={handleProgressDragStart}
                onMouseUp={handleProgressDragEnd}
                onTouchStart={handleProgressDragStart}
                onTouchEnd={handleProgressDragEnd}
                onChange={handleProgressChange}
                className="input-slider mt-3 w-full"
              />
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between text-xs uppercase tracking-[0.35em] text-slate-300/75">
                <span>音量控制</span>
                <span>{volumeValue}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={volumeValue}
                disabled={controlsDisabled}
                onChange={(event) => sendAction("setVolume", Number(event.target.value) / 100)}
                className="input-slider mt-3 w-full"
              />
            </div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3">
          <ControlButton
            disabled={controlsDisabled}
            hint="音频"
            label={session.isPlaying ? "暂停" : "播放"}
            onClick={() => sendAction("playPause")}
            tone="accent"
          />
          <ControlButton
            disabled={controlsDisabled}
            hint="歌曲"
            label="重播本首"
            onClick={() => sendAction("restartSong")}
            tone="warm"
          />
          <ControlButton
            disabled={controlsDisabled}
            hint="进度"
            label="快退 5 秒"
            onClick={() => sendAction("seekTo", Math.max(0, (session.playbackPosition ?? 0) - 5))}
          />
          <ControlButton
            disabled={controlsDisabled}
            hint="进度"
            label="快进 5 秒"
            onClick={() =>
              sendAction(
                "seekTo",
                Math.min(
                  (session.duration || currentSong?.duration || 0) || (session.playbackPosition ?? 0) + 5,
                  (session.playbackPosition ?? 0) + 5
                )
              )
            }
          />
          <ControlButton
            disabled={controlsDisabled}
            hint={contentMode === "sermon" ? "讲道" : "歌词"}
            label="上一页"
            onClick={() => sendAction("previousSlide")}
          />
          <ControlButton
            disabled={controlsDisabled}
            hint={contentMode === "sermon" ? "讲道" : "歌词"}
            label="下一页"
            onClick={() => sendAction("nextSlide")}
          />
          <ControlButton
            disabled={controlsDisabled}
            hint="音量"
            label="音量 -"
            onClick={() => sendAction("volumeDown")}
          />
          <ControlButton
            disabled={controlsDisabled}
            hint="音量"
            label="音量 +"
            onClick={() => sendAction("volumeUp")}
          />
          <div className="col-span-2">
            <ControlButton
              disabled={controlsDisabled}
              hint="歌单"
              label="下一首"
              onClick={() => sendAction("nextSong")}
              tone="accent"
            />
          </div>
          <div className="col-span-2 flex gap-3">
            <ControlButton
              disabled={controlsDisabled}
              hint="直播输出"
              label="讲道模式"
              onClick={() => sendAction("setContentMode", "sermon")}
              tone={contentMode === "sermon" ? "accent" : "default"}
            />
            <ControlButton
              disabled={controlsDisabled}
              hint="直播输出"
              label="诗歌模式"
              onClick={() => sendAction("setContentMode", "song")}
              tone={contentMode === "song" ? "accent" : "default"}
            />
          </div>
        </section>

        <section className="glass-panel rounded-[2rem] p-5 text-sm text-slate-200/80">
          <div className="flex items-center justify-between gap-4">
            <p className="font-medium text-white">
              {contentMode === "sermon" ? "讲道投影片目录" : "歌词跳转"}
            </p>
            <p className="text-xs uppercase tracking-[0.35em] text-slate-300/70">点击任意页跳转</p>
          </div>

          <div className="mt-4 grid gap-2">
            {currentSlides.map((slide, index) => {
              const active = index === activeSlideIndex;

              return (
                <button
                  key={slide.id ?? index}
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => sendAction("setSlide", index)}
                  className={`rounded-2xl border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? "border-sky-300/30 bg-sky-400/15 text-white"
                      : "border-white/8 bg-white/5 hover:border-sky-300/20 hover:bg-white/10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 text-[11px] uppercase tracking-[0.35em] text-white/55">
                    <span>第 {index + 1} 页</span>
                    <span>
                      {contentMode === "song" && Number.isFinite(slide.startTime)
                        ? formatTime(slide.startTime)
                        : contentMode === "sermon"
                          ? "讲道"
                          : "--:--"}
                    </span>
                  </div>
                  <div className="mt-2 whitespace-pre-line text-base leading-6">
                    {contentMode === "sermon" ? slide.text : slide.text}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="glass-panel rounded-[2rem] p-5 text-sm text-slate-200/80">
          <div className="flex items-center justify-between gap-4">
            <p className="font-medium text-white">本周歌单</p>
            <Link href="/present" className="text-sky-200 hover:text-sky-100">
              打开直播窗口
            </Link>
          </div>

          <div className="mt-4 space-y-2">
            {(library?.playlist ?? []).map((slug, index) => {
              const song = library?.songs?.[slug];
              const active = index === session.songIndex;

              return (
                <button
                  key={slug}
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => sendAction("selectSong", index)}
                  className={`w-full rounded-2xl border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? "border-sky-300/30 bg-sky-400/15 text-white"
                      : "border-white/8 bg-white/5 hover:border-sky-300/20 hover:bg-white/10"
                  }`}
                >
                  <div className="text-xs uppercase tracking-[0.35em] text-white/55">第 {index + 1} 首</div>
                  <div className="mt-1 text-base font-medium">{song?.title ?? slug}</div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}
