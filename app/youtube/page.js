"use client";

import { useState } from "react";

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

export default function YoutubeToolsPage() {
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState(null);
  const [formats, setFormats] = useState([]);

  async function handleAnalyze(e) {
    e.preventDefault();
    setError("");
    setInfo(null);
    setFormats([]);
    const trimmed = url.trim();
    if (!trimmed) {
      setError("请输入 YouTube 链接。");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/youtube/formats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "解析失败，请稍后重试。");
        return;
      }
      setInfo({
        title: data.title,
        duration: data.duration,
        thumbnail: data.thumbnail
      });
      setFormats(Array.isArray(data.formats) ? data.formats : []);
    } catch (err) {
      setError("服务器暂时无法处理请求，请确认已安装 yt-dlp。");
    } finally {
      setLoading(false);
    }
  }

  function formatDuration(totalSeconds) {
    if (!totalSeconds || !Number.isFinite(totalSeconds)) return "";
    const seconds = Math.floor(totalSeconds);
    const minutes = Math.floor(seconds / 60);
    const remain = String(seconds % 60).padStart(2, "0");
    return `${minutes}:${remain}`;
  }

  function handleDownload(format) {
    if (!url || !format?.id) return;
    const params = new URLSearchParams({
      url: url.trim(),
      format: format.id,
      ext: format.ext || "bin"
    });
    window.open(`/api/youtube/download?${params.toString()}`, "_blank", "noopener,noreferrer");
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 md:px-8">
      <div className="mx-auto flex max-w-4xl flex-col gap-8">
        <header>
          <p className="text-xs uppercase tracking-[0.4em] text-sky-300/70">YouTube 工具</p>
          <h1 className="mt-3 text-2xl font-semibold md:text-3xl">YouTube 转档与下载</h1>
          <p className="mt-3 text-sm text-slate-300 md:text-base">
            在本地教会服务器上，输入 YouTube 链接，列出可下载的音频与视频格式。
            仅用于你已拥有使用权限的素材，请遵守 YouTube 与版权条款。
          </p>
        </header>

        <section className="glass-panel rounded-2xl border border-slate-700/70 bg-slate-900/80 p-5 shadow-lg">
          <form onSubmit={handleAnalyze} className="space-y-4">
            <label className="block text-sm font-medium text-slate-100">
              YouTube 链接
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="例如：https://www.youtube.com/watch?v=..."
                className="mt-2 w-full rounded-xl border border-slate-600 bg-slate-950/60 px-3 py-2 text-sm outline-none ring-sky-400/40 focus:border-sky-400 focus:ring-2"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
              <span>服务器需已安装 yt-dlp 和 ffmpeg。</span>
              <button
                type="submit"
                disabled={loading}
                className={classNames(
                  "rounded-full px-5 py-2 text-sm font-semibold shadow-sm transition",
                  loading
                    ? "cursor-wait bg-sky-500/40 text-sky-100"
                    : "bg-sky-500 text-slate-950 hover:bg-sky-400"
                )}
              >
                {loading ? "正在解析..." : "解析可下載格式"}
              </button>
            </div>
          </form>
          {error && (
            <p className="mt-3 text-sm text-red-400">
              {error}
            </p>
          )}
        </section>

        {info && (
          <section className="glass-panel rounded-2xl border border-slate-700/70 bg-slate-900/80 p-5 shadow-lg">
            <div className="flex flex-col gap-4 md:flex-row">
              {info.thumbnail && (
                <div className="h-32 w-56 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-800/60">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={info.thumbnail}
                    alt={info.title || "YouTube 縮圖"}
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
              <div className="flex-1">
                <p className="text-xs uppercase tracking-[0.35em] text-sky-300/70">影片資訊</p>
                <h2 className="mt-2 text-lg font-semibold text-slate-50">
                  {info.title || "未命名视频"}
                </h2>
                {info.duration && (
                  <p className="mt-1 text-xs text-slate-400">
                    时长：约 {formatDuration(info.duration)}
                  </p>
                )}
                <p className="mt-3 text-xs text-slate-400">
                  下方列出了 yt-dlp 提供的多种常用格式：
                  建议敬拜时优先下载「音频」作为伴奏，若需要完整 MV，请选择「视频+音频」格式。
                  标注为「视频（不含音频）」的条目仅有画面，下载后没有声音。
                </p>
              </div>
            </div>

            <div className="mt-5 overflow-x-auto rounded-xl border border-slate-700/70 bg-slate-950/60">
              <table className="min-w-full text-left text-xs text-slate-100">
                <thead className="bg-slate-900/80 text-slate-300">
                  <tr>
                    <th className="px-3 py-2">格式 ID</th>
                    <th className="px-3 py-2">类型</th>
                    <th className="px-3 py-2">清晰度 / 音质</th>
                    <th className="px-3 py-2">预估大小</th>
                    <th className="px-3 py-2 text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {formats.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                        未找到可用格式，请确认链接有效或稍后再试。
                      </td>
                    </tr>
                  )}
                  {formats.map((f) => (
                    <tr
                      key={`${f.id}-${f.ext}`}
                      className="border-t border-slate-800/80 hover:bg-slate-900/60"
                    >
                      <td className="px-3 py-2 font-mono text-[11px] text-sky-200/90">
                        {f.id}
                      </td>
                      <td className="px-3 py-2 text-[11px] tracking-[0.15em] text-slate-300/80">
                        {f.type === "audio"
                          ? "音频"
                          : f.type === "video"
                            ? "视频（不含音频）"
                            : "视频+音频"}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-200">
                        {f.type === "audio" ? (
                          (() => {
                            if (!f.abr) return "音质：--";
                            const match = /(\d+)/.exec(f.abr);
                            const kbps = match ? Number(match[1]) : NaN;
                            let level = "基础音质";
                            if (kbps >= 256) level = "高音质";
                            else if (kbps >= 160) level = "标准音质";
                            return `${level}（约 ${f.abr}）`;
                          })()
                        ) : (
                          <>
                            {f.qualityLabel && (
                              <span className="mr-1 inline-flex rounded-full bg-sky-500/15 px-2 py-[2px] text-[10px] font-semibold text-sky-200">
                                {f.qualityLabel}
                              </span>
                            )}
                            <span>{f.resolution || "-"}</span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-300/90">
                        {f.size || "-"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleDownload(f)}
                          className="rounded-full bg-sky-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400"
                        >
                          下载 {f.ext || ""}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

