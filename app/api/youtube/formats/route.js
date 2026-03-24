import { NextResponse } from "next/server";
import { classifyYtDlpError, runYtDlp } from "@/lib/yt-dlp";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json();
    const url = typeof body?.url === "string" ? body.url.trim() : "";

    if (!url) {
      return NextResponse.json({ error: "请输入有效的 YouTube 链接。" }, { status: 400 });
    }

    const result = runYtDlp(["-J", url], { timeout: 1000 * 60 * 2 });

    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || "").trim() || "yt-dlp 调用失败";
      const classified = classifyYtDlpError(detail);
      return NextResponse.json(
        {
          error: classified.userMessage,
          detail: detail.slice(-500),
          diagnosticCode: classified.code,
          command: result.resolvedCommand
        },
        { status: 500 }
      );
    }

    let data;
    try {
      data = JSON.parse(result.stdout);
    } catch (error) {
      return NextResponse.json(
        {
          error: "无法解析 yt-dlp 输出。",
          detail: error instanceof Error ? error.message : String(error),
          command: result.resolvedCommand
        },
        { status: 500 }
      );
    }

    const formats = Array.isArray(data.formats) ? data.formats : [];
    const mapped = formats
      .map((format) => {
        const id = format.format_id;
        if (!id || format.ext === "mhtml") return null;

        const isAudioOnly = format.vcodec === "none";
        const isVideoOnly = format.acodec === "none";
        const type = isAudioOnly ? "audio" : isVideoOnly ? "video" : "audio+video";
        const bytes = Number(format.filesize || format.filesize_approx || 0);
        const sizeMb = Number.isFinite(bytes) && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : "";
        const resolution = format.resolution || (format.height ? `${format.height}p` : "");
        const abr = format.abr ? `${format.abr} kbps` : "";

        let qualityLabel = "";
        const height = Number(format.height || 0);
        if (height >= 2160) qualityLabel = "4K";
        else if (height >= 1440) qualityLabel = "2K";
        else if (height >= 1080) qualityLabel = "1080p";
        else if (height >= 720) qualityLabel = "720p";
        else if (height >= 480) qualityLabel = "480p";
        else if (height >= 360) qualityLabel = "360p";

        return {
          id,
          ext: format.ext,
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
      formats: mapped,
      resolvedCommand: result.resolvedCommand
    });
  } catch (error) {
    if (error?.code === "YT_DLP_NOT_FOUND") {
      return NextResponse.json(
        {
          error: error.message,
          diagnosticCode: error.code
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        error: "服务器解析 YouTube 链接时出现错误。",
        detail: error instanceof Error ? error.message : "未知错误"
      },
      { status: 500 }
    );
  }
}
