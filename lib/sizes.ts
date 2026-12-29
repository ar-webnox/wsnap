// Size library and aspect-ratio maths. Pure except for nothing: storage lives in the component.
import { LIMITS } from "./types";

export type SizeGroup = "desktop" | "tablet" | "mobile";
export interface Size { id: string; name: string; w: number; h: number; group: SizeGroup }
export interface Library { custom: Size[]; favorites: string[]; hidden: string[] }
export const GROUPS: SizeGroup[] = ["desktop", "tablet", "mobile"];

const b = (group: SizeGroup, name: string, w: number, h: number): Size => ({ id: `builtin:${group}:${w}x${h}`, name, w, h, group });
export const BUILTIN: readonly Size[] = Object.freeze([
  b("desktop", "Full HD", 1920, 1080), b("desktop", "QHD", 2560, 1440), b("desktop", "Standard Laptop", 1366, 768), b("desktop", "Modern Laptop", 1536, 864), b("desktop", "HD", 1280, 720),
  b("tablet", "iPad Portrait", 768, 1024), b("tablet", "iPad Landscape", 1024, 768), b("tablet", "Tablet Large", 834, 1194),
  b("mobile", "Standard Android", 360, 800), b("mobile", "Modern Phone", 390, 844), b("mobile", "Large Phone", 393, 852), b("mobile", "Compact Phone", 375, 667),
].map((s) => Object.freeze(s)));
export const isBuiltin = (id: string) => id.startsWith("builtin:");

export const validSize = (w: number, h: number) =>
  Number.isInteger(w) && Number.isInteger(h) && w >= LIMITS.minW && w <= LIMITS.maxW && h >= LIMITS.minH && h <= LIMITS.maxH;

export function sanitizeLibrary(raw: unknown): Library {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Library>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const custom = (Array.isArray(r.custom) ? r.custom : []).filter((s) => s && typeof s.id === "string" && !isBuiltin(s.id) && typeof s.name === "string" && s.name.trim() && GROUPS.includes(s.group) && validSize(s.w, s.h)).slice(0, 30);
  return { custom, favorites: strings(r.favorites), hidden: strings(r.hidden).filter(isBuiltin) };
}
/** Visible sizes of one group, favorites first. */
export function sizesIn(lib: Library, group: SizeGroup): Size[] {
  const all = [...BUILTIN, ...lib.custom].filter((s) => s.group === group && !lib.hidden.includes(s.id));
  return all.sort((x, y) => Number(lib.favorites.includes(y.id)) - Number(lib.favorites.includes(x.id)));
}

export const RATIOS: readonly [number, number][] = [[16, 9], [16, 10], [4, 3], [3, 2], [1, 1], [9, 16], [4, 5], [21, 9]];
const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
/** Name of the ratio a size has, tolerating the 1px lost to rounding. */
export function ratioLabel(w: number, h: number): string {
  const hit = RATIOS.find(([a, c]) => Math.abs(w / a * c - h) <= 1);
  if (hit) return `${hit[0]}:${hit[1]}`;
  const g = gcd(w, h) || 1;
  return w / g <= 50 && h / g <= 50 ? `${w / g}:${h / g}` : `${(w / (h || 1)).toFixed(2)}:1`;
}
/** Dimensions at ratio a:b closest to the edited side, inside the supported limits; null when no size fits. */
export function lockedSize(a: number, c: number, edited: "w" | "h", value: number): { width: number; height: number } | null {
  if (!(a > 0 && c > 0) || !Number.isFinite(a / c)) return null;
  const lo = Math.max(LIMITS.minW, Math.ceil(LIMITS.minH * a / c)), hi = Math.min(LIMITS.maxW, Math.floor(LIMITS.maxH * a / c));
  if (lo > hi) return null;
  const width = Math.min(hi, Math.max(lo, Math.round(edited === "w" ? value : value * a / c) || lo));
  const height = Math.min(LIMITS.maxH, Math.max(LIMITS.minH, edited === "h" && Math.round(value * a / c) === width ? Math.round(value) : Math.round(width * c / a)));
  return { width, height };
}
