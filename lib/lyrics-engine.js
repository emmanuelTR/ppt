/**
 * Lyrics Engine: Audio is the single source of truth.
 * Core rule: currentLyric = last(lyric.time <= audio.currentTime)
 *
 * Given audio currentTime and slides (with startTime/endTime), returns the current lyric index.
 * Used every 100ms: read audio.currentTime → get current lyric → render.
 */

/** Default: advance to next slide this many seconds before its startTime (lead time). */
const DEFAULT_LEAD_SECONDS = 1;

/**
 * Get the slide index that should be displayed at a given audio time.
 * Logic: find the last slide whose startTime <= audioTime.
 * @param {Array<{ startTime?: number | null, endTime?: number | null }>} slides
 * @param {number} audioTime - Current playback time (seconds)
 * @param {{ offsetSeconds?: number, leadSeconds?: number }} options
 *   - offsetSeconds: manual sync adjustment (e.g. +0.5 to show lyrics 0.5s later)
 *   - leadSeconds: advance to next slide this many seconds before its startTime
 * @returns {number} Index of the slide to display (0-based)
 */
export function getSlideIndexForTime(slides, audioTime, options = {}) {
  const offsetSeconds = Number(options.offsetSeconds) || 0;
  const leadSeconds = Number(options.leadSeconds) ?? DEFAULT_LEAD_SECONDS;
  const effectiveTime = audioTime + offsetSeconds;

  let activeIndex = 0;

  for (let index = 0; index < slides.length; index += 1) {
    const startTime = slides[index]?.startTime;
    const endTime = slides[index]?.endTime;

    if (!Number.isFinite(startTime) || effectiveTime < startTime) {
      break;
    }

    activeIndex = index;
    const nextStart = slides[index + 1]?.startTime;
    const pastEnd = Number.isFinite(endTime) && effectiveTime >= endTime;
    const flipAt = Number.isFinite(nextStart) ? Math.max(0, nextStart - leadSeconds) : Infinity;
    const nextStarted = effectiveTime >= flipAt;
    if (pastEnd && nextStarted) {
      activeIndex = index + 1;
    }
  }

  return Math.min(activeIndex, Math.max(slides.length - 1, 0));
}

/**
 * Get the start time (seconds) for a slide. Used when seeking to a slide (e.g. next/prev).
 * @param {Array<{ startTime?: number | null }>} slides
 * @param {number} slideIndex
 * @returns {number}
 */
export function getSlideStartTime(slides, slideIndex) {
  const startTime = slides[slideIndex]?.startTime;
  return Number.isFinite(startTime) ? startTime : 0;
}
