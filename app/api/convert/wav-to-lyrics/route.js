import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { tmpdir } from "os";
import path from "path";
import { spawn } from "child_process";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "请上传一个 WAV 或 MP3 文件。" }, { status: 400 });
    }

    const originalName = file.name || "input.wav";
    const buffer = Buffer.from(await file.arrayBuffer());
    const base = originalName.replace(/\.[^.]+$/, "") || "audio";
    const tmpIn = path.join(tmpdir(), `${base}-${Date.now()}`);
    const tmpOutBase = path.join(tmpdir(), `${base}-${Date.now()}-out`);

    await fs.writeFile(tmpIn, buffer);

    // 使用 whisper 进行语音识别，输出为纯文本 (.txt)
    const args = [
      tmpIn,
      "--language",
      "zh",
      "--model",
      "small",
      "--output_format",
      "txt",
      "--output_dir",
      tmpdir(),
      "--output_filename",
      path.basename(tmpOutBase)
    ];

    const proc = spawn("whisper", args, { stdio: "ignore" });

    await new Promise((resolve, reject) => {
      proc.on("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`whisper 识别失败（exit ${code}）`));
      });
      proc.on("error", reject);
    });

    const txtPath = `${tmpOutBase}.txt`;
    const text = await fs.readFile(txtPath, "utf8");

    await fs.unlink(tmpIn).catch(() => {});
    await fs.unlink(txtPath).catch(() => {});

    return NextResponse.json({
      lyrics: text
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "识别歌词时出现错误。",
        detail: error instanceof Error ? error.message : "未知错误（请确认服务器已安装 whisper 命令行与 ffmpeg）"
      },
      { status: 500 }
    );
  }
}

