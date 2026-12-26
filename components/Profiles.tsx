"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShortcut } from "./Shortcuts";
import { Bookmark, Check, ChevronDown, Copy, Download, Pencil, Trash2, Upload } from "lucide-react";
import * as P from "@/lib/profiles";
import type { ExtraDevice } from "@/lib/jobs";
import type { CaptureOptions } from "@/lib/types";
import { btnGhost, inputCls } from "./ui";

/** Profile list backed by localStorage, kept in step across browser tabs. */
export function useProfiles() {
  const [state, setState] = useState<P.Loaded & { ready: boolean }>({ profiles: [], readOnly: false, note: null, ready: false });
  useEffect(() => {
    const load = () => {
      try { setState({ ...P.loadProfiles(localStorage), ready: true }); }
      catch { setState({ profiles: [], readOnly: true, note: "This browser is blocking local storage, so profiles can't be saved.", ready: true }); }
    };
    load();
    const onStorage = (e: StorageEvent) => (e.key === P.PROFILE_KEY || e.key === null) && load();
    addEventListener("storage", onStorage);
    return () => removeEventListener("storage", onStorage);
  }, []);
  const commit = useCallback((profiles: P.Profile[]) => {
    let ok = false;
    try { ok = P.saveProfiles(localStorage, profiles); } catch {}
    setState((s) => ({ ...s, profiles: ok ? profiles : s.profiles, note: ok ? null : "Couldn't save: this browser's storage is full or blocked." }));
    return ok;
  }, []);
  return { ...state, commit };
}

interface Props {
  store: ReturnType<typeof useProfiles>;
  current: CaptureOptions; extras: ExtraDevice[];
  activeId: string | null; modified: boolean;
  recent: { name: string; s: CaptureOptions }[];
  describe: (s: CaptureOptions) => string;
  onApply: (p: P.Profile) => void; onActive: (id: string | null) => void;
  onDefaults: () => void; onApplyRecent: (s: CaptureOptions) => void;
}
type Confirm = { kind: "overwrite" | "delete"; id: string } | null;

const iconBtn = "grid size-10 shrink-0 place-items-center rounded-md text-muted transition hover:bg-soft hover:text-fg disabled:opacity-40";

export function ProfileBar({ store, current, extras, activeId, modified, recent, describe, onApply, onActive, onDefaults, onApplyRecent }: Props) {
  const { profiles, readOnly, commit } = store;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const wantName = useRef(false);
  const active = profiles.find((p) => p.id === activeId) ?? null;
  const target = confirm ? profiles.find((p) => p.id === confirm.id) : null;

  const close = useCallback(() => { setOpen(false); setConfirm(null); setEditing(null); setMsg(null); }, []);
  useEffect(() => {
    if (!open) return;
    if (wantName.current) { wantName.current = false; nameRef.current?.focus(); }
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); trigger.current?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", esc); };
  }, [open, close]);

  const apply = (p: P.Profile) => { onApply(p); close(); };
  const saveRef = useRef<HTMLButtonElement>(null);
  useShortcut("saveProfile", () => saveRef.current?.click());
  const save = () => {
    const clean = P.cleanName(name);
    if (!clean) return;
    const existing = P.findByName(profiles, clean);
    if (existing) { setConfirm({ kind: "overwrite", id: existing.id }); setMsg(null); return; }
    const made = P.createProfile(profiles, clean, current, extras);
    if (!made) { setMsg(`You can keep up to ${P.MAX_PROFILES} profiles. Delete one first.`); return; }
    if (commit(made.list)) { onActive(made.profile.id); setName(""); setMsg(`Saved “${made.profile.name}”.`); }
  };
  const confirmed = () => {
    if (!confirm || !target) return setConfirm(null);
    if (confirm.kind === "delete") {
      if (commit(P.removeProfile(profiles, target.id))) { if (activeId === target.id) onActive(null); setMsg(`Deleted “${target.name}”.`); }
    } else if (commit(P.overwriteProfile(profiles, target.id, current, extras))) {
      onActive(target.id); setName(""); setMsg(`Updated “${target.name}”.`);
    }
    setConfirm(null);
  };
  const rename = () => {
    if (!editing) return;
    const next = P.renameProfile(profiles, editing.id, editing.value);
    if (!next) { setMsg(P.cleanName(editing.value) ? "Another profile already has that name." : "Enter a name."); return; }
    if (commit(next)) { setEditing(null); setMsg("Renamed."); }
  };
  const duplicate = (id: string) => {
    const d = P.duplicateProfile(profiles, id);
    if (!d) { setMsg(`You can keep up to ${P.MAX_PROFILES} profiles.`); return; }
    if (commit(d.list)) setMsg(`Created “${d.profile.name}”.`);
  };
  const exportFile = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([P.serialize(profiles)], { type: "application/json" }));
    a.download = "wsnap-profiles.json"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const importFile = async (f: File) => {
    if (f.size > 200_000) return setMsg("That file is too large to be a profile export.");
    const r = P.importProfiles(profiles, await f.text());
    if (!r) return setMsg("That file isn't a WSNAP profile export.");
    if (!r.added || commit(r.list)) setMsg(`Imported ${r.added} profile(s)${r.skipped ? `, skipped ${r.skipped}` : ""}.`);
  };

  return (
    <div ref={root} className="relative">
      <div className="flex gap-2">
        <button ref={trigger} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`Capture profile: ${active ? active.name : "none selected"}${active && modified ? " (modified)" : ""}`}
          onClick={() => (open ? close() : setOpen(true))}
          className={`flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 text-left text-[13px] transition hover:bg-soft ${active ? "border-accent bg-accent/10" : "border-line"}`}>
          <Bookmark className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate font-medium">{active ? active.name : "No profile selected"}</span>
          {active && modified && <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium">Modified</span>}
          <ChevronDown className={`size-4 shrink-0 text-muted transition ${open ? "rotate-180" : ""}`} />
        </button>
        <button type="button" className={`${btnGhost} h-11 shrink-0`} title="Save the current settings as a profile" disabled={readOnly}
          ref={saveRef} onClick={() => { wantName.current = true; setOpen(true); if (open) nameRef.current?.focus(); }}>Save</button>
      </div>

      {open && (
        <div role="dialog" aria-label="Capture profiles" className="rise absolute inset-x-0 top-full z-20 mt-2 max-h-[min(32rem,70vh)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel p-3 shadow-xl">
          {store.note && <p role="alert" className="mb-2 rounded-lg bg-amber-500/10 px-2.5 py-2 text-xs">{store.note}</p>}
          {active && modified && !confirm && (
            <div className="mb-3 rounded-lg bg-soft p-2.5">
              <p className="mb-2 text-xs">“{active.name}” has unsaved changes.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnGhost} disabled={readOnly} onClick={() => setConfirm({ kind: "overwrite", id: active.id })}>Update profile</button>
                <button type="button" className={btnGhost} onClick={() => apply(active)}>Revert changes</button>
              </div>
            </div>
          )}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <input ref={nameRef} className={`${inputCls} h-10 min-w-0`} placeholder="New profile name" aria-label="Profile name" maxLength={P.MAX_NAME} value={name} disabled={readOnly}
              onChange={(e) => { setName(e.target.value); setConfirm(null); }} />
            <button className={`${btnGhost} shrink-0`} disabled={readOnly || !P.cleanName(name)}>Save new</button>
          </form>

          {confirm && target && (
            <div role="alertdialog" aria-label="Confirm" className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5">
              <p className="mb-2 text-xs">{confirm.kind === "delete"
                ? `Delete the profile “${target.name}”? This can't be undone.`
                : `“${target.name}” already exists. Overwrite it with your current settings?`}</p>
              <div className="flex gap-2">
                <button type="button" autoFocus className={btnGhost} onClick={confirmed}>{confirm.kind === "delete" ? "Delete" : "Overwrite"}</button>
                <button type="button" className={btnGhost} onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            </div>
          )}
          <p role="status" className="min-h-4 py-1 text-xs text-muted">{msg}</p>

          <ul>
            <li>
              <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-soft" onClick={() => { onDefaults(); close(); }}>
                <span className="flex-1">Default settings</span>
              </button>
            </li>
            {profiles.map((p) => (
              <li key={p.id} className="border-t border-line py-1" data-profile={p.name}>
                {editing?.id === p.id ? (
                  <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                    <input autoFocus aria-label="Rename profile" maxLength={P.MAX_NAME} className={`${inputCls} h-10 min-w-0`} value={editing.value}
                      onChange={(e) => setEditing({ id: p.id, value: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setEditing(null); } }} />
                    <button className={iconBtn} aria-label="Save new name"><Check className="size-4" /></button>
                  </form>
                ) : (
                  <>
                    <button type="button" aria-current={p.id === activeId || undefined} onClick={() => apply(p)}
                      className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-soft">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{p.name}</span>
                        <span className="block truncate text-xs text-muted">{describe({ ...p.settings, url: "" })}{p.extras.length ? ` · +${p.extras.join(", ")}` : ""}</span>
                      </span>
                      {p.id === activeId && <Check className="size-4 shrink-0 text-accent" />}
                    </button>
                    <div className="flex justify-end">
                      <button type="button" className={iconBtn} disabled={readOnly} aria-label={`Rename ${p.name}`} title="Rename" onClick={() => { setEditing({ id: p.id, value: p.name }); setConfirm(null); }}><Pencil className="size-3.5" /></button>
                      <button type="button" className={iconBtn} disabled={readOnly} aria-label={`Duplicate ${p.name}`} title="Duplicate" onClick={() => duplicate(p.id)}><Copy className="size-3.5" /></button>
                      <button type="button" className={`${iconBtn} hover:!text-red-500`} disabled={readOnly} aria-label={`Delete ${p.name}`} title="Delete" onClick={() => { setConfirm({ kind: "delete", id: p.id }); setMsg(null); }}><Trash2 className="size-3.5" /></button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          {!profiles.length && <p className="px-2 pb-2 text-xs text-muted">No saved profiles yet. Set things up how you like, name it above and save.</p>}

          {recent.length > 0 && (
            <div className="border-t border-line pt-2">
              <p className="px-2 text-xs font-medium text-muted">Recently used (not saved)</p>
              {recent.map((r) => <button key={r.name} type="button" className="block min-h-10 w-full truncate rounded-md px-2 text-left text-[13px] hover:bg-soft" onClick={() => { onApplyRecent(r.s); close(); }}>{r.name}</button>)}
            </div>
          )}
          <div className="mt-2 flex gap-2 border-t border-line pt-3">
            <button type="button" className={`${btnGhost} flex-1`} disabled={!profiles.length} onClick={exportFile} title="Download your profiles as a backup file"><Download className="size-4" />Export</button>
            <button type="button" className={`${btnGhost} flex-1`} disabled={readOnly} onClick={() => fileRef.current?.click()} title="Add profiles from a backup file"><Upload className="size-4" />Import</button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import profiles file" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
          </div>
        </div>
      )}
    </div>
  );
}
