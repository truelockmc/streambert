import { useCallback, useMemo, useState } from "react";
import { continueKey, withRemovedPlaceholders } from "./continueWatching";

// Continue Watching removal for one page. A removed card stays in its place
// as a "Removed · Undo" card while the page is open: Undo is then where the
// user already is, including with a TV remote (arrows and OK only), and the
// highlight stays on the same card instead of jumping to the top.
export function useContinueRemoval(items, onRemove, onRestore) {
  const [removedHere, setRemovedHere] = useState([]);
  const remove = useCallback((item) => {
    onRemove(item);
    const key = continueKey(item);
    setRemovedHere((list) => [...list.filter((other) => continueKey(other) !== key), item]);
  }, [onRemove]);
  const rows = useMemo(() => withRemovedPlaceholders(items, removedHere), [items, removedHere]);
  return { rows, remove: onRemove ? remove : undefined, restore: onRestore };
}
