"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACTIONS, comboOf, conflictOf, formatCombo, isReserved, resolve, type ActionId, type Overrides } from "../lib/shortcuts";

const KEY = "wsnap:shortcuts", EVENT = "wsnap:shortcuts-change";
let memory = "{}"; // fallback when storage is blocked
const snapshot = () => { try { return localStorage.getItem(KEY) ?? "{}"; } catch { return memory; } };
const subscribe = (f: () => void) => { addEventListener(EVENT, f); addEventListener("storage", f); return () => { removeEventListener(EVENT, f); removeEventListener("storage", f); }; };
function write(o: Overrides) {
  memory = JSON.stringify(o);
  try { localStorage.setItem(KEY, memory); } catch {}
  dispatchEvent(new Event(EVENT));
}

export function useBindings() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "{}");
  return useMemo(() => {
    let o: Overrides = {};
    try { o = JSON.parse(raw) || {}; } catch {}
    return { overrides: o, keys: resolve(o) };
  }, [raw]);
}
export const hint = (label: string, combo: string) => (combo ? `${label} (${formatCombo(combo)})` : label);

export function useShortcut(id: ActionId, fn: () => void) {
  const { keys } = useBindings();
  const ref = useRef(fn);
  ref.current = fn;
  const combo = keys[id];
  useEffect(() => {
    if (!combo) return;
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || comboOf(e) !== combo || document.querySelector('[aria-modal="true"]')) return;
      const t = e.target as HTMLElement;
      // Plain keys must never hijack typing.
      if (!/^(mod|alt)\+/.test(combo) && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable)) return;
      e.preventDefault();
      if (!e.repeat) ref.current();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [combo]);
}

const small = "h-8 whitespace-nowrap rounded-lg border border-line px-2.5 text-xs font-medium hover:bg-soft disabled:opacity-40";

export function ShortcutSettings() {
  const { overrides, keys } = useBindings();
  const [editing, setEditing] = useState<ActionId | null>(null);
  const [error, setError] = useState("");
  const assign = (id: ActionId, c: string) => {
    const other = conflictOf(keys, id, c);
    if (c && isReserved(c)) return setError(`${formatCombo(c)} is reserved by the browser or for navigation.`);
    if (other) return setError(`${formatCombo(c)} is already used by “${other.label}”. Change or turn off that one first.`);
    write({ ...overrides, [id]: c }); setEditing(null); setError("");
  };
  const assignRef = useRef(assign);
  assignRef.current = assign;
  useEffect(() => {
    if (!editing) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Tab") return setEditing(null);
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") { setEditing(null); return setError(""); }
      const c = comboOf(e);
      if (c) assignRef.current(editing, c);
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  }, [editing]);

  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">Keyboard shortcuts</h3>
        <button className={small} onClick={() => { write({}); setEditing(null); setError(""); }}>Restore defaults</button>
      </div>
      <p role="status" className={`mt-1 text-xs ${error ? "text-red-500" : "text-muted"}`}>{error || (editing ? "Press the new keys or Esc to cancel." : "Select a key to change it. Esc always closes dialogs.")}</p>
      {["Capture", "Settings", "Preview"].map((g) => (
        <div key={g} className="mt-3">
          <p className="mb-1 text-xs font-medium text-muted">{g}</p>
          <ul className="divide-y divide-line rounded-xl border border-line">
            {ACTIONS.filter((a) => a.group === g).map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-[13px]">
                <span className="min-w-0 flex-1">{a.label}</span>
                <button className={`${small} min-w-20 font-mono ${editing === a.id ? "border-accent bg-accent/10 text-accent" : keys[a.id] ? "" : "text-muted"}`}
                  aria-label={`Change shortcut for ${a.label}: ${formatCombo(keys[a.id])}`} onClick={() => { setEditing(a.id); setError(""); }}>
                  {editing === a.id ? "Press keys" : formatCombo(keys[a.id])}
                </button>
                <button className={`${small} w-20`} aria-label={`${keys[a.id] ? "Turn off" : "Reset"} shortcut for ${a.label}`}
                  onClick={() => { setEditing(null); assign(a.id, keys[a.id] ? "" : a.key); }}>{keys[a.id] ? "Turn off" : "Reset"}</button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
