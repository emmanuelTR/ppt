import { NextResponse } from "next/server";
import { spawn } from "child_process";
import { classifyYtDlpError, findYtDlpCommand } from "@/lib/yt-dlp";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get("url")?.trim() || "";
  const formatId = searchParams.get("format")?.trim() || "";
  const ext = searchParams.get("ext")?.trim() || "bin";

  if (!url || !formatId) {
    return NextResponse.json({ error: "缺少 url 或 format 参数。" }, { status: 400 });
  }

  const resolved = findYtDlpCommand();
  if (!resolved) {
    return NextResponse.json(
      {
        error: "未找到 yt-dlp 可执行文件。请安装 yt-dlp，或确认 /opt/homebrew/bin 已在 PATH 中。",
        diagnosticCode: "YT_DLP_NOT_FOUND"
      },
      { status: 500 }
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

    const proc = spawn(resolved.command, [...resolved.prefixArgs, "-f", formatId, "-o", "-", url]);
    let stderr = "";

    const stream = new ReadableStream({
      start(controller) {
        proc.stdout.on("data", (chunk) => controller.enqueue(chunk));
        proc.stdout.on("end", () => controller.close());
        proc.stdout.on("error", (error) => controller.error(error));
        proc.stderr.on("data", (chunk) => {
          stderr += chunk.toString();
        });
        proc.on("close", (code) => {
          if (code && code !== 0) {
            const classified = classifyYtDlpError(stderr);
            controller.error(new Error(`${classified.userMessage} ${stderr}`.trim()));
          }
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
