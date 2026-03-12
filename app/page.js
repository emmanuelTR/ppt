import Link from "next/link";

const routes = [
  {
    href: "/present",
    label: "投影屏幕",
    title: "打开主显示画面",
    description:
      "全屏显示歌词、歌曲标题、背景图片，并与音频播放状态实时同步。"
  },
  {
    href: "/remote",
    label: "手机遥控",
    title: "用手机控制播放",
    description:
      "适配手机的大按钮界面，支持播放、暂停、音量调节、切换歌词和切歌。"
  },
  {
    href: "/youtube",
    label: "YouTube 工具",
    title: "转换与下载音频/视频",
    description:
      "输入 YouTube 链接，在本地服务器上列出可用格式，并下载不同清晰度的视频或音频，用于导入敬拜歌曲。"
  }
];

export default function HomePage() {
  return (
    <main className="relative min-h-screen overflow-hidden px-6 py-10 md:px-10">
      <div className="texture-grid absolute inset-0 opacity-70" />
      <div className="relative mx-auto flex min-h-[calc(100vh-5rem)] max-w-6xl flex-col justify-between gap-10">
        <section className="grid gap-8 lg:grid-cols-[1.3fr_0.7fr]">
          <div className="glass-panel rounded-[2rem] p-8 md:p-12">
            <p className="mb-4 text-xs uppercase tracking-[0.5em] text-sky-200/80">
              导航
            </p>
            <h1 className="display-font max-w-3xl text-4xl leading-tight text-white md:text-6xl">
              教会敬拜投影系统导航
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-7 text-slate-200/85 md:text-lg">
              这是本系统的导航页：从这里进入投影屏幕与手机遥控，
              适合小型教会在主日聚会中投影歌词、播放 MP3，并通过同一 Wi-Fi 下的手机远程控制。
            </p>
            <div className="mt-8 flex flex-wrap gap-3 text-sm text-slate-200/90">
              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
                Next.js + React
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
                Node.js WebSocket 实时同步
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
                时间轴自动切页
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2">
                Tailwind CSS
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2">本地 JSON 歌曲库</span>
            </div>
          </div>

          <div className="glass-panel rounded-[2rem] p-8">
            <h2 className="text-lg font-semibold text-white">系统说明</h2>
            <div className="mt-6 space-y-5 text-sm leading-7 text-slate-200/85">
              <p>
                每首歌保存在 <code>/songs</code> 目录中，歌词写在
                <code> song.json</code> 里。
              </p>
              <p>
                每周敬拜顺序从 <code>playlist.json</code> 读取。
              </p>
              <p>
                投影端和手机遥控端通过 WebSocket 保持实时同步。
              </p>
              <p>
                每一页歌词可配置开始时间，播放器会按 MP3 进度自动切换到对应 PPT 页面。
              </p>
              <p>
                已内置占位音频和背景图回退逻辑，在替换成教会自己的媒体文件前也能先跑起来。
              </p>
            </div>
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          {routes.map((route) => (
            <Link
              key={route.href}
              href={route.href}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-panel group rounded-[1.8rem] p-7 transition duration-200 hover:-translate-y-1 hover:border-sky-300/30 hover:bg-slate-900/80"
            >
              <p className="text-xs uppercase tracking-[0.45em] text-sky-200/75">
                {route.label}
              </p>
              <h2 className="mt-4 text-2xl font-semibold text-white">{route.title}</h2>
              <p className="mt-3 max-w-xl text-sm leading-7 text-slate-200/80">
                {route.description}
              </p>
              <p className="mt-6 text-sm font-medium text-sky-200 transition group-hover:text-sky-100">
                打开 {route.href}
              </p>
            </Link>
          ))}
        </section>

        <section className="mt-8 grid gap-4 md:grid-cols-2">
          <div className="glass-panel rounded-[1.8rem] p-7 text-sm text-slate-200/85">
            <p className="text-xs uppercase tracking-[0.45em] text-sky-200/75">
              YouTube 转 MP3
            </p>
            <h2 className="mt-3 text-xl font-semibold text-white">下载 YouTube 音频并导入歌曲</h2>
            <p className="mt-3 leading-7">
              若想从 YouTube 获取歌曲，建议优先使用右上角的「YouTube 工具」页面，输入链接后即可在线选择音频格式下载。
            </p>
            <p className="mt-2 text-xs text-slate-300/80">
              仅限你已拥有使用权限的素材，请遵守 YouTube 与版权条款。
            </p>
          </div>

          <div className="glass-panel rounded-[1.8rem] p-7 text-sm text-slate-200/85">
            <p className="text-xs uppercase tracking-[0.45em] text-sky-200/75">
              MP3 → WAV
            </p>
            <h2 className="mt-3 text-xl font-semibold text-white">为 Aeneas 对齐生成 16kHz WAV</h2>
            <p className="mt-3 leading-7">
              在这里直接上传 MP3 文件，系统会在服务器上使用 ffmpeg 转成 16kHz 单声道 WAV，方便后续做强制对齐或语音识别。
            </p>
            <form
              className="mt-4 space-y-3 text-xs"
              action="/api/convert/mp3-to-wav"
              method="POST"
              encType="multipart/form-data"
            >
              <input
                type="file"
                name="file"
                accept="audio/mpeg,audio/mp3"
                className="block w-full text-xs text-slate-200 file:mr-3 file:rounded-full file:border-0 file:bg-sky-500 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-950 hover:file:bg-sky-400"
                required
              />
              <p className="text-[11px] text-slate-400">
                上传后会直接下载转换好的 <code>.wav</code> 文件（16kHz 单声道）。
              </p>
              <button
                type="submit"
                className="rounded-full bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                上传并转换为 WAV
              </button>
            </form>
          </div>

          <div className="glass-panel rounded-[1.8rem] p-7 text-sm text-slate-200/85">
            <p className="text-xs uppercase tracking-[0.45em] text-sky-200/75">
              音频 → 歌词时间轴
            </p>
            <h2 className="mt-3 text-xl font-semibold text-white">从 MP3 / WAV 识别歌词并自动分页</h2>
            <p className="mt-3 leading-7">
              若只有音频没有文字歌词，可以在这里上传 WAV / MP3 文件，服务器会通过 Whisper 尝试识别出中文歌词并返回纯文本。
            </p>
            <form
              className="mt-4 space-y-3 text-xs"
              action="/api/convert/wav-to-lyrics"
              method="POST"
              encType="multipart/form-data"
              target="_blank"
            >
              <input
                type="file"
                name="file"
                accept="audio/wav,audio/x-wav,audio/mpeg,audio/mp3"
                className="block w-full text-xs text-slate-200 file:mr-3 file:rounded-full file:border-0 file:bg-sky-500 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-950 hover:file:bg-sky-400"
                required
              />
              <p className="text-[11px] text-slate-400">
                需要先在服务器安装 <code>whisper</code> 命令行工具和 <code>ffmpeg</code>。结果会在新窗口以 JSON 显示
                <code>lyrics</code> 字段，可复制后整理进 <code>song.json</code>。
              </p>
              <button
                type="submit"
                className="rounded-full bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                上传并识别歌词
              </button>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}
