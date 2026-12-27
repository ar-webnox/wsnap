"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera, Globe, Layers, Loader2, SlidersHorizontal, FileImage, Ban, Check, Monitor, RotateCcw, Smartphone, Tablet, Upload, X } from "lucide-react";
import { LIMITS, ZOOM_PRESETS, type CaptureOptions, type Device } from "@/lib/types";
import { EXTRA_SIZES, MAX_URLS, planJobs, sizeKey, type ExtraDevice } from "@/lib/jobs";
import { PRESETS } from "@/lib/presets";
import { validateUrl } from "@/lib/validation";
import { makeThumb } from "@/lib/export";
import * as store from "@/lib/history";
import { Field, Group, Seg, Toggle, btnGhost, btnPrimary, inputCls } from "./ui";
import { Preview, type Result } from "./Preview";
import { useShortcut, useBindings, hint } from "./Shortcuts";
import { formatCombo } from "../lib/shortcuts";
import History from "./History";
import { ProfileBar, useProfiles } from "./Profiles";
import { fingerprint, sanitizeExtras, sanitizeSettings, type Profile } from "@/lib/profiles";

type Settings = CaptureOptions;
const DEFAULTS: Settings = {
  url: "", mode: "full", device: "desktop", width: 1440, height: 900, scale: 1, format: "png", quality: 90,
  waitMs: 1000, waitUntil: "load", userAgent: "", lazyLoad: true, hideCookieBanners: true, transparent: false, fixed: "keep", colorScheme: "auto", zoom: 100,
};
const EXAMPLES = ["wikipedia.org", "github.com", "news.ycombinator.com"];
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const lsGet = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || "") as T; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const SCHEME_LABEL = { auto: "Auto theme", light: "Light", dark: "Dark" } as const;
const describe = (s: Settings) => [`${s.width}×${s.height}`, s.mode === "full" ? "Full page" : "Viewport", s.format.toUpperCase(),
  ...(s.zoom !== 100 ? [`${s.zoom}% zoom`] : []), ...(s.scale > 1 ? [`${s.scale}×`] : []), ...(s.colorScheme !== "auto" ? [SCHEME_LABEL[s.colorScheme]] : [])].join(" · ");
type Saved = { name: string; s: Settings };
type Err = { code: string; message: string };

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((r, j) => {
  const t = setTimeout(r, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); j(new DOMException("Aborted", "AbortError")); }, { once: true });
});

// The server renders one page at a time; if it is still finishing a previous job, wait and retry.
type OnBytes = (got: number, total: number) => void;

/** Reads the streamed image, reporting the bytes that have really arrived. */
async function readImage(res: Response, onBytes: OnBytes): Promise<Blob> {
  const total = Number(res.headers.get("x-image-bytes")) || 0;
  if (!res.body) return res.blob();
  const reader = res.body.getReader(), parts: BlobPart[] = [];
  let got = 0;
  onBytes(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as BlobPart); got += value.length; onBytes(got, total);
  }
  return new Blob(parts, { type: res.headers.get("content-type") ?? "" });
}

async function captureOne(payload: Settings, signal: AbortSignal, onBytes: OnBytes, attempt = 0): Promise<Awaited<ReturnType<typeof captureOnce>>> {
  try { return await captureOnce(payload, signal, onBytes); }
  catch (e) {
    if ((e as Err)?.code === "BUSY" && attempt < 4) { await sleep(2500, signal); return captureOne(payload, signal, onBytes, attempt + 1); }
    throw e;
  }
}

async function captureOnce(payload: Settings, signal: AbortSignal, onBytes: OnBytes) {
  const res = await fetch("/api/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
  if (!res.ok) {
    let j: { error?: Err } | null = null;
    try { j = await res.json(); } catch {}
    if (j?.error) throw j.error;
    throw { code: "TIMEOUT", message: res.status === 504 || res.status === 502
      ? "The server stopped waiting for this page (free-tier time limit). Try viewport mode or 'DOM ready' wait mode."
      : `The server couldn't complete the capture (HTTP ${res.status}). Check the function logs for details.` } satisfies Err;
  }
  const blob = await readImage(res, onBytes);
  const width = Number(res.headers.get("X-Image-Width")), height = Number(res.headers.get("X-Image-Height"));
  if (!blob.size || !width || !height) throw { code: "UNKNOWN", message: "The server returned an empty image, so nothing was saved." } satisfies Err;
  let notes: string[] = [];
  try { notes = JSON.parse(decodeURIComponent(res.headers.get("X-Notes") || "[]")); } catch {}
  const dec = (k: string) => { try { return decodeURIComponent(res.headers.get(k) || ""); } catch { return ""; } };
  const info = { finalUrl: dec("X-Final-Url"), title: dec("X-Page-Title"), status: Number(res.headers.get("X-Http-Status")) || undefined, pageHeight: Number(res.headers.get("X-Page-Height")) || undefined };
  return { blob, width, height, notes, ms: Number(res.headers.get("X-Capture-Ms")) || null, info };
}

export default function Studio() {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [batch, setBatch] = useState(false);
  const [batchText, setBatchText] = useState("");
  const [extra, setExtra] = useState<ExtraDevice[]>([]);
  const [customZoom, setCustomZoom] = useState(false);
  const [jobStates, setJobStates] = useState<{ label: string; st: "wait" | "run" | "ok" | "fail" }[]>([]);
  const [failedJobs, setFailedJobs] = useState<Settings[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error" | "cancelled">("idle");
  const [error, setError] = useState<Err | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ i: number; n: number; label: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<store.Entry[]>([]);
  const [storageNote, setStorageNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const profileStore = useProfiles();
  const [recent, setRecent] = useState<Saved[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const runningRef = useRef(false);
  const startedAt = useRef(0);
  const previewRef = useRef<HTMLElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const runRef = useRef<() => void>(() => {});
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const reportError = useCallback((message: string) => { setError({ code: "UNKNOWN", message }); setStatus("error"); }, []);

  const refresh = useCallback(() => store.listEntries().then(setHistory).catch(() => setStorageNote("Browser storage is unavailable, so history can't be saved in this session.")), []);
  useEffect(() => {
    refresh();
    navigator.storage?.persist?.().catch(() => {});
    const last = lsGet<unknown>("wsnap:last", null);
    if (last) setS({ ...sanitizeSettings(last), url: "" });
    setExtra(sanitizeExtras(lsGet<unknown>("wsnap:last-extras", [])));
    setActiveId(lsGet<string | null>("wsnap:active-profile", null));
    setRecent(lsGet("wsnap:recent", []));
    setHydrated(true);
  }, [refresh]);
  useEffect(() => {
    const clear = () => store.clearEntries().then(() => { setStorageNote(null); refresh(); });
    addEventListener("wsnap:clear-history", clear);
    return () => removeEventListener("wsnap:clear-history", clear);
  }, [refresh]);
  useEffect(() => { if (hydrated) lsSet("wsnap:last", { ...s, url: "" }); }, [s, hydrated]);
  useEffect(() => { if (hydrated) lsSet("wsnap:last-extras", extra); }, [extra, hydrated]);
  useEffect(() => { if (hydrated) lsSet("wsnap:active-profile", activeId); }, [activeId, hydrated]);
  useEffect(() => {
    if (status !== "loading") return;
    const t0 = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 250);
    return () => clearInterval(id);
  }, [status]);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.src); }, [result]);

  const persist = useCallback(async (blob: Blob, meta: Omit<store.Entry, "id" | "at" | "thumb" | "bytes">) => {
    try {
      const entry: store.Entry = { ...meta, id: crypto.randomUUID(), at: Date.now(), bytes: blob.size, thumb: await makeThumb(blob).catch(() => "") };
      const r = await store.saveEntry(entry, blob);
      setStorageNote(r.ok ? (r.evicted ? `Older captures were removed to stay within browser storage limits (${r.evicted}).` : null) : r.reason ?? null);
      await refresh();
    } catch { setStorageNote("This capture couldn't be added to history, but it's still available to download."); }
  }, [refresh]);

  const showBlob = useCallback((blob: Blob, p: Partial<Result> & Pick<Result, "width" | "height" | "format" | "url" | "title">) => {
    setResult({ blob, src: URL.createObjectURL(blob), ms: null, notes: [], mode: "full", scale: 1, zoom: 100, scheme: "auto", quality: 90, onRegenerate: null, ...p });
    setStatus("done");
  }, []);

  const run: (single?: Settings, retryJobs?: Settings[]) => Promise<void> = useCallback(async (single?: Settings, retryJobs?: Settings[]) => {
    if (runningRef.current) return;
    const cfg = single ?? s;
    const plan = planJobs(cfg, single || !batch ? [cfg.url] : batchText.split(/\r?\n/), single ? [] : extra);
    if (!retryJobs) {
      if (!plan.jobs.length) { setError({ code: "INVALID_URL", message: plan.invalid[0]?.replace(/^.*?: /, "") || "Enter a website address to capture." }); setStatus("error"); return; }
      if (plan.tooMany) { setError({ code: "INVALID_URL", message: plan.tooMany }); setStatus("error"); return; }
    }
    const sys = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    const bad = retryJobs ? [] : plan.invalid;
    const jobs = (retryJobs ?? plan.jobs).map((j) => ({ ...j, systemScheme: sys as "dark" | "light" }));

    runningRef.current = true; startedAt.current = Date.now();
    const ac = new AbortController(); abortRef.current = ac;
    setStatus("loading"); setError(null); setFailures(bad); setElapsed(0);
    if (!single && !retryJobs) { const r = [{ name: describe(cfg), s: { ...cfg, url: "" } }, ...recent.filter((x) => x.name !== describe(cfg))].slice(0, 5); setRecent(r); lsSet("wsnap:recent", r); }
    if (innerWidth < 1024) previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    let ok = 0; const fails = [...bad]; const failedList: Settings[] = [];
    const lab = (j: Settings) => `${host(j.url)} · ${j.width}×${j.height}`;
    const mark = (i: number, st: "wait" | "run" | "ok" | "fail") => setJobStates((a) => a.map((x, k) => (k === i ? { ...x, st } : x)));
    setJobStates(jobs.map((j) => ({ label: lab(j), st: "wait" }))); setFailedJobs([]);
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      setProgress({ i: i + 1, n: jobs.length, label: lab(j) }); mark(i, "run");
      try {
        setTransfer({ step: 0, got: 0, total: 0 });
        const r = await captureOne(j, ac.signal, (got, total) => setTransfer({ step: 1, got, total }));
        ok++;
        showBlob(r.blob, { width: r.width, height: r.height, format: j.format, url: j.url, title: host(j.url), mode: j.mode, scale: j.scale, quality: j.quality, notes: r.notes, ms: r.ms, info: r.info, zoom: j.zoom, scheme: j.colorScheme, onRegenerate: () => run(j) });
        mark(i, "ok");
        setStatus("loading");
        setTransfer((t) => ({ ...t, step: 2 }));
        await persist(r.blob, { name: `${host(j.url)} · ${r.width}×${r.height}`, url: j.url, width: r.width, height: r.height, format: j.format, settings: j });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") break;
        const k = e as Partial<Err>; mark(i, "fail"); failedList.push(j);
        fails.push(`${host(j.url)} (${j.width}×${j.height}): ${k.message && k.code ? k.message : "Couldn't reach the WSNAP server."}`);
        if (jobs.length === 1) setError(k.message && k.code ? (k as Err) : { code: "NETWORK", message: "Couldn't reach the WSNAP server. Check your connection and try again." });
      }
    }
    runningRef.current = false; abortRef.current = null; setProgress(null); setFailures(fails); setFailedJobs(failedList);
    setStatus(ok > 0 ? "done" : ac.signal.aborted ? "cancelled" : "error");
    if (!ok && !ac.signal.aborted && jobs.length > 1) setError({ code: "UNKNOWN", message: "None of the captures succeeded. See the details below." });
  }, [s, batch, batchText, extra, recent, persist, showBlob]);
  // Re-run only what failed, with the exact settings each job had.
  runRef.current = () => run();

  const open = useCallback(async (e: store.Entry) => {
    const blob = await store.getBlob(e.id);
    if (!blob) { reportError("That capture is no longer stored in this browser."); return; }
    const cfg = e.settings;
    showBlob(blob, { width: e.width, height: e.height, format: e.format, url: e.url, title: e.name, mode: cfg?.mode ?? "full", scale: cfg?.scale ?? 1, zoom: cfg?.zoom ?? 100, scheme: cfg?.colorScheme ?? "auto", quality: cfg?.quality ?? 90, onRegenerate: cfg ? () => run(cfg) : null });
    if (cfg) { setS({ ...DEFAULTS, ...cfg, userAgent: cfg.userAgent ?? "" }); setCustomZoom(false); }
    previewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [run, showBlob, reportError]);

  const importFile = useCallback(async (f: File) => {
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { reportError("Only PNG, JPEG or WebP images can be imported."); return; }
    if (f.size > 25 * 1024 * 1024) { reportError("That image is larger than 25 MB."); return; }
    try {
      const b = await createImageBitmap(f); const { width, height } = b; b.close();
      const format = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpeg";
      showBlob(f, { width, height, format, url: "", title: f.name });
      await persist(f, { name: f.name.slice(0, 80), url: "", width, height, format, settings: null });
    } catch { reportError("That image couldn't be read."); }
  }, [persist, showBlob, reportError]);

  useEffect(() => {
    let n = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => { if (has(e)) { n++; setDragging(true); } };
    const leave = (e: DragEvent) => { if (has(e) && --n <= 0) { n = 0; setDragging(false); } };
    const over = (e: DragEvent) => has(e) && e.preventDefault();
    const drop = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); n = 0; setDragging(false); const f = e.dataTransfer?.files[0]; if (f) importFile(f); };
    addEventListener("dragenter", enter); addEventListener("dragleave", leave); addEventListener("dragover", over); addEventListener("drop", drop);
    return () => { removeEventListener("dragenter", enter); removeEventListener("dragleave", leave); removeEventListener("dragover", over); removeEventListener("drop", drop); };
  }, [importFile]);

  const pickDevice = (d: Device) => d === "custom" ? set("device", "custom") : setS((x) => ({ ...x, device: d, width: PRESETS[d][0].w, height: PRESETS[d][0].h }));
  const loading = status === "loading";
  const presets = s.device === "custom" ? [] : PRESETS[s.device];
  const plan = useMemo(() => planJobs(s, batch ? batchText.split(/\r?\n/) : [s.url], extra), [s, batch, batchText, extra]);
  const nJobs = plan.count;
  const primaryKey = sizeKey(s);
  const isCustomZoom = customZoom || !(ZOOM_PRESETS as readonly number[]).includes(s.zoom);
  const full = s.mode === "full";
  const extraActive = extra.filter((d) => sizeKey({ ...EXTRA_SIZES[d], device: d }) !== primaryKey);
  const changed = [s.scale !== 1, s.zoom !== 100, s.colorScheme !== "auto", s.waitUntil !== "load", s.waitMs !== 1000, !!s.userAgent?.trim(), s.fixed !== "keep", !s.lazyLoad, !s.hideCookieBanners, s.transparent].filter(Boolean).length;
  const { keys } = useBindings();
  const [transfer, setTransfer] = useState<{ step: 0 | 1 | 2; got: number; total: number }>({ step: 0, got: 0, total: 0 });
  useShortcut("generate", () => runRef.current());
  useShortcut("cancel", () => abortRef.current?.abort());
  useShortcut("focusUrl", () => urlRef.current?.focus());
  useShortcut("batch", () => setBatch((b) => !b));
  useShortcut("reset", () => resetAll());
  const activeProfile = profileStore.profiles.find((p) => p.id === activeId) ?? null;
  const modified = useMemo(() => !!activeProfile && fingerprint(s, extra) !== fingerprint(activeProfile.settings, activeProfile.extras), [activeProfile, s, extra]);
  // A profile replaces every capture setting; the URL (and batch list) you're working on stays.
  const applyProfile = (p: Profile) => { setS({ ...p.settings, url: s.url }); setExtra([...p.extras]); setCustomZoom(false); setActiveId(p.id); };
  const applyCfg = (c: Settings) => { setS({ ...sanitizeSettings(c), url: s.url }); setCustomZoom(false); setActiveId(null); };
  const resetAll = () => { setS({ ...DEFAULTS, url: s.url }); setExtra([]); setCustomZoom(false); setActiveId(null); };

  return (
    <main id="top" className="px-3 pb-6 pt-3 lg:px-4">
      {dragging && <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-bg/80 backdrop-blur-sm"><div className="rounded-2xl border-2 border-dashed border-accent bg-panel px-10 py-8 text-center"><Upload className="mx-auto size-6 text-accent" /><p className="mt-3 text-sm font-medium">Drop an image to preview it</p><p className="text-xs text-muted">PNG, JPEG or WebP · stays in your browser</p></div></div>}
      <div className="flex flex-col lg:h-[calc(100dvh-2.25rem)] lg:min-h-[40rem]">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-start xl:gap-6">
      <header className="shrink-0 px-1 xl:w-[20rem]">
        <h1 className="text-[1.65rem] font-semibold leading-[1.1] sm:text-3xl">Frame the web, <span className="text-accent">precisely.</span></h1>
        <p className="mt-1.5 text-[13px] text-muted">Real-browser screenshots at any viewport, down to the pixel.</p>
      </header>

      <div className="min-w-0 flex-1">
      <form id="studio" className="flex scroll-mt-20 flex-col gap-2 rounded-2xl border border-line bg-panel p-1.5 shadow-xl focus-within:border-accent sm:flex-row" onSubmit={(e) => { e.preventDefault(); run(); }}>
        <div className="relative flex-1">
          {batch ? (
            <textarea className={`${inputCls} h-32 resize-y py-3 text-[15px]`} placeholder={`One URL per line (up to ${MAX_URLS})\nexample.com\nwikipedia.org`} aria-label="Website URLs" spellCheck={false} autoCapitalize="none" value={batchText} onChange={(e) => setBatchText(e.target.value)} />
          ) : (<>
            <Globe className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input ref={urlRef} className={`${inputCls} h-12 pl-10 text-[15px]`} type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              placeholder={keys.focusUrl ? `example.com  ( ${formatCombo(keys.focusUrl)} to focus )` : "example.com"} aria-label="Website URL" value={s.url} onChange={(e) => { set("url", e.target.value); if (status === "error") setStatus(result ? "done" : "idle"); }} />
          </>)}
        </div>
        {loading
          ? <button type="button" className={`${btnPrimary} h-12 shrink-0 whitespace-nowrap sm:min-w-56`} onClick={() => { if (Date.now() - startedAt.current > 700) abortRef.current?.abort(); }} title={hint("Cancel this capture", keys.cancel)}><X className="size-4" />Cancel</button>
          : <button type="submit" className={`${btnPrimary} h-12 shrink-0 whitespace-nowrap sm:min-w-56`} title={hint("Generate", keys.generate)}><Camera className="size-4" />{`Generate ${nJobs} screenshot${nJobs > 1 ? "s" : ""}`}</button>}
      </form>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
      <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-1 text-[13px] text-muted hover:text-fg" aria-pressed={batch} onClick={() => setBatch((b) => !b)}>
        <Layers className="size-3.5" />{batch ? "Back to single URL" : "Batch mode: capture several URLs"}
      </button>
      <p className={`num text-xs ${plan.tooMany ? "text-red-500" : "text-muted"}`} aria-live="polite" data-testid="summary">
        {plan.tooMany ?? <>{nJobs} screenshot{nJobs > 1 ? "s" : ""} · {describe(s)}{extraActive.length > 0 && <> · + {extraActive.join(", ")} size{extraActive.length > 1 ? "s" : ""}</>}{activeProfile && <> · Profile: {activeProfile.name}{modified ? " (modified)" : ""}</>}</>}
      </p>
      </div>
      </div>
      </div>

      <div className="workspace mt-2 flex flex-col-reverse overflow-hidden md:grid md:h-[42rem] md:grid-cols-[18rem_minmax(0,1fr)] lg:h-auto lg:min-h-0 lg:flex-1 xl:grid-cols-[20rem_minmax(0,1fr)]">
        <section aria-label="Capture settings" className="sidebar min-w-0 space-y-3.5 p-3.5 max-md:border-t max-md:border-line md:min-h-0 md:overflow-y-auto md:border-r md:border-line [&>*+*]:border-t [&>*+*]:border-line [&>*+*]:pt-3.5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold"><SlidersHorizontal className="size-4 text-accent" />Capture settings</h2>
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-muted hover:bg-soft hover:text-fg" onClick={resetAll} title={hint("Reset all settings to defaults", keys.reset)}><RotateCcw className="size-3.5" />Reset</button>
            </div>
            <ProfileBar store={profileStore} current={s} extras={extra} activeId={activeId} modified={modified} recent={recent} describe={describe}
              onApply={applyProfile} onActive={setActiveId} onDefaults={resetAll} onApplyRecent={applyCfg} />
          </div>
          <div><Seg<Settings["mode"]> label="Capture mode" value={s.mode} onChange={(v) => set("mode", v)} options={[{ v: "full", label: "Full page" }, { v: "viewport", label: "Viewport" }]} /></div>
          <div>
            <p className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><Monitor className="size-3.5 text-muted" />Device</p>
            <Seg<Device> label="Device" value={s.device} onChange={pickDevice} options={[
              { v: "desktop", label: "Desktop", icon: <Monitor className="size-3.5" /> }, { v: "tablet", label: "Tablet", icon: <Tablet className="size-3.5" /> },
              { v: "mobile", label: "Mobile", icon: <Smartphone className="size-3.5" /> }, { v: "custom", label: "Custom" }]} />
            {presets.length > 0 && (
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {presets.map((p) => {
                  const on = p.w === s.width && p.h === s.height;
                  return (
                    <button key={p.label} type="button" aria-pressed={on} onClick={() => setS((x) => ({ ...x, width: p.w, height: p.h }))}
                      className={`min-h-11 rounded-lg border px-2.5 py-1.5 text-left transition ${on ? "border-accent bg-accent/10" : "border-line hover:bg-soft"}`}>
                      <span className="block truncate text-[13px] font-medium">{p.label}</span><span className="num block text-[11px] text-muted">{p.w} × {p.h}</span>
                    </button>);
                })}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Width" hint="px"><input className={inputCls} type="number" inputMode="numeric" min={LIMITS.minW} max={LIMITS.maxW} value={s.width || ""} onChange={(e) => setS((x) => ({ ...x, width: Number(e.target.value), device: "custom" }))} /></Field>
            <Field label="Height" hint="px"><input className={inputCls} type="number" inputMode="numeric" min={LIMITS.minH} max={LIMITS.maxH} value={s.height || ""} onChange={(e) => setS((x) => ({ ...x, height: Number(e.target.value), device: "custom" }))} /></Field>
          </div>
          <div>
            <p className="mb-1.5 flex items-baseline justify-between text-[13px] font-medium">Additional sizes<span className="font-normal text-muted">{extraActive.length ? `+${extraActive.length} per URL` : "none"}</span></p>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(EXTRA_SIZES) as ExtraDevice[]).map((d) => {
                const z = EXTRA_SIZES[d];
                const same = sizeKey({ ...z, device: d }) === primaryKey;
                const on = extra.includes(d) && !same;
                return <button key={d} type="button" aria-pressed={on} disabled={same}
                  title={same ? "Same as your main capture size" : `${on ? "Remove the extra" : "Add an extra"} ${d} capture at ${z.width} × ${z.height}`}
                  onClick={() => setExtra((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}
                  className={`flex min-h-11 flex-col items-center justify-center rounded-xl border text-[13px] capitalize transition disabled:opacity-40 ${on ? "border-accent bg-accent/10" : "border-line hover:bg-soft"}`}>{d}<span className="text-[11px] normal-case text-muted">{z.width}×{z.height}</span></button>;
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted">Each selected size adds one more screenshot per URL.</p>
          </div>
          <div>
            <p className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><FileImage className="size-3.5 text-muted" />Format</p>
            <Seg<Settings["format"]> label="Format" value={s.format} onChange={(v) => set("format", v)} options={[{ v: "png", label: "PNG" }, { v: "jpeg", label: "JPEG" }, { v: "webp", label: "WebP" }]} />
          </div>
          <Field label="Quality" hint={s.format === "png" ? "PNG is lossless" : `${s.quality}%`}>
            <input type="range" min={40} max={100} value={s.quality} disabled={s.format === "png"} onChange={(e) => set("quality", Number(e.target.value))} className="h-11 w-full accent-[var(--accent)] disabled:opacity-40" />
          </Field>
          <details className="group rounded-lg border border-line">
            <summary className="flex h-11 cursor-pointer list-none items-center justify-between px-3 text-[13px] font-medium"><span>Advanced options{changed > 0 && <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">{changed} changed</span>}</span><span className="text-muted transition group-open:rotate-45">+</span></summary>
            <div className="space-y-5 border-t border-line p-3">
              <Group title="Rendering">
                <div>
                  <p className="mb-1.5 text-[13px] font-medium">Device scale factor</p>
                  <Seg<number> label="Scale factor" value={s.scale} onChange={(v) => set("scale", v)} options={[{ v: 1, label: "1×" }, { v: 2, label: "2×" }, { v: 3, label: "3×" }]} />
                  <p className="mt-1.5 text-xs text-muted">Pixel density only: sharper output, larger files. Layout is unchanged.</p>
                </div>
                <Field label="Browser zoom" hint={`${s.zoom}%`} title="Zooms like Ctrl +/− in a browser: the page lays out at width ÷ zoom CSS pixels. Viewport size and scale factor stay separate.">
                  <select className={inputCls} value={isCustomZoom ? "custom" : String(s.zoom)} onChange={(e) => { if (e.target.value === "custom") setCustomZoom(true); else { setCustomZoom(false); set("zoom", Number(e.target.value)); } }}>
                    {ZOOM_PRESETS.map((z) => <option key={z} value={z}>{z}%{z === 100 ? " (default)" : ""}</option>)}
                    <option value="custom">Custom…</option>
                  </select>
                  {isCustomZoom && <input className={`${inputCls} mt-2`} type="number" inputMode="numeric" min={LIMITS.minZoom} max={LIMITS.maxZoom} aria-label="Custom zoom percentage" aria-invalid={s.zoom < LIMITS.minZoom || s.zoom > LIMITS.maxZoom} placeholder={`${LIMITS.minZoom}–${LIMITS.maxZoom} %`} value={s.zoom || ""} onChange={(e) => set("zoom", Number(e.target.value))} />}
                </Field>
                <p className="-mt-1.5 text-xs text-muted">Browser-style zoom (emulated with the CSS viewport and pixel ratio, as Chromium does), so responsive layouts react as they would in a browser. Output stays {s.width * s.scale} px wide.</p>
                <div>
                  <p className="mb-1.5 text-[13px] font-medium">Website color scheme</p>
                  <Seg<Settings["colorScheme"]> label="Color scheme" value={s.colorScheme} onChange={(v) => set("colorScheme", v)} options={[{ v: "auto", label: "Auto" }, { v: "light", label: "Light" }, { v: "dark", label: "Dark" }]} />
                  <p className="mt-1.5 text-xs text-muted">{({ auto: "Matches your device's light/dark setting, like visiting the site yourself. Sites with a fixed theme keep it.", light: "Asks the site for its light theme (prefers-color-scheme: light).", dark: "Asks the site for its dark theme (prefers-color-scheme: dark). Sites without a dark theme stay light." })[s.colorScheme]}</p>
                </div>
                <Field label="Custom user-agent" hint="optional"><input className={inputCls} value={s.userAgent ?? ""} maxLength={300} placeholder="Default for the selected device" onChange={(e) => set("userAgent", e.target.value)} /></Field>
              </Group>
              <Group title="Loading">
                <Field label="Page load strategy"><select className={inputCls} value={s.waitUntil} onChange={(e) => set("waitUntil", e.target.value as Settings["waitUntil"])}>
                  <option value="domcontentloaded">DOM ready (fastest)</option><option value="load">Page loaded</option><option value="networkidle">Network idle (most complete)</option></select></Field>
                <Field label="Wait before capture" hint={s.waitMs === 0 ? "none" : `${(s.waitMs / 1000).toFixed(1)}s`}><input type="range" min={0} max={LIMITS.maxWaitMs} step={500} value={s.waitMs} onChange={(e) => set("waitMs", Number(e.target.value))} className="h-11 w-full accent-[var(--accent)]" /></Field>
                <div className="divide-y divide-line">
                  <Toggle checked={s.lazyLoad} onChange={(v) => set("lazyLoad", v)} disabled={!full} label="Load lazy content" hint="Scrolls the page and waits for images"
                    title={full ? undefined : "Only applies to Full page captures. Viewport captures show just the top of the page, which is already loaded."} />
                </div>
              </Group>
              <Group title="Page">
                <Field label="Sticky & fixed elements" title={full ? undefined : "Only applies to Full page captures. In Viewport mode fixed elements appear exactly where a visitor would see them."}>
                  <select className={inputCls} disabled={!full} value={s.fixed} onChange={(e) => set("fixed", e.target.value as Settings["fixed"])}>
                    <option value="keep">Keep as rendered</option><option value="static">Pin to page position</option><option value="hide">Hide them</option></select></Field>
                <div className="divide-y divide-line">
                  <Toggle checked={s.hideCookieBanners} onChange={(v) => set("hideCookieBanners", v)} label="Hide cookie banners" hint="Best effort" />
                  <Toggle checked={s.transparent} onChange={(v) => set("transparent", v)} disabled={s.format === "jpeg"} label="Transparent background" hint="Only where the page has no background color"
                    title={s.format === "jpeg" ? "JPEG can't store transparency. Choose PNG or WebP." : undefined} />
                </div>
              </Group>
            </div>
          </details>
        </section>

        <section ref={previewRef} aria-label="Screenshot preview" aria-live="polite" className="flex min-w-0 scroll-mt-16 flex-col md:min-h-0">
          <div className="flex flex-col overflow-hidden md:min-h-0 md:flex-1 [&>*]:md:min-h-0 [&>*]:md:flex-1">
            {status === "done" && result ? <Preview r={result} onError={reportError} />
            : loading ? (
              <div className="stage grid h-full min-h-[20rem] place-items-center overflow-auto p-6 text-center"><div className="w-full max-w-xs">
                <div aria-hidden className="brackets locking mx-auto h-28 w-44">
                  <div className="relative h-full overflow-hidden rounded-md border border-line bg-panel"><div className="space-y-2 p-3"><i className="block h-2 w-1/2 rounded bg-line" /><i className="block h-9 rounded bg-soft" /><i className="block h-2 w-4/5 rounded bg-line" /></div><span className="scanline" /></div>
                </div>
                <p className="mt-7 text-base font-semibold">{progress && progress.n > 1 ? `Capturing ${progress.i} of ${progress.n}` : "Capturing"}</p>
                <ol aria-label="Capture stages" className="mt-3 flex justify-center gap-1.5 text-[11px]">
                  {["Rendering", "Receiving", "Saving"].map((l, i) => <li key={l} aria-current={transfer.step === i ? "step" : undefined} className={`rounded-full border px-2.5 py-1 ${transfer.step === i ? "border-accent text-accent" : transfer.step > i ? "border-line text-fg" : "border-line text-muted"}`}>{transfer.step > i ? "✓ " : ""}{l}</li>)}
                </ol>
                {transfer.step === 1 && transfer.got > 0 && <p className="num mt-2 text-xs text-muted">{(transfer.got / 1048576).toFixed(2)}{transfer.total ? ` of ${(transfer.total / 1048576).toFixed(2)}` : ""} MB received</p>}
                <p className="mt-1 truncate text-xs text-muted">{progress?.label}</p>
                <p className="mt-1 text-xs tabular-nums text-muted">{elapsed}s elapsed{elapsed >= 20 ? ". Long pages can take a couple of minutes." : ""}</p>
                {jobStates.length > 1 ? <>
                  <div role="progressbar" aria-label="Captures finished" aria-valuemin={0} aria-valuemax={jobStates.length} aria-valuenow={jobStates.filter((j) => j.st === "ok" || j.st === "fail").length} className="mt-4 h-1.5 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${(100 * jobStates.filter((j) => j.st === "ok" || j.st === "fail").length) / jobStates.length}%` }} />
                  </div>
                  <ul className="mt-3 space-y-1.5 text-left text-xs">{jobStates.map((j, i) => <li key={i} className="flex items-center gap-2">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${j.st === "ok" ? "bg-emerald-500" : j.st === "fail" ? "bg-red-500" : j.st === "run" ? "animate-pulse bg-accent" : "bg-line"}`} />
                    <span className="min-w-0 flex-1 truncate">{j.label}</span><span className="text-muted">{{ ok: "Done", fail: "Failed", run: "Capturing", wait: "Waiting" }[j.st]}</span></li>)}</ul>
                </> : <div className="mx-auto mt-4 h-1 w-48 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/4 rounded-full bg-accent" /></div>}
              </div></div>
            ) : status === "cancelled" ? (
              <div role="status" className="stage grid h-full min-h-[20rem] place-items-center p-6 text-center"><div>
                <span className="rise mx-auto grid size-12 place-items-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400"><Ban className="size-5" /></span>
                <p className="mt-4 text-base font-semibold">Capture cancelled</p>
                <p className="mt-1 text-sm text-muted">Nothing was saved. Your settings are unchanged.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button className={btnGhost} onClick={() => run()}>Capture again</button>
                  {result && <button className={btnGhost} onClick={() => setStatus("done")}>Show last screenshot</button>}
                </div>
              </div></div>
            ) : status === "error" && error ? (
              <div role="alert" className="stage grid h-full min-h-[22rem] place-items-center overflow-auto p-8 text-center"><div className="max-w-sm">
                <span className="mx-auto grid size-11 place-items-center rounded-full bg-red-500/10 text-red-500"><AlertTriangle className="size-5" /></span>
                <p className="mt-4 text-sm font-medium">No screenshot was captured</p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{error.message}</p>
                {failures.length > 1 && <ul className="mt-3 space-y-1 text-left text-xs text-muted">{failures.map((f) => <li key={f}>{f}</li>)}</ul>}
                {!["INVALID_URL", "BLOCKED"].includes(error.code) && (s.url || batchText) && <button className={`${btnGhost} mt-5`} onClick={() => (failedJobs.length ? run(undefined, failedJobs) : run())}>{failedJobs.length > 1 ? `Retry failed (${failedJobs.length})` : "Try again"}</button>}
              </div></div>
            ) : (
              <div className="stage grid h-full min-h-[20rem] place-items-center overflow-auto p-4 text-center sm:p-6"><div className="w-full max-w-xl">
                <div aria-hidden className="brackets mx-auto grid max-h-56 max-w-[calc(100%-2rem)] place-items-center rounded-md border border-line bg-panel shadow-xl" style={{ aspectRatio: `${s.width || 1440} / ${s.height || 900}`, width: `min(calc(100% - 2rem), ${(14 * (s.width || 1440)) / (s.height || 900)}rem)` }}>
                  <span className="num text-sm text-muted">{s.width} × {s.height}</span>
                </div>
                <p className="mt-7 text-lg font-semibold tracking-tight">Your screenshot will appear here</p>
                <p className="mt-1.5 text-sm text-muted">Paste a public web address above and choose a size or drop an existing screenshot anywhere on the page to preview it.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">{EXAMPLES.map((x) => <button key={x} className="h-9 rounded-full border border-line px-3.5 text-[13px] hover:bg-soft" onClick={() => { setBatch(false); set("url", x); }}>{x}</button>)}</div>
              </div></div>
            )}
          </div>
          {status === "done" && failures.length > 0 && (
            <div role="status" className="max-h-32 overflow-auto border-t border-line bg-amber-500/10 px-3 py-2 text-[13px]"><p className="font-medium">Some captures didn't complete</p><ul className="mt-1 space-y-0.5 text-xs">{failures.map((f) => <li key={f}>{f}</li>)}</ul>{failedJobs.length > 0 && !loading && <button className={`${btnGhost} mt-2`} onClick={() => run(undefined, failedJobs)}>Retry failed ({failedJobs.length})</button>}</div>
          )}
        </section>
      </div>

      </div>

      <History items={history} storageNote={storageNote} onOpen={open}
        onRename={(id, n) => store.renameEntry(id, n).then(refresh)}
        onDelete={(id) => store.deleteEntry(id).then(refresh)}
        onClear={() => store.clearEntries().then(() => { setStorageNote(null); refresh(); })} />
    </main>
  );
}
