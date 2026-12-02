import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

const editField = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="file"])';
const changedKeys = (current, previous) =>
  Object.keys(current).filter((key) => !Object.is(current[key], previous[key]));

export function createSettingsSaveQueue(initial) {
  const checkpoint = (values) => ({ saved: { ...values }, requested: values, uncertain: new Set() });
  let state = checkpoint(initial);
  let queued;
  let running = false;
  async function commit(values, save, retry = false) {
    if (!changedKeys(values, state.requested).length && !(retry && !running && state.uncertain.size)) return;
    state.requested = values;
    queued = { values, save };
    if (running) return;
    running = true;
    while (queued) {
      const next = queued;
      const batch = state;
      queued = null;
      const keys = new Set([...changedKeys(next.values, batch.saved), ...batch.uncertain]);
      if (!keys.size) continue;
      for (const key of keys) batch.uncertain.add(key);
      const confirm = (key) => {
        batch.saved[key] = next.values[key];
        batch.uncertain.delete(key);
      };
      try {
        if (await next.save(keys, confirm) !== false) {
          keys.forEach(confirm);
        }
      } catch {}
    }
    running = false;
  }
  return {
    commit,
    hasUnconfirmed: () => state.uncertain.size > 0,
    reset(values) {
      state = checkpoint(values);
      queued = null;
    },
  };
}

export function useSettingsAutosave(values, save, enabled = true) {
  const root = useRef(null);
  const current = useRef({ values, save, enabled });
  const queue = useRef(null);
  if (queue.current === null) queue.current = createSettingsSaveQueue(values);

  const commit = useCallback((retry = false) => {
    const snapshot = current.current;
    if (snapshot.enabled) void queue.current.commit(snapshot.values, snapshot.save, retry);
  }, []);

  useLayoutEffect(() => {
    const wasEnabled = current.current.enabled;
    current.current = { values, save, enabled };
    if (!enabled || !wasEnabled) {
      queue.current.reset(values);
      return;
    }
    const active = document.activeElement;
    if (!root.current?.contains(active) || !active.matches(editField)) void commit();
  });

  useEffect(() => {
    const flush = () => { void commit(); };
    window.addEventListener("pagehide", flush, true);
    return () => {
      window.removeEventListener("pagehide", flush, true);
      flush();
    };
  }, [commit]);

  return {
    ref: root,
    onBlur: (event) => {
      if (queue.current.hasUnconfirmed() || event.target.matches(editField)) commit(true);
    },
  };
}
