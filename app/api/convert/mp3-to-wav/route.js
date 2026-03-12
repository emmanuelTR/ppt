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
      return NextResponse.json({ error: "请上传一个 MP3 文件。" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    // 使用僅包含 ASCII 的臨時檔名，避免 ffmpeg/底層庫在處理非 ASCII 路徑時出錯
    const base = "audio";
    const stamp = Date.now();
    const tmpIn = path.join(tmpdir(), `${base}-${stamp}.mp3`);
    const tmpOut = path.join(tmpdir(), `${base}-${stamp}.wav`);

    await fs.writeFile(tmpIn, buffer);

    const args = [
      "-y",
      "-i",
      tmpIn,
      "-vn",
      "-acodec",
      "pcm_s16le",
      "-ar",
      "16000",
      "-ac",
      "1",
      "-f",
      "wav",
      tmpOut
    ];
    const proc = spawn("ffmpeg", args, { stdio: "ignore" });

    await new Promise((resolve, reject) => {
      proc.on("exit", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg 转换失败（exit ${code}）`));
      });
      proc.on("error", reject);
    });

    const wavBuffer = await fs.readFile(tmpOut);

    await fs.unlink(tmpIn).catch(() => {});
    await fs.unlink(tmpOut).catch(() => {});

    return new Response(wavBuffer, {
      headers: {
        "Content-Type": "audio/wav",
        "Content-Disposition": `attachment; filename="${base}-16k.wav"`
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "MP3 转 WAV 过程中出现错误。",
        detail: error instanceof Error ? error.message : "未知错误"
      },
      { status: 500 }
    );
  }
}

