// "auto" keeps the player's adaptive start; a number is a target height in
// pixels (480, 720, 1080) for the first fragment.
export function preferredQualityHeight(value) {
  if (value == null || value === "" || value === "auto") return 0;
  const height = Number(value);
  return Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
}

// The best level at or below the preferred height. When every level is above
// it (for example 1080p only, but the preference is 720p), use the lowest
// available so a slow connection is not pushed to the top level.
export function pickPreferredLevel(levels, preferredHeight) {
  if (!preferredHeight || !Array.isArray(levels) || levels.length === 0) return -1;
  let best = -1;
  let bestHeight = -1;
  let lowest = -1;
  let lowestHeight = Infinity;
  for (let index = 0; index < levels.length; index += 1) {
    const height = Number(levels[index]?.height);
    if (!Number.isFinite(height) || height <= 0) continue;
    if (height < lowestHeight) {
      lowest = index;
      lowestHeight = height;
    }
    if (height <= preferredHeight && height > bestHeight) {
      best = index;
      bestHeight = height;
    }
  }
  return best !== -1 ? best : lowest;
}
