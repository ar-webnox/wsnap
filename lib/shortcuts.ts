// Single registry for every rebindable key. "" means disabled. "mod" is Ctrl or ⌘.
export const ACTIONS = [
  { id: "generate", group: "Capture", label: "Generate screenshot", key: "mod+enter" },
  { id: "cancel", group: "Capture", label: "Cancel capture", key: "alt+x" },
  { id: "focusUrl", group: "Capture", label: "Focus the URL field", key: "/" },
  { id: "batch", group: "Capture", label: "Toggle batch mode", key: "b" },
  { id: "saveProfile", group: "Settings", label: "Save capture profile", key: "mod+s" },
  { id: "reset", group: "Settings", label: "Reset capture settings", key: "shift+r" },
  { id: "theme", group: "Settings", label: "Switch light / dark", key: "t" },
  { id: "settings", group: "Settings", label: "Open settings", key: "?" },
  { id: "zoomIn", group: "Preview", label: "Zoom in", key: "+" },
  { id: "zoomOut", group: "Preview", label: "Zoom out", key: "-" },
  { id: "zoomFit", group: "Preview", label: "Fit to width", key: "0" },
  { id: "zoomActual", group: "Preview", label: "Actual size", key: "1" },
  { id: "fullscreen", group: "Preview", label: "Fullscreen preview", key: "f" },
  { id: "download", group: "Preview", label: "Download screenshot", key: "d" },
] as const;
export type ActionId = (typeof ACTIONS)[number]["id"];
export type Bindings = Record<ActionId, string>;
export type Overrides = Partial<Bindings>;
export interface KeyLike { key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }

export function comboOf(e: KeyLike): string {
  let k = e.key === " " ? "space" : e.key.toLowerCase();
  if (["control", "meta", "alt", "shift", "dead", "altgraph", "capslock"].includes(k)) return "";
  if (e.altKey && /^(Key|Digit)/.test(e.code ?? "")) k = e.code!.replace(/^(Key|Digit)/, "").toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (k === "=" && !mod) k = "+";
  // Symbols such as ? and + already imply Shift, so only letters and named keys record it.
  const shift = e.shiftKey && (k.length > 1 || /[a-z]/.test(k));
  return [mod && "mod", e.altKey && "alt", shift && "shift", k].filter(Boolean).join("+");
}

const RESERVED = /^((shift\+)?(tab|escape|enter|space|backspace|delete|arrow\w+|page\w+|home|end|f5|f11|f12)|mod\+(shift\+)?[acfilnpqrtvwxz0]|mod\+[-+])$/;
export const isReserved = (c: string) => RESERVED.test(c);

export function resolve(o: Overrides): Bindings {
  const out = {} as Bindings, used = new Set<string>();
  // Custom keys claim first, so a clash can never leave two actions on one key.
  for (const custom of [true, false]) for (const a of ACTIONS) {
    if ((typeof o[a.id] === "string") !== custom) continue;
    const c = custom ? o[a.id]! : a.key;
    out[a.id] = used.has(c) || isReserved(c) ? "" : c;
    if (out[a.id]) used.add(c);
  }
  return out;
}
export const conflictOf = (b: Bindings, id: ActionId, c: string) => ACTIONS.find((a) => a.id !== id && c && b[a.id] === c);

const NAMES: Record<string, string> = { mod: "Ctrl/⌘", alt: "Alt", shift: "Shift", enter: "Enter", space: "Space" };
export const formatCombo = (c: string) => (c ? c.replace(/\+$/, "plus").split("+").map((p) => (p === "plus" ? "+" : NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p))).join(" + ") : "Off");
