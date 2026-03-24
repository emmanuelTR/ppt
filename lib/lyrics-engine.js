const DEFAULT_OFFSET_SECONDS = 0;

function normalizeSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    return null;
  }
  return Number(number.toFixed(3));
}

export function parseLrcTimestamp(tag) {
  const match = /^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(String(tag || "").trim());
  if (!match) return null;

  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fractionRaw = match[3] || "0";
  const fraction = Number(`0.${fractionRaw.padEnd(3, "0")}`);
  return normalizeSeconds(minutes * 60 + seconds + fraction);
}

export function formatLrcTimestamp(value) {
  const safe = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe - minutes * 60;
  const wholeSeconds = Math.floor(seconds);
  const hundredths = Math.round((seconds - wholeSeconds) * 100);
  const carry = hundredths === 100 ? 1 : 0;
  const finalSeconds = wholeSeconds + carry;
  const finalMinutes = minutes + Math.floor(finalSeconds / 60);
  const normalizedSeconds = finalSeconds % 60;
  const normalizedHundredths = carry ? 0 : hundredths;

  return `[${String(finalMinutes).padStart(2, "0")}:${String(normalizedSeconds).padStart(2, "0")}.${String(
    normalizedHundredths
  ).padStart(2, "0")}]`;
}

export function parseLrc(lrcText) {
  const entries = [];
  const lines = String(lrcText || "").split(/\r?\n/);
  const timeTagRegex = /\[(\d{1,2}:\d{2}(?:\.\d{1,3})?)\]/g;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const timestamps = [];
    let match;
    while ((match = timeTagRegex.exec(line)) != null) {
      const time = parseLrcTimestamp(match[1]);
      if (time != null) timestamps.push(time);
    }

    const text = line.replace(timeTagRegex, "").trim();
    if (!text || timestamps.length === 0) continue;

    for (const time of timestamps) {
      entries.push({ time, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);

  return entries.map((entry, index) => ({
    id: index,
    text: entry.text,
    startTime: entry.time
  }));
}

export function serializeLrc(entries) {
  return `${entries
    .map((entry) => `${formatLrcTimestamp(entry.startTime)} ${String(entry.text || "").trim()}`)
    .join("\n")}\n`;
}

export function getLyricIndexForTime(entries, audioTime, options = {}) {
  const offsetSeconds = Number(options.offsetSeconds ?? DEFAULT_OFFSET_SECONDS) || 0;
  const effectiveTime = (Number(audioTime) || 0) + offsetSeconds;

  if (!Array.isArray(entries) || entries.length === 0) {
    return 0;
  }

  let low = 0;
  let high = entries.length - 1;
  let activeIndex = 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const startTime = Number(entries[mid]?.startTime);

    if (!Number.isFinite(startTime)) {
      high = mid - 1;
      continue;
    }

    if (startTime <= effectiveTime) {
      activeIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return activeIndex;
}

export function getLyricForTime(entries, audioTime, options = {}) {
  const index = getLyricIndexForTime(entries, audioTime, options);
  return entries[index] ?? null;
}

export function getLyricTime(entries, lyricIndex) {
  const time = entries[lyricIndex]?.startTime;
  return Number.isFinite(time) ? time : 0;
}

export function getAdjacentLyricTime(entries, audioTime, direction) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const currentIndex = getLyricIndexForTime(entries, audioTime);
  const nextIndex = Math.min(
    Math.max(currentIndex + (direction === "previous" ? -1 : 1), 0),
    entries.length - 1
  );
  return getLyricTime(entries, nextIndex);
}

export function getSlideIndexForTime(slides, audioTime, options = {}) {
  return getLyricIndexForTime(slides, audioTime, options);
}

export function getSlideStartTime(slides, slideIndex) {
  return getLyricTime(slides, slideIndex);
}
