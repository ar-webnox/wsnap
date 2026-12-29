"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Lock, Unlock, Star, Pencil, Trash2, EyeOff } from "lucide-react";
import { LIMITS, type Device } from "@/lib/types";
import { BUILTIN, GROUPS, RATIOS, isBuiltin, lockedSize, ratioLabel, sanitizeLibrary, sizesIn, validSize, type Library, type Size, type SizeGroup } from "@/lib/sizes";
import { sizeKey } from "@/lib/jobs";
import { extraKey } from "@/lib/jobs";
import { inputCls } from "./ui";

const KEY = "wsnap:sizes";
export function useSizeLibrary() {
  const [lib, set] = useState<Library>(() => sanitizeLibrary(null));
  useEffect(() => { try { set(sanitizeLibrary(JSON.parse(localStorage.getItem(KEY) ?? "null"))); } catch {} }, []);
  const save = useCallback((next: Library) => { set(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {} }, []);
  return { lib, save };
}
const small = "h-8 rounded-lg border border-line px-2 text-xs font-medium hover:bg-soft disabled:opacity-40";
const icon = "grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg";

export function Dimensions({ width, height, full, onChange }: { width: number; height: number; full: boolean; onChange: (d: { width?: number; height?: number }) => void }) {
  const [lock, setLock] = useState<{ a: number; b: number } | null>(null);
  const [custom, setCustom] = useState<{ a: string; b: string } | null>(null);
  const [error, setError] = useState("");
  const own = useRef("");
  const hydrated = useRef(false);
  useEffect(() => { try { setLock(JSON.parse(sessionStorage.getItem("wsnap:lock") ?? "null")); } catch {} hydrated.current = true; }, []);
  useEffect(() => { if (hydrated.current) try { sessionStorage.setItem("wsnap:lock", JSON.stringify(lock)); } catch {} }, [lock]);
  // A preset, profile or history entry changed the size from outside: the lock follows the new shape.
  useEffect(() => {
    if (own.current === `${width}x${height}`) return;
    setError("");
    setLock((l) => (l && validSize(width, height) && Math.abs(width / l.a * l.b - height) > 1 ? { a: width, b: height } : l));
  }, [width, height]);
  const apply = (d: { width: number; height: number }) => { own.current = `${d.width}x${d.height}`; onChange(d); };
  const choose = (a: number, b: number) => {
    const d = lockedSize(a, b, "w", width || LIMITS.minW);
    if (!d) return setError(`${a}:${b} can't fit between ${LIMITS.minW}×${LIMITS.minH} and ${LIMITS.maxW}×${LIMITS.maxH}.`);
    setError(""); setLock({ a, b }); apply(d);
  };
  const type = (side: "w" | "h", v: number) => {
    const next = side === "w" ? { width: v, height: lock ? Math.round(v * lock.b / lock.a) : height } : { width: lock ? Math.round(v * lock.a / lock.b) : width, height: v };
    apply(next);
  };
  const settle = (side: "w" | "h") => {
    const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n) || lo));
    const d = (lock && lockedSize(lock.a, lock.b, side, side === "w" ? width : height))
      || { width: clamp(width, LIMITS.minW, LIMITS.maxW), height: clamp(height, LIMITS.minH, LIMITS.maxH) };
    if (d.width !== width || d.height !== height) { setError(`Adjusted to ${d.width} × ${d.height} to stay within limits.`); apply(d); }
  };
  const label = lock ? (RATIOS.find(([a, b]) => a * lock.b === b * lock.a)?.join(":") ?? ratioLabel(width, height)) : ratioLabel(width || 1, height || 1);
  const preset = lock && RATIOS.find(([a, b]) => a * lock.b === b * lock.a);
  const field = (side: "w" | "h", text: string, value: number) => (
    <label className="min-w-0 flex-1 text-[13px] font-medium">{text}
      <input className={`${inputCls} num mt-1`} type="number" inputMode="numeric" min={side === "w" ? LIMITS.minW : LIMITS.minH} max={side === "w" ? LIMITS.maxW : LIMITS.maxH}
        value={value || ""} aria-label={text} onChange={(e) => type(side, Number(e.target.value))} onBlur={() => settle(side)} onKeyDown={(e) => e.key === "Enter" && settle(side)} />
    </label>
  );
  return (
    <div>
      <div className="flex items-end gap-1.5">
        {field("w", "Width", width)}
        <button type="button" className={`${small} mb-1 grid w-8 shrink-0 place-items-center px-0 ${lock ? "border-accent text-accent" : ""}`} aria-pressed={!!lock} aria-label="Lock aspect ratio"
          title={lock ? "Unlock: edit width and height separately" : "Lock the current aspect ratio"} onClick={() => { setError(""); if (lock) setLock(null); else if (validSize(width, height)) setLock({ a: width, b: height }); }}>
          {lock ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
        </button>
        {field("h", "Height", height)}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <select className={`${inputCls} num flex-1`} aria-label="Aspect ratio" value={custom ? "custom" : preset ? preset.join(":") : "current"}
          onChange={(e) => { const v = e.target.value; setError(""); if (v === "custom") return setCustom({ a: "5", b: "4" }); setCustom(null); if (v === "current") return; const [a, b] = v.split(":").map(Number); choose(a, b); }}>
          {!preset && <option value="current">{label}{lock ? " (locked)" : ""}</option>}
          {RATIOS.map(([a, b]) => <option key={`${a}:${b}`} value={`${a}:${b}`}>{a}:{b}</option>)}
          <option value="custom">Custom…</option>
        </select>
        <span aria-hidden className="grid h-10 w-12 shrink-0 place-items-center"><span className="border border-accent bg-accent/10" style={{ aspectRatio: `${width || 1} / ${height || 1}`, ...((width || 1) >= (height || 1) * 1.2 ? { width: "100%" } : { height: "100%" }) }} /></span>
      </div>
      {custom && (
        <div className="mt-2 flex items-center gap-1.5">
          <input className={inputCls} type="number" min="1" aria-label="Ratio width" value={custom.a} onChange={(e) => setCustom({ ...custom, a: e.target.value })} /><span>:</span>
          <input className={inputCls} type="number" min="1" aria-label="Ratio height" value={custom.b} onChange={(e) => setCustom({ ...custom, b: e.target.value })} />
          <button type="button" className={`${small} h-10 shrink-0`} onClick={() => { const a = Number(custom.a), b = Number(custom.b); if (!(a > 0 && b > 0)) return setError("Enter two numbers above zero."); choose(a, b); setCustom(null); }}>Apply</button>
        </div>
      )}
      <p className="num mt-1.5 text-[11px] text-muted" data-testid="dimension-preview">{width} × {height} · {label} {lock ? "locked" : "free"}{full ? " · viewport only, full height is captured" : ""}</p>
      {error && <p role="status" className="mt-1 text-xs text-amber-600 dark:text-amber-400">{error}</p>}
    </div>
  );
}

export function SizePresets({ lib, save, device, width, height, onPick }: { lib: Library; save: (l: Library) => void; device: Device; width: number; height: number; onPick: (s: Size) => void }) {
  const group: SizeGroup = device === "custom" ? "desktop" : device;
  const [manage, setManage] = useState(false);
  const [edit, setEdit] = useState<{ id: string | null; name: string; w: string; h: string } | null>(null);
  const [error, setError] = useState("");
  const list = device === "custom" ? lib.custom : sizesIn(lib, group);
  const toggle = (key: "favorites" | "hidden", id: string) => save({ ...lib, [key]: lib[key].includes(id) ? lib[key].filter((x) => x !== id) : [...lib[key], id] });
  const commit = () => {
    const e = edit!, w = Number(e.w), h = Number(e.h), name = e.name.trim().slice(0, 40);
    if (!name) return setError("Give this size a name.");
    if (!validSize(w, h)) return setError(`Use whole numbers from ${LIMITS.minW}×${LIMITS.minH} to ${LIMITS.maxW}×${LIMITS.maxH}.`);
    const old = lib.custom.find((c) => c.id === e.id);
    const next: Size = { id: old?.id ?? `size:${Date.now().toString(36)}`, name, w, h, group: old?.group ?? group };
    save({ ...lib, custom: old ? lib.custom.map((c) => (c.id === old.id ? next : c)) : [...lib.custom, next] });
    setEdit(null); setError("");
    if (!old) onPick(next);
  };
  return (
    <div className="mt-2">
      {!manage && <div className="grid grid-cols-2 gap-1.5">
        {list.map((p) => { const on = p.w === width && p.h === height; return (
          <button key={p.id} type="button" aria-pressed={on} onClick={() => onPick(p)} className={`min-h-11 rounded-lg border px-2.5 py-1.5 text-left ${on ? "border-accent bg-accent/10" : "border-line hover:bg-soft"}`}>
            <span className="block truncate text-[13px] font-medium">{lib.favorites.includes(p.id) && <span aria-label="Favorite" className="text-accent">★ </span>}{p.name}</span>
            <span className="num block text-[11px] text-muted">{p.w} × {p.h}</span>
          </button>); })}
      </div>}
      {manage && <ul aria-label="Manage sizes" className="divide-y divide-line rounded-lg border border-line">
        {(device === "custom" ? lib.custom : [...BUILTIN, ...lib.custom].filter((s) => s.group === group)).map((p) => (
          <li key={p.id} className="flex items-center gap-1 py-0.5 pl-2.5 pr-1">
            <span className={`min-w-0 flex-1 truncate text-xs ${lib.hidden.includes(p.id) ? "text-muted line-through" : ""}`}>{p.name} <span className="num text-muted">{p.w}×{p.h}</span></span>
            <button type="button" className={icon} aria-pressed={lib.favorites.includes(p.id)} aria-label={`Favorite ${p.name}`} onClick={() => toggle("favorites", p.id)}><Star className={`size-3.5 ${lib.favorites.includes(p.id) ? "fill-current text-accent" : ""}`} /></button>
            {isBuiltin(p.id)
              ? <button type="button" className={icon} aria-pressed={lib.hidden.includes(p.id)} aria-label={`Hide ${p.name}`} onClick={() => toggle("hidden", p.id)}><EyeOff className="size-3.5" /></button>
              : <><button type="button" className={icon} aria-label={`Edit ${p.name}`} onClick={() => { setEdit({ id: p.id, name: p.name, w: String(p.w), h: String(p.h) }); setError(""); }}><Pencil className="size-3.5" /></button>
                <button type="button" className={icon} aria-label={`Delete ${p.name}`} onClick={() => save({ ...lib, custom: lib.custom.filter((c) => c.id !== p.id), favorites: lib.favorites.filter((x) => x !== p.id) })}><Trash2 className="size-3.5" /></button></>}
          </li>))}
      </ul>}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <button type="button" className={small} onClick={() => { setEdit({ id: null, name: "", w: String(width), h: String(height) }); setError(""); }}>Save this size</button>
        <button type="button" className={small} aria-pressed={manage} onClick={() => setManage(!manage)}>{manage ? "Done" : "Manage sizes"}</button>
        {manage && lib.hidden.length > 0 && <button type="button" className={small} onClick={() => save({ ...lib, hidden: [] })}>Restore built-in presets</button>}
      </div>
      {edit && <div className="mt-2 space-y-1.5 rounded-lg border border-line p-2">
        <input className={inputCls} placeholder="Size name" aria-label="Size name" maxLength={40} value={edit.name} autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && commit()} />
        <div className="flex gap-1.5">
          <input className={`${inputCls} num`} type="number" aria-label="Preset width" value={edit.w} onChange={(e) => setEdit({ ...edit, w: e.target.value })} />
          <input className={`${inputCls} num`} type="number" aria-label="Preset height" value={edit.h} onChange={(e) => setEdit({ ...edit, h: e.target.value })} />
        </div>
        <div className="flex gap-1.5"><button type="button" className={`${small} border-accent text-accent`} onClick={commit}>Save size</button><button type="button" className={small} onClick={() => setEdit(null)}>Cancel</button></div>
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      </div>}
    </div>
  );
}

export function ExtraSizes({ lib, extra, primaryKey, count, onToggle, onClear }: { lib: Library; extra: string[]; primaryKey: string; count: number; onToggle: (key: string) => void; onClear: () => void }) {
  return (
    <details className="rounded-lg border border-line" data-testid="extra-sizes">
      <summary className="flex h-10 cursor-pointer list-none items-center justify-between px-3 text-[13px] font-medium">Additional sizes<span className="font-normal text-muted">{count ? `+${count} per URL` : "none"}</span></summary>
      <div className="space-y-2 border-t border-line p-2.5">
        {GROUPS.map((g) => (
          <fieldset key={g}><legend className="mb-1 text-xs font-medium capitalize text-muted">{g}</legend>
            <div className="grid grid-cols-2 gap-1.5">
              {sizesIn(lib, g).map((z) => {
                const key = extraKey(g, z.w, z.h), same = sizeKey({ device: g, width: z.w, height: z.h }) === primaryKey, on = extra.includes(key) && !same;
                return <button key={z.id} type="button" aria-pressed={on} disabled={same} title={same ? "Same as your main capture size" : undefined} onClick={() => onToggle(key)}
                  className={`min-h-10 rounded-lg border px-2 py-1 text-left disabled:opacity-40 ${on ? "border-accent bg-accent/10" : "border-line hover:bg-soft"}`}>
                  <span className="block truncate text-xs font-medium">{z.name}</span><span className="num block text-[11px] text-muted">{z.w}×{z.h}</span>
                </button>;
              })}
            </div>
          </fieldset>
        ))}
        <p className="text-xs text-muted">Each selected size adds one capture per URL.{extra.length > 0 && <button type="button" className={`${small} ml-2`} onClick={onClear}>Clear</button>}</p>
      </div>
    </details>
  );
}
