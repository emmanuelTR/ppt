import { NextResponse } from "next/server";
import { getSongLibrary } from "@/lib/song-library";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const library = await getSongLibrary();

    return NextResponse.json(library, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache",
        "Expires": "0"
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "无法加载歌曲库。",
        detail: error instanceof Error ? error.message : "未知错误"
      },
      {
        status: 500
      }
    );
  }
}
