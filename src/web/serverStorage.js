const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const has = (object, key) => Object.hasOwn(object, key);
const perEntry = new Set(["saved", "completed", "progress", "watched", "sourceFailoverCache"]);

function apply(data, change) {
  Object.assign(data, change.set);
  for (const [key, entries] of Object.entries(change.merge || {})) {
    const previous = has(data, key) ? data[key] : null;
    const next = Object.assign(Object.create(null), isRecord(previous) ? previous : {});
    for (const [entry, value] of Object.entries(entries)) {
      if (value === null) delete next[entry];
      else next[entry] = value;
    }
    data[key] = next;
  }
  for (const key of change.remove || []) delete data[key];
}

function keysOf(change) {
  return [...new Set([...Object.keys(change.set || {}), ...Object.keys(change.merge || {}), ...(change.remove || [])])];
}

export function createServerStorage({ initial, fixed = {}, post, onChange, batchMs = 200, retryMs = 2000 }) {
  let confirmed = Object.assign(Object.create(null), structuredClone(initial));
  let data = Object.assign(Object.create(null), confirmed);
  let pending = [];
  const unconfirmed = new Map();
  let nextMutation = 0;
  let inFlight;
  let timer;
  let failures = 0;

  const schedule = (ms = batchMs) => {
    if (!timer && !inFlight) {
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, ms);
    }
  };
  function queue(change) {
    apply(data, change);
    pending.push(change);
    schedule();
  }
  function rebuild() {
    data = Object.assign(Object.create(null), confirmed);
    for (const batch of unconfirmed.values()) apply(data, batch.change);
    for (const change of pending) apply(data, change);
  }
  function applyRemote(change) {
    apply(confirmed, change);
    rebuild();
    return keysOf(change);
  }
  function combine(changes) {
    const byKey = new Map();
    for (const change of changes) {
      for (const [key, value] of Object.entries(change.set || {})) byKey.set(key, ["set", value]);
      for (const [key, entries] of Object.entries(change.merge || {})) {
        const previous = byKey.get(key);
        if (previous && previous[0] !== "merge") {
          const isolated = Object.assign(Object.create(null), { [key]: previous[1] });
          apply(isolated, { merge: { [key]: entries } });
          byKey.set(key, ["set", isolated[key]]);
        } else byKey.set(key, ["merge", { ...previous?.[1], ...entries }]);
      }
      for (const key of change.remove || []) byKey.set(key, ["remove"]);
    }
    const result = {};
    for (const [key, [action, value]] of byKey) {
      if (action === "remove") (result.remove ||= []).push(key);
      else (result[action] ||= Object.create(null))[key] = value;
    }
    return result;
  }
  async function sendPending() {
    const changes = pending;
    pending = [];
    const mutationId = ++nextMutation;
    const change = combine(changes);
    const batch = { change, posted: false };
    unconfirmed.set(mutationId, batch);
    try {
      const result = await post(change, mutationId);
      if (unconfirmed.has(mutationId)) {
        batch.posted = true;
        // A batch sent on a connection that replace() has since swapped out
        // will never see its acknowledgement (it went to the old event
        // stream), so the server's success answer is all there is.
        if (!result?.awaitingAck || batch.replaced) {
          unconfirmed.delete(mutationId);
          apply(confirmed, change);
          rebuild();
        }
      }
      failures = 0;
      return true;
    } catch (error) {
      if (!unconfirmed.delete(mutationId)) {
        failures = 0;
        return true;
      }
      // A change the server refuses (400/403) would fail forever and, merged
      // with later changes, block every save after it, so it is dropped.
      if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) {
        rebuild();
        onChange?.(keysOf(change));
        console.warn("Streambert refused a settings change:", error.message);
        return false;
      }
      pending.unshift(...changes);
      rebuild();
      failures++;
      if (failures === 5) console.warn("Could not sync changes to Streambert:", error.message);
      return false;
    }
  }

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (inFlight) return await inFlight && flush();
    if (!pending.length) return true;
    const request = sendPending();
    inFlight = request;
    const success = await request;
    inFlight = undefined;
    if (pending.length && failures < 5) schedule(failures ? retryMs : batchMs);
    return success;
  }

  return {
    get(key) {
      const value = has(fixed, key) ? fixed[key] : (has(data, key) ? data[key] : null);
      return structuredClone(value);
    },
    set(key, value) {
      if (has(fixed, key) || value === undefined) return;
      const before = data[key] ?? (perEntry.has(key) ? {} : null);
      if (same(before, value)) return;
      const next = structuredClone(value);
      if (isRecord(before) && isRecord(next)) {
        const entries = Object.create(null);
        for (const entry of new Set([...Object.keys(before), ...Object.keys(next)])) {
          if (!has(next, entry)) entries[entry] = null;
          else if (!same(before[entry], next[entry])) entries[entry] = next[entry];
        }
        if (Object.keys(entries).length) queue({ merge: { [key]: entries } });
      } else queue({ set: { [key]: next } });
    },
    mergeEntries(entries) {
      const merge = Object.fromEntries(Object.entries(entries).filter(([key]) => !has(fixed, key)));
      if (Object.keys(merge).length) queue({ merge: structuredClone(merge) });
    },
    remove(key) {
      if (!has(fixed, key)) queue({ remove: [key] });
    },
    clearAll() {
      queue({ remove: Object.keys(data).filter((key) => !has(fixed, key)) });
    },
    applyRemote,
    acknowledge({ mutationId, change }) {
      unconfirmed.delete(mutationId);
      return applyRemote(change);
    },
    replace(snapshot) {
      const previous = Object.keys(data);
      confirmed = Object.assign(Object.create(null), structuredClone(snapshot));
      for (const [id, batch] of unconfirmed) {
        // A posted batch is in the snapshot. One still in flight may not be,
        // so it stays until its POST answers (see sendPending).
        if (batch.posted) unconfirmed.delete(id);
        else batch.replaced = true;
      }
      rebuild();
      return [...new Set([...previous, ...Object.keys(data)])];
    },
    flush,
  };
}
