import { storage } from "./storage";
import { FINISHED_PERCENT } from "./continueWatching";

export function recordProgress({ currentTime, duration, reachedCredits }, {
  progressKey, saveProgress, markWatched, watchedThreshold, alreadyMarked,
}) {
  if (!Number.isFinite(duration) || duration <= 0 ||
    !Number.isFinite(currentTime) || currentTime <= 0) return;
  const percent = Math.min(100, Math.floor(currentTime / duration * 100));
  saveProgress?.(progressKey, percent);
  storage.set("dlTime_" + progressKey, Math.floor(currentTime));
  // Continue Watching hides anything at FINISHED_PERCENT or more, so mark it
  // watched there too; otherwise it would be neither resumable nor watched.
  const finished = reachedCredits || percent >= FINISHED_PERCENT ||
    duration - currentTime <= watchedThreshold;
  if (!alreadyMarked.current && finished) {
    alreadyMarked.current = true;
    markWatched?.(progressKey);
  }
}
