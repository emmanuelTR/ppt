#!/usr/bin/env node
/**
 * 更新伺服器上的 yt-dlp 版本
 *
 * 用途：
 *   - 手動執行：npm run update:yt-dlp
 *   - 後續可在伺服器上透過 cron 等排程工具定期呼叫
 *
 * 策略：
 *   1) 優先嘗試使用 python -m pip install -U yt-dlp
 *   2) 若找不到 python，退回嘗試 pip / pip3
 *
 * 注意：
 *   - 需在伺服器上具備對 Python / pip 的執行權限
 *   - 建議只在教會自有伺服器上使用
 */

import { spawnSync } from "child_process";

function run(cmd, args) {
  const result = spawnSync(cmd, args, {
    encoding: "utf8"
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim()
  };
}

function logStep(message) {
  // eslint-disable-next-line no-console
  console.log(`[update-yt-dlp] ${message}`);
}

function detectCurrentVersion() {
  const probes = [
    ["yt-dlp", ["--version"]],
    ["python", ["-m", "yt_dlp", "--version"]],
    ["python3", ["-m", "yt_dlp", "--version"]]
  ];

  for (const [cmd, args] of probes) {
    const res = run(cmd, args);
    if (res.ok && res.stdout) {
      return res.stdout.split(/\s+/)[0];
    }
  }

  return null;
}

async function main() {
  const before = detectCurrentVersion();
  if (before) {
    logStep(`當前 yt-dlp 版本：${before}`);
  } else {
    logStep("無法檢測到當前 yt-dlp 版本（可能尚未安裝，將嘗試安裝）。");
  }

  const candidates = [
    ["python", ["-m", "pip", "install", "-U", "yt-dlp"]],
    ["python3", ["-m", "pip", "install", "-U", "yt-dlp"]],
    ["pip", ["install", "-U", "yt-dlp"]],
    ["pip3", ["install", "-U", "yt-dlp"]]
  ];

  let success = false;
  let lastError = "";

  for (const [cmd, args] of candidates) {
    logStep(`嘗試執行：${cmd} ${args.join(" ")}`);
    const res = run(cmd, args);
    if (res.ok) {
      logStep("更新命令執行成功。");
      success = true;
      break;
    }
    lastError = res.stderr || res.stdout || `exit ${res.status}`;
    logStep(`指令失敗：${lastError.slice(0, 200)}`);
  }

  if (!success) {
    throw new Error(
      `無法自動更新 yt-dlp，請在伺服器上手動執行 "python -m pip install -U yt-dlp"。最後錯誤：${lastError.slice(
        0,
        400
      )}`
    );
  }

  const after = detectCurrentVersion();
  if (after) {
    logStep(`更新後 yt-dlp 版本：${after}`);
  } else {
    logStep("更新完成，但仍無法偵測 yt-dlp 版本，請手動確認環境。");
  }
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("[update-yt-dlp] 更新失敗：", error?.message || error);
  process.exitCode = 1;
});

