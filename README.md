# 教会敬拜投影系统

一个适用于小型教会、可在本地 Wi-Fi 网络中运行的轻量化敬拜投影原型系统。

## 功能

- `/present` 投影模式，显示大字号歌词、歌曲标题、背景图片和同步的播放状态
- `/remote` 手机优先的遥控界面，支持播放、暂停、音量、拖动进度、切换歌词、下一首和重播
- 歌曲支持逐页时间轴，MP3 播放到对应秒数时自动切换 PPT 歌词
- Node.js 自定义服务端，将 Next.js 与 WebSocket 部署在同一端口
- 使用本地 JSON 存储歌单和歌曲配置
- 内置占位媒体回退逻辑，替换真实素材前也可以先运行

## 项目结构

```text
app/
  api/library/route.js
  present/page.js
  remote/page.js
components/
  present/presentation-screen.jsx
  remote/remote-control.jsx
  use-presentation-session.jsx
lib/
  song-library.js
songs/
  amazing-grace/
    song.json
    audio.mp3
    background.jpg
  god-is-my-strength/
  glory-to-god/
  holy-holy-holy/
playlist.json
server.js
```

## 本地运行

```bash
npm install
npm run dev
```

让电脑和手机连接同一个教会 Wi-Fi 后，访问：

- `http://YOUR-COMPUTER-IP:7777/present`
- `http://YOUR-COMPUTER-IP:7777/remote`

服务启动后会在终端打印局域网访问地址。

## 歌曲目录格式

每首歌放在 `/songs/<slug>/` 目录下：

- `song.json` 保存歌曲标题和歌词分页
- `audio.mp3` 保存伴奏音频
- `background.jpg` 保存投影背景图

示例 `song.json`：

```json
{
  "title": "奇异恩典",
  "artist": "示例",
  "duration": 146.2,
  "slides": [
    {
      "text": "奇异恩典\n何等甘甜",
      "startTime": 0
    },
    {
      "text": "我罪已得赦免\n前来蒙恩",
      "startTime": 18.4
    }
  ]
}
```

兼容旧格式：

- 旧版 `lyrics: ["第一页", "第二页"]` 仍可正常加载
- 如果使用旧版歌词数组，可额外加 `timeline: [0, 18.4, 37.2]` 来启用自动切页

## 导入已授权素材

如果你已经有可使用的 MP3 和歌词文本，可以直接用脚本导入：

```bash
npm run import:song -- \
  --slug follow-the-lord \
  --title "今生跟随主耶稣" \
  --audio /绝对路径/audio.mp3 \
  --lyrics /绝对路径/lyrics.txt \
  --timeline 0,24.8,48.6 \
  --append
```

说明：

- `lyrics.txt` 用空行分隔每一页 PPT 歌词
- `--timeline` 单位是秒，对应每一页歌词开始显示的时间
- 不提供 `--timeline` 时，脚本会按歌曲总时长均分，后续可继续手工微调
- 导入脚本只面向你已经拥有使用权限的本地音频和歌词素材

## 从 YouTube 导入（已授权素材）

本系统已整合「YouTube 转 MP3」能力：用 yt-dlp 下载音频并写入 `songs/<slug>/`，生成 `song.json`。仅限你已拥有使用权限的素材，请遵守版权与平台条款。

环境要求：本机已安装 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 与 [ffmpeg](https://ffmpeg.org/)。

```bash
npm run import:youtube -- \
  --url "https://www.youtube.com/watch?v=xxxx" \
  --slug my-song \
  --title "歌曲标题" \
  [--lyrics /path/to/lyrics.txt] \
  [--timeline 0,24.8,48.6] \
  [--artist "歌手"] \
  [--append]
```

- 不提供 `--lyrics` 时会生成占位歌词页，可之后编辑 `songs/<slug>/song.json` 补充歌词与时间轴。
- `--timeline` 单位为秒，逗号分隔，与歌词页一一对应。
- `--append` 会将本首追加到 `playlist.json`。
- 流程：**YouTube → yt-dlp → audio.mp3**，再以 **ffmpeg** 產生 **audio.wav（16kHz 單聲道）** 供 Aeneas 對齊。播放優先使用 `audio.mp3`，對齊時若有 `audio.wav` 則優先使用。

## 批量导入（4 首等）

1. 编辑项目根目录下的 `songs-to-import.json`，按顺序填写每首的 `url`、`slug`、`title`（可选补 `lyrics`、`timeline`、`artist`）。
2. 只填有效 YouTube 链接的条目会被导入，含「请替换」的占位行会自动跳过。
3. 执行：

```bash
npm run import:batch
```

完成后可在投影端/遥控端使用。若希望歌单只显示这批导入的 4 首，可把 `playlist.json` 改为仅包含这 4 个 `slug` 的数组。

## MP3 转歌词与时间轴同步

对已有音频、但歌词为占位或空的歌曲，可用 Whisper 从 MP3 识别出文字并自动生成带时间戳的歌词页，与播放时间轴同步，投影端会按时间自动切页。

**依赖：** Python 3.8+，并安装 [openai-whisper](https://github.com/openai/whisper) 与 ffmpeg：

```bash
pip install openai-whisper
```

**用法：**

```bash
npm run mp3-to-lyrics -- --slug youtube-demo
```

可选参数：

- `--model tiny|base|small|medium|large`：识别模型，默认 `base`（越大越准越慢）
- `--language zh|en`：指定语言，不传则自动检测
- `--ai-polish`：使用 OpenAI 修正同音错字；需在 `.env.local` 中配置 `OPENAI_API_KEY`
- `--lyrics-from-ai`：**推荐**。先用 AI 获取该歌曲的准确歌词（敬拜诗歌通行版本），再用 Whisper 得到时间轴，最后由 AI 将准确歌词与各时间段对齐，避免识别错字

脚本会：

1. **若使用 `--lyrics-from-ai`**：先通过 AI 获取该歌曲的准确歌词，再用 Whisper 识别 `songs/<slug>/audio.mp3` 得到时间轴，最后由 AI 将准确歌词与各时间段对齐并分页。
2. 否则：用 Whisper 识别音频，按识别段落分页（每页约 4 行，可用 `--lines 4` 调整）；可选 `--ai-polish` 修正同音错字。
3. 更新该歌曲的 `song.json`（保留 title、artist、duration，替换 slides）

完成后在 `/present`、`/remote` 中即可看到按时间轴自动切页的效果。

## 强制对齐（推荐）：歌词 + 音频 → 时间轴

**问题**：用 Whisper 识别歌词错误率高，且时间轴与音频容易对不齐。

**完整流程**：`YouTube → yt-dlp → audio.mp3 → ffmpeg → audio.wav (16kHz mono) → Aeneas alignment → song.json`

**新流程**：以**准确歌词**为输入，用 **Aeneas** 做强制对齐，得到与音频精确对应的 `startTime`，不修改播放逻辑，仅改进 slides 的生成方式。

1. 在歌曲目录下准备 **lyrics.txt**（纯文本，一行一句/一短语，空行表示新段落）。
2. 安装 Aeneas：`pip install aeneas`（需 Python 3 与 ffmpeg）。
3. 执行：

```bash
npm run mp3-to-alignment -- --slug youtube-demo
```

可选：`--lyrics <path>` 指定歌词文件路径；`--language zh`（默认）或 `en`；`--python <path>` 指定带 aeneas 的 Python（若本机 Python 3.14 下对齐失败，可用 `python3.11 -m venv .venv-aeneas` 后 `.venv-aeneas/bin/pip install "numpy<2" aeneas`，再传 `--python .venv-aeneas/bin/python`）。

脚本会：调用 `aeneas.tools.execute_task` 做强制对齐，将输出的 `alignment.json` 转成 `song.json` 的 `slides`（`text` + `startTime`），**保留** song.json 中已有字段（title、artist、duration、sourceUrl 等），仅替换 slides。现有 song.json 格式完全兼容，投影端无需改动。

## 占位媒体说明

示例歌曲目录中已经预留了 `audio.mp3` 和 `background.jpg`。

- 如果这两个文件为空，服务端会自动返回静音音频和生成的背景图。
- 替换成教会自己的真实音频和背景图后，就可以用于正式聚会。
