import { spawnSync } from "child_process";

const YT_DLP_CANDIDATES = [
  ["yt-dlp", []],
  ["/opt/homebrew/bin/yt-dlp", []],
  ["/usr/local/bin/yt-dlp", []],
  ["python3", ["-m", "yt_dlp"]],
  ["python", ["-m", "yt_dlp"]]
];

export function findYtDlpCommand() {
  for (const [command, prefixArgs] of YT_DLP_CANDIDATES) {
    const probe = spawnSync(command, [...prefixArgs, "--version"], {
      encoding: "utf8",
      timeout: 10000
    });

    if (probe.status === 0) {
      return { command, prefixArgs };
    }
  }

  return null;
}

export function runYtDlp(args, options = {}) {
  const resolved = findYtDlpCommand();
  if (!resolved) {
    const error = new Error("未找到 yt-dlp 可执行文件。请安装 yt-dlp，或确认 /opt/homebrew/bin 已在 PATH 中。");
    error.code = "YT_DLP_NOT_FOUND";
    throw error;
  }

  const result = spawnSync(resolved.command, [...resolved.prefixArgs, ...args], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 20,
    ...options
  });

  return {
    ...result,
    resolvedCommand: [resolved.command, ...resolved.prefixArgs].join(" ")
  };
}

export function classifyYtDlpError(message) {
  const text = String(message || "");

  if (/Failed to resolve|Temporary failure in name resolution|nodename nor servname provided/i.test(text)) {
    return {
      code: "DNS_ERROR",
      userMessage: "服务器当前无法解析 YouTube 域名，请检查本机网络或 DNS 设置。"
    };
  }

  if (/Unable to connect|timed out|Connection refused|Network is unreachable/i.test(text)) {
    return {
      code: "NETWORK_ERROR",
      userMessage: "服务器当前无法连接 YouTube，请检查外网连接是否正常。"
    };
  }

  if (/Sign in to confirm|cookies/i.test(text)) {
    return {
      code: "YOUTUBE_AUTH_REQUIRED",
      userMessage: "YouTube 当前要求额外验证，请稍后重试，或为 yt-dlp 配置 cookies。"
    };
  }

  return {
    code: "YT_DLP_ERROR",
    userMessage: "解析 YouTube 链接失败，请稍后重试。"
  };
}
