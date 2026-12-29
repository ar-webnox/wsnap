// Capture profiles: named, complete screenshot configurations kept in localStorage.
// Pure module (storage is passed in), so every rule here is unit-tested.
import { parseOptions } from "./validation";
import { MAX_JOBS, normalizeExtra, type ExtraDevice } from "./jobs";
import type { CaptureOptions } from "./types";

export type ProfileSettings = Omit<CaptureOptions, "url" | "systemScheme">;
export interface Profile { id: string; name: string; settings: ProfileSettings; extras: ExtraDevice[]; updatedAt: number }
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const PROFILE_KEY = "wsnap:profiles:v1";
export const LEGACY_KEY = "wsnap:presets";          // the earlier "Presets" menu: migrated once
export const BACKUP_KEY = "wsnap:profiles:backup";  // unreadable data is kept here, never silently destroyed
export const MAX_PROFILES = 30;
export const MAX_NAME = 40;

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Validates/clamps any stored or imported settings; missing or outdated fields fall back to defaults. */
export function sanitizeSettings(raw: unknown): ProfileSettings {
  const r = parseOptions({ ...(isObj(raw) ? raw : {}), url: "example.com" });
  const { url: _url, systemScheme: _scheme, ...rest } = (r as { ok: true; value: CaptureOptions }).value;
  return { ...rest, userAgent: rest.userAgent ?? "", waitForSelector: rest.waitForSelector ?? "", hideSelectors: rest.hideSelectors ?? "" };
}
export function sanitizeExtras(raw: unknown): ExtraDevice[] {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from(new Set(list.map(normalizeExtra).filter((k): k is string => !!k))).sort().slice(0, MAX_JOBS);
}
export const cleanName = (raw: unknown) =>
  (typeof raw === "string" ? raw : "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();

export const findByName = (list: Profile[], name: string, exceptId?: string) => {
  const n = cleanName(name).toLocaleLowerCase();
  return list.find((p) => p.id !== exceptId && p.name.toLocaleLowerCase() === n);
};
export function uniqueName(list: Profile[], base: string, suffix = ""): string {
  const make = (i: number) => {
    const tail = suffix ? ` ${suffix}${i > 1 ? ` ${i}` : ""}` : i > 1 ? ` (${i})` : "";
    return `${base.slice(0, MAX_NAME - tail.length).trim()}${tail}`;
  };
  let i = 1;
  while (findByName(list, make(i))) i++;
  return make(i);
}

/** Order-independent identity of a configuration, used to show "modified". */
export function fingerprint(settings: unknown, extras: unknown): string {
  const s = sanitizeSettings(settings) as unknown as Record<string, unknown>;
  return JSON.stringify([Object.keys(s).sort().map((k) => [k, s[k]]), sanitizeExtras(extras)]);
}

export function createProfile(list: Profile[], name: string, settings: unknown, extras: unknown) {
  const clean = cleanName(name);
  if (!clean || list.length >= MAX_PROFILES || findByName(list, clean)) return null;
  const profile: Profile = { id: newId(), name: clean, settings: sanitizeSettings(settings), extras: sanitizeExtras(extras), updatedAt: Date.now() };
  return { list: [profile, ...list], profile };
}
export const overwriteProfile = (list: Profile[], id: string, settings: unknown, extras: unknown): Profile[] =>
  list.map((p) => (p.id === id ? { ...p, settings: sanitizeSettings(settings), extras: sanitizeExtras(extras), updatedAt: Date.now() } : p));
export function renameProfile(list: Profile[], id: string, name: string): Profile[] | null {
  const clean = cleanName(name);
  if (!clean || findByName(list, clean, id)) return null;
  return list.map((p) => (p.id === id ? { ...p, name: clean, updatedAt: Date.now() } : p));
}
export function duplicateProfile(list: Profile[], id: string) {
  const i = list.findIndex((p) => p.id === id);
  if (i < 0 || list.length >= MAX_PROFILES) return null;
  const src = list[i];
  const profile: Profile = { id: newId(), name: uniqueName(list, src.name, "copy"), settings: { ...src.settings }, extras: [...src.extras], updatedAt: Date.now() };
  return { list: [...list.slice(0, i + 1), profile, ...list.slice(i + 1)], profile };
}
export const removeProfile = (list: Profile[], id: string) => list.filter((p) => p.id !== id);

/** Adds raw (stored or imported) entries to a list, skipping unusable ones and resolving name clashes. */
function merge(base: Profile[], raws: unknown[]) {
  const list = [...base];
  let added = 0, skipped = 0;
  for (const r of raws) {
    const name = isObj(r) ? cleanName(r.name) : "";
    const settings = isObj(r) ? (r.settings ?? r.s) : null;   // `s` = legacy preset shape
    if (!name || !isObj(settings) || list.length >= MAX_PROFILES) { skipped++; continue; }
    const rec = r as Record<string, unknown>;
    const id = typeof rec.id === "string" && rec.id && !list.some((p) => p.id === rec.id) ? rec.id : newId();
    list.push({ id, name: uniqueName(list, name), settings: sanitizeSettings(settings), extras: sanitizeExtras(rec.extras), updatedAt: Number(rec.updatedAt) || Date.now() });
    added++;
  }
  return { list, added, skipped };
}

function parse(text: string): { raws: unknown[] } | { error: "corrupt" | "newer" } {
  try {
    const d: unknown = JSON.parse(text);
    if (Array.isArray(d)) return { raws: d };
    if (isObj(d) && typeof d.version === "number" && d.version > 1) return { error: "newer" };
    if (isObj(d) && Array.isArray(d.profiles)) return { raws: d.profiles };
  } catch {}
  return { error: "corrupt" };
}

export const serialize = (list: Profile[]) => JSON.stringify({ version: 1, app: "WSNAP", profiles: list });

export function saveProfiles(store: Store, list: Profile[]): boolean {
  try { store.setItem(PROFILE_KEY, serialize(list)); return true; } catch { return false; }
}

export interface Loaded { profiles: Profile[]; readOnly: boolean; note: string | null }

export function loadProfiles(store: Store): Loaded {
  try {
    const text = store.getItem(PROFILE_KEY);
    if (text !== null) {
      const p = parse(text);
      if ("error" in p) {
        if (p.error === "newer") return { profiles: [], readOnly: true, note: "Your profiles were saved by a newer version of WSNAP. Reload the page to update; they have not been changed." };
        store.setItem(BACKUP_KEY, text); store.removeItem(PROFILE_KEY);
        return { profiles: [], readOnly: false, note: "Saved profiles couldn't be read, so you're starting fresh. The old data was kept as a backup in this browser." };
      }
      const m = merge([], p.raws);
      return { profiles: m.list, readOnly: false, note: m.skipped ? `${m.skipped} invalid profile(s) were ignored.` : null };
    }
    const legacy = store.getItem(LEGACY_KEY);
    if (legacy !== null) {
      const p = parse(legacy);
      const m = merge([], "raws" in p ? p.raws : []);
      if (m.list.length && saveProfiles(store, m.list)) store.removeItem(LEGACY_KEY);
      return { profiles: m.list, readOnly: false, note: null };
    }
    return { profiles: [], readOnly: false, note: null };
  } catch {
    return { profiles: [], readOnly: true, note: "This browser is blocking local storage, so profiles can't be saved." };
  }
}

export function importProfiles(list: Profile[], text: string): { list: Profile[]; added: number; skipped: number } | null {
  const p = parse(text);
  return "raws" in p ? merge(list, p.raws) : null;
}
