import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { getSources } from "../../utils/api";
import { isWebBuild } from "../../utils/capabilities";
import { storage, STORAGE_KEYS } from "../../utils/storage";
import { apiRequest } from "../../web/bridge";
import {
  applyTestResult, exportSources, importSources, importSummary, moveSource, parseSourceImport,
  planSourceEdits, rowHasLoadingEdits, storeTestResult, testAllSummary,
} from "../../utils/sourceList";
import { newDefaultSources, resetStatusOnEdit, sourceKinds, validateSource } from "../../shared/sources";
import { useSettingsAutosave } from "../../utils/useSettingsAutosave";
import SourceEditor from "./SourceEditor";

function draftEntry(source, rowKey) {
  return {
    ...source, rowKey,
    paramRows: Object.entries(source.params).map(([key, content]) => ({ key, content })),
  };
}

function serialize(entry) {
  const keys = entry.paramRows.map(({ key }) => key.trim());
  const params = Object.fromEntries(entry.paramRows.map(({ content }, index) => [keys[index], content]));
  return {
    ...entry,
    params: new Set(keys).size === keys.length ? params : null,
    hideCss: entry.hideCss.map((value) => value.trim()).filter(Boolean),
  };
}

const snapshot = (rows) => rows.map(({ rowKey, paramRows, ...source }) => ({ rowKey, source }));

async function writeSources(update) {
  let previous = getSources();
  for (let attempt = 0; attempt < 5; attempt++) {
    const next = update(previous);
    if (next === undefined) return previous;
    if (isWebBuild()) {
      const result = await apiRequest("/api/sources/save", { previous, sources: next });
      if (result.applied) return result.sources;
      previous = result.sources;
    } else {
      if (JSON.stringify(next) === JSON.stringify(previous)) return previous;
      if (next === null) storage.remove(STORAGE_KEYS.PLAYER_SOURCES);
      else storage.set(STORAGE_KEYS.PLAYER_SOURCES, next);
      if (await storage.flush() === false) throw new Error("Source storage did not sync");
      return getSources();
    }
  }
  throw new Error("Sources changed during save");
}

function SourceStatus({ entry }) {
  const { t } = useTranslation();
  const kinds = sourceKinds(entry);
  if (!kinds.length || kinds.every((kind) => entry.web[kind] === "untested")) {
    return <span className="source-status">{t("player.sourceStatus.untested")}</span>;
  }
  return <span className="source-status">
    {kinds.map((kind) => {
      const reason = entry.web.reasons?.[kind];
      const refusal = reason?.match(/^stream refused replay \((.+)\)$/);
      const detail = refusal
        ? t("settings.sources.reason.refused", {
          status: refusal[1] === "network error" ? t("settings.sources.reason.networkError") : refusal[1],
        })
        : reason && t("settings.sources.reason." + reason, { defaultValue: reason });
      return <span key={kind}>{t("settings.sources.kind." + kind)} · {detail || t("player.sourceStatus." + entry.web[kind])}</span>;
    })}
  </span>;
}

export default function SourcesSection({ Toggle, Select, ConfirmDialog, revision, readOnly }) {
  const { t } = useTranslation();
  const label = (key, values) => t("settings.sources." + key, values);
  const rowNumber = useRef(0);
  const makeRow = (source) => draftEntry(source, ++rowNumber.current);
  const [draft, setDraft] = useState(() => getSources().map(makeRow));
  const [editVersion, setEditVersion] = useState(0);
  const [editing, setEditing] = useState(null);
  const [errors, setErrors] = useState([]);
  const [testedError, setTestedError] = useState(null);
  const [message, setMessage] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [running, setRunning] = useState(null);
  const [batch, setBatch] = useState(null);
  const [summary, setSummary] = useState(null);
  const [committing, setCommitting] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const importInput = useRef(null);
  const activeTest = useRef(null);
  const mounted = useRef(false);
  const baseline = useRef(null);
  if (baseline.current === null) baseline.current = snapshot(draft);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeTest.current?.abort();
      activeTest.current = null;
    };
  }, []);
  // Tests keep running while other Settings tabs are open; leaving Settings stops them.
  useEffect(() => {
    if (readOnly) activeTest.current?.abort();
  }, [readOnly]);
  useEffect(() => {
    if (!revision) return;
    activeTest.current?.abort();
    activeTest.current = null;
    const next = getSources().map(makeRow);
    setDraft(next);
    baseline.current = snapshot(next);
    setEditing(null);
    setErrors([]);
    setRunning(null);
    setBatch(null);
    setSummary(null);
    setTestedError(null);
    setMessage(null);
  }, [revision]);

  // Results stored by another device update rows without unsaved loading edits.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    function syncResults(event) {
      if (!event.detail?.keys?.includes(STORAGE_KEYS.PLAYER_SOURCES)) return;
      const stored = getSources();
      const results = new Map(draftRef.current.flatMap((row) => rowHasLoadingEdits(serialize(row), stored)
        ? []
        : [[row.rowKey, stored.find(({ id }) => id === row.id).web]]));
      const refresh = (rows) => rows.map((row) => results.has(row.rowKey) && !rowHasLoadingEdits(serialize(row), stored)
        ? { ...row, web: results.get(row.rowKey) }
        : row);
      setDraft(refresh);
    }
    window.addEventListener("streambert:storage-changed", syncResults);
    return () => window.removeEventListener("streambert:storage-changed", syncResults);
  }, []);

  const locked = readOnly || running !== null || batch !== null;
  const testLocked = locked || committing;
  const additions = newDefaultSources(getSources()).filter(({ id }) => !draft.some((entry) => entry.id === id));

  function editDraft(next) {
    setDraft(next);
    setEditVersion((version) => version + 1);
  }

  function add(source) {
    const row = makeRow(source);
    editDraft([...draft, row]);
    setEditing(row.rowKey);
    setMessage(null);
  }

  function update(entry, changes) {
    const next = { ...entry, ...changes };
    const before = serialize(entry);
    const after = serialize(next);
    next.web = resetStatusOnEdit(before, after).web;
    editDraft((rows) => rows.map((row) => row.rowKey === entry.rowKey ? { ...next, id: row.id } : row));
    setErrors(errors.filter(({ rowKey, field }) => rowKey !== entry.rowKey || !(field in changes || field === "params")));
    setMessage(null);
  }

  function showErrors(row, issues) {
    setErrors(issues.map((error) => ({ ...error, rowKey: row.rowKey })));
    setEditing(row.rowKey);
  }

  async function runTest(entry, controller) {
    const canUpdate = () => mounted.current && activeTest.current === controller;
    const validation = validateSource({ ...serialize(entry), id: entry.id || "draft-source" });
    if (!validation.ok) {
      showErrors(entry, validation.errors);
      return { error: true };
    }
    const requestId = window.electron.cancelSourceTest ? crypto.randomUUID() : undefined;
    const { signal } = controller;
    const cancel = () => window.electron.cancelSourceTest(requestId);
    if (requestId) signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await window.electron.testSource(
        validation.source, requestId ? undefined : signal, storage.get(STORAGE_KEYS.SUBTITLE_LANG), requestId,
      );
      if (!canUpdate() || signal.aborted) return null;
      if (result.error) {
        if (result.errors?.length) showErrors(entry, result.errors);
        else setTestedError(entry.rowKey);
        return result;
      }
      const tested = applyTestResult(validation.source, result, Date.now());
      const refresh = (rows) => rows.map((row) => row.rowKey === entry.rowKey ? { ...row, web: tested.web } : row);
      setDraft(refresh);
      try {
        await writeSources((stored) => storeTestResult(stored, { ...tested, id: entry.id }) ?? undefined);
      } catch {
        if (canUpdate()) setMessage("saveError");
      }
      return result;
    } catch {
      if (!canUpdate() || signal.aborted) return null;
      setTestedError(entry.rowKey);
      return { error: true };
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  async function testRows(rows, all = false) {
    if (testLocked || activeTest.current || !rows.length) return;
    const controller = new AbortController();
    activeTest.current = controller;
    setTestedError(null);
    setMessage(null);
    setSummary(null);
    const results = [];
    try {
      for (const [index, row] of rows.entries()) {
        if (controller.signal.aborted) break;
        setRunning(row.rowKey);
        if (all) setBatch({ current: index + 1, total: rows.length, name: row.label });
        const result = await runTest(row, controller);
        if (result) results.push({ id: row.id, result });
      }
    } finally {
      if (mounted.current && activeTest.current === controller) {
        activeTest.current = null;
        setRunning(null);
        setBatch(null);
        if (all) setSummary(testAllSummary(results));
      }
    }
  }

  async function persist(update, onSaved) {
    setCommitting(true);
    setMessage(null);
    try {
      const stored = await writeSources(update);
      if (onSaved(stored) !== false) setMessage("saved");
    } catch {
      setMessage("saveError");
      return false;
    } finally {
      setCommitting(false);
    }
  }

  function replaceDraft(stored) {
    const rows = stored.map(makeRow);
    baseline.current = snapshot(rows);
    setDraft(rows);
    setEditing(null);
    setErrors([]);
    setTestedError(null);
  }

  // Downloads the saved list (without test results) to move or share it.
  function exportFile() {
    const blob = new Blob([JSON.stringify(exportSources(getSources()), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "streambert-sources.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function chooseImport(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const parsed = file.size > 1024 * 1024 ? { ok: false, error: "notSources" } : parseSourceImport(await file.text());
    if (!parsed.ok) {
      setPendingImport({ error: parsed.error });
      return;
    }
    const current = draft.map(serialize);
    setPendingImport({
      file: file.name, count: parsed.sources.length, sources: parsed.sources, invalid: parsed.invalid,
      summary: importSummary(current, parsed.sources),
    });
  }

  function applyImport(mode) {
    const { sources } = pendingImport;
    setPendingImport(null);
    void persist((stored) => importSources(stored, sources, mode), replaceDraft);
  }

  const autosave = useSettingsAutosave({ editVersion }, () => {
    const edited = draft.map(serialize);
    let plan;
    return persist((stored) => {
      plan = planSourceEdits(baseline.current, edited, stored);
      setErrors(plan.errors);
      return plan.list;
    }, () => {
      baseline.current = plan.rows;
      const ids = new Map(plan.rows.map(({ rowKey, source }) => [rowKey, source.id]));
      setDraft((rows) => rows.map((row) => !row.id && ids.has(row.rowKey)
        ? { ...row, id: ids.get(row.rowKey) } : row));
      return plan.errors.length === 0;
    });
  }, !readOnly);

  return (
    <section {...autosave} className="settings-section source-settings" aria-labelledby="source-settings-title">
      {readOnly && <p>{t("profiles.managed")}</p>}
      <div className="source-heading">
        <h2 className="settings-section-title" id="source-settings-title">{t("settings.tabs.sources")}</h2>
        <div className="source-actions source-test-actions">
          {!readOnly && <button type="button" className="btn btn-secondary" disabled={batch === null && testLocked}
            onClick={() => batch ? activeTest.current?.abort() : void testRows(draft, true)}>
            {label(batch ? "stop" : "testAll")}
          </button>}
          <button type="button" className="btn btn-secondary" disabled={locked} onClick={() => {
            add({
              id: "", label: label("newName"), enabled: true, idType: "tmdb", progress: "page",
              params: {}, hideCss: [], web: { movie: "untested", tv: "untested", anime: "untested", testedAt: null, reasons: {} },
            });
          }}>{label("add")}</button>
        </div>
      </div>
      {(batch || summary) && <p className="source-status" role="status">
        {batch ? label("testingAll", batch) : label("testAllDone", summary)}
      </p>}
      {additions.map((source) => <div className="source-heading source-addition" key={source.id}>
        <span>{label("newBuiltIn", { source: source.label })}</span>
        <button type="button" className="btn btn-secondary" disabled={locked} onClick={() => add(source)}>{label("addBuiltIn")}</button>
      </div>)}

      {draft.map((entry, index) => <div className="source-row" key={entry.rowKey}>
        <div className="source-row-controls">
          <Toggle value={entry.enabled} disabled={locked} title={label("enable", { source: entry.label })}
            onChange={(enabled) => update(entry, { enabled })} />
          <div className="source-move">
            {[-1, 1].map((step) => <button type="button" className="btn btn-ghost" key={step}
              aria-label={label(step < 0 ? "moveUp" : "moveDown")}
              disabled={locked || index + step < 0 || index + step >= draft.length}
              onClick={() => editDraft(moveSource(draft, index, step))}>{step < 0 ? "↑" : "↓"}</button>)}
          </div>
          <div className="source-description">
            <strong>{entry.label || label("newName")}</strong>
            <SourceStatus entry={entry} />
          </div>
          <div className="source-actions">
            <button type="button" className="btn btn-secondary" disabled={testLocked} onClick={() => void testRows([entry])}>
              {label(running === entry.rowKey ? "testing" : "test")}
            </button>
            <button type="button" className="btn btn-ghost" aria-expanded={editing === entry.rowKey}
              disabled={batch !== null}
              onClick={() => setEditing(editing === entry.rowKey ? null : entry.rowKey)}>
              {label(editing === entry.rowKey ? "close" : "edit")}
            </button>
            {!readOnly && <button type="button" className="btn btn-ghost source-delete" disabled={locked}
              aria-label={label("deleteSource", { source: entry.label || label("newName") })}
              onClick={() => setConfirm(entry.rowKey)}>{label("deleteRow")}</button>}
          </div>
        </div>
        {!batch && running === entry.rowKey && <p className="source-status" role="status">{label("testingStatus")}</p>}
        {testedError === entry.rowKey && <p className="source-error" role="alert">{label("testError")}</p>}
        {editing === entry.rowKey && <fieldset className="source-editor-fields" disabled={locked}>
          <SourceEditor Select={Select} Toggle={Toggle} value={entry} update={(changes) => update(entry, changes)}
            errors={errors.filter(({ rowKey }) => rowKey === entry.rowKey)}
            focusName={!entry.id} />
        </fieldset>}
      </div>)}

      {pendingImport && <div className="source-import" role="group" aria-label={label("importTitle", pendingImport)}>
        {pendingImport.error ? <p className="source-error" role="alert">{label("importError." + pendingImport.error)}</p> : <>
          <strong>{label("importTitle", pendingImport)}</strong>
          <span className="source-status">
            {label("importSummary", pendingImport.summary)}
            {pendingImport.invalid > 0 && <> · {label("importInvalid", { count: pendingImport.invalid })}</>}
          </span>
          <div className="source-actions">
            <button type="button" className="btn btn-primary" disabled={testLocked} onClick={() => applyImport("merge")}>{label("importMerge")}</button>
            <button type="button" className="btn btn-secondary" disabled={testLocked} onClick={() => applyImport("replace")}>{label("importReplace")}</button>
          </div>
        </>}
        <button type="button" className="btn btn-ghost" onClick={() => setPendingImport(null)}>{label(pendingImport.error ? "dismiss" : "cancel")}</button>
      </div>}

      <div className="source-heading source-footer">
        <div className="source-actions">
          <button type="button" className="btn btn-ghost" disabled={testLocked} onClick={() => setConfirm("defaults")}>{label("reset")}</button>
          <button type="button" className="btn btn-ghost" disabled={locked} onClick={exportFile}>{label("export")}</button>
          <button type="button" className="btn btn-ghost" disabled={locked} onClick={() => importInput.current?.click()}>{label("import")}</button>
          <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={chooseImport} />
        </div>
        <div className="source-actions">
          {message && <span role="status">{label(message)}</span>}
        </div>
      </div>
      {confirm !== null && createPortal(<ConfirmDialog irreversible={confirm === "defaults"} title={label(confirm === "defaults" ? "reset" : "delete")}
        description={label(confirm === "defaults" ? "confirmReset" : "confirmDelete")}
        confirmLabel={label(confirm === "defaults" ? "reset" : "delete")} onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          if (confirm === "defaults") void persist(() => null, replaceDraft);
          else {
            editDraft(draft.filter(({ rowKey }) => rowKey !== confirm));
            setEditing(null);
          }
        }} />, document.body)}
    </section>
  );
}
