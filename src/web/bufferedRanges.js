// Buffered ranges of a media element, as plain { start, end } objects clamped
// to the stream that is playing (the video timeline only shows part of it).
export function bufferedRanges(buffered, duration) {
  if (!buffered || !Number.isFinite(duration) || duration <= 0) return [];
  const ranges = [];
  for (let index = 0; index < buffered.length; index += 1) {
    const start = Math.max(0, buffered.start(index));
    const end = Math.min(duration, buffered.end(index));
    if (Number.isFinite(start) && Number.isFinite(end) && end - start > 0) {
      ranges.push({ start, end });
    }
  }
  return ranges;
}

// How many seconds from `time` are already downloaded without a gap (the
// contiguous buffer a viewer can play through, as on a player's buffer bar).
export function bufferedAhead(ranges, time) {
  if (!Number.isFinite(time)) return 0;
  for (const { start, end } of ranges) {
    if (start <= time && time < end) return end - time;
  }
  return 0;
}
