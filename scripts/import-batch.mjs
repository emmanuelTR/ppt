#!/usr/bin/env node
/**
 * 批量从 YouTube 导入：读取 songs-to-import.json，逐条调用导入逻辑
 * 仅处理 url 为有效 YouTube 链接的条目（可跳过占位）。
 */
import { readFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(ROOT_DIR, "songs-to-import.json");
const YOUTUBE_URL_REGEX = /^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\/.+/i;

async function main() {
  const raw = await readFile(CONFIG_PATH, "utf8");
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || list.length === 0) {
    console.log("songs-to-import.json 为空或不是数组，请先配置待导入歌曲。");
    process.exitCode = 1;
    return;
  }

  let ok = 0;
  let skip = 0;
  let fail = 0;

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const url = String(item?.url ?? "").trim();
    const slug = String(item?.slug ?? "").trim();
    const title = String(item?.title ?? "").trim();

    if (!url || !YOUTUBE_URL_REGEX.test(url) || url.includes("请替换")) {
      console.log(`[${i + 1}/${list.length}] 跳过（无效或占位 URL）: ${slug || "(无 slug)"}`);
      skip += 1;
      continue;
    }
    if (!slug || !/^[a-z0-9-]+$/i.test(slug)) {
      console.log(`[${i + 1}/${list.length}] 跳过（slug 无效）: ${slug}`);
      skip += 1;
      continue;
    }
    if (!title) {
      console.log(`[${i + 1}/${list.length}] 跳过（无 title）: ${slug}`);
      skip += 1;
      continue;
    }

    console.log(`[${i + 1}/${list.length}] 导入: ${title} (${slug})`);
    const args = [
      path.join(__dirname, "import-from-youtube.mjs"),
      "--url", url,
      "--slug", slug,
      "--title", title,
      "--append"
    ];
    if (item.lyrics) args.push("--lyrics", String(item.lyrics));
    if (item.timeline) args.push("--timeline", String(item.timeline));
    if (item.artist) args.push("--artist", String(item.artist));

    const result = spawnSync("node", args, { stdio: "inherit", cwd: ROOT_DIR });
    if (result.status === 0) {
      ok += 1;
    } else {
      fail += 1;
    }
  }

  console.log("");
  console.log(`批量导入结束: 成功 ${ok}，跳过 ${skip}，失败 ${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
