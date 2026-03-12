import { NextResponse } from "next/server";
import { spawnSync } from "child_process";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json();
    const url = typeof body?.url === "string" ? body.url.trim() : "";

    if (!url) {
      return NextResponse.json(
        { error: "请输入有效的 YouTube 链接。" },
        { status: 400 }
      );
    }

    const result = spawnSync("yt-dlp", ["-J", url], {
      encoding: "utf8"
    });

    if (result.status !== 0) {
      const message = (result.stderr || result.stdout || "").trim() || "yt-dlp 调用失败";
      return NextResponse.json(
        { error: "解析 YouTube 链接失败，请确认服务器已安装 yt-dlp。", detail: message.slice(-400) },
        { status: 500 }
      );
    }

    let data;
    try {
      data = JSON.parse(result.stdout);
    } catch (e) {
      return NextResponse.json(
        { error: "无法解析 yt-dlp 输出。", detail: e instanceof Error ? e.message : String(e) },
        { status: 500 }
      );
    }

    const formats = Array.isArray(data.formats) ? data.formats : [];
    const mapped = formats
      .map((f) => {
        const id = f.format_id;
        if (!id) return null;
        if (f.ext === "mhtml") return null;
        const isAudioOnly = f.vcodec === "none";
        const isVideoOnly = f.acodec === "none";
        const type = isAudioOnly ? "audio" : isVideoOnly ? "video" : "audio+video";
        const bytes = Number(f.filesize || f.filesize_approx || 0);
        const sizeMb =
          Number.isFinite(bytes) && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : "";
        const resolution = f.resolution || (f.height ? `${f.height}p` : "");
        const abr = f.abr ? `${f.abr} kbps` : "";

        let qualityLabel = "";
        const h = Number(f.height || 0);
        if (h >= 2160) qualityLabel = "4K";
        else if (h >= 1440) qualityLabel = "2K";
        else if (h >= 1080) qualityLabel = "1080p";
        else if (h >= 720) qualityLabel = "720p";
        else if (h >= 480) qualityLabel = "480p";
        else if (h >= 360) qualityLabel = "360p";

        return {
          id,
          ext: f.ext,
          type,
          resolution,
          qualityLabel,
          abr,
          size: sizeMb
        };
      })
      .filter(Boolean);

    return NextResponse.json({
      title: data.title || "",
      duration: data.duration || null,
      thumbnail: data.thumbnail || "",
      formats: mapped
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "服务器解析 YouTube 链接时出现错误。",
        detail: error instanceof Error ? error.message : "未知错误"
      },
      { status: 500 }
    );
  }
}

