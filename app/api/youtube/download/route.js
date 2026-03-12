import { NextResponse } from "next/server";
import { spawn } from "child_process";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get("url")?.trim() || "";
  const formatId = searchParams.get("format")?.trim() || "";
  const ext = searchParams.get("ext")?.trim() || "bin";

  if (!url || !formatId) {
    return NextResponse.json(
      { error: "缺少 url 或 format 參數。" },
      { status: 400 }
    );
  }

  try {
    const contentType =
      ext === "mp3"
        ? "audio/mpeg"
        : ext === "m4a"
          ? "audio/mp4"
          : ext === "mp4"
            ? "video/mp4"
            : "application/octet-stream";

    // 原樣下載單一格式（音頻、視頻或視頻+音頻）
    const proc = spawn("yt-dlp", ["-f", formatId, "-o", "-", url]);

    const stream = new ReadableStream({
      start(controller) {
        proc.stdout.on("data", (chunk) => controller.enqueue(chunk));
        proc.stdout.on("end", () => controller.close());
        proc.stdout.on("error", (err) => controller.error(err));
        proc.stderr.on("data", () => {
          // 仅在需要时可将错误输出记录到服务器日志
        });
      },
      cancel() {
        proc.kill("SIGTERM");
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="youtube-download.${ext}"`
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "下载 YouTube 媒体时出现错误。",
        detail: error instanceof Error ? error.message : "未知错误"
      },
      { status: 500 }
    );
  }
}

