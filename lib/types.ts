export type CaptureMode = "full" | "viewport";
export type Device = "desktop" | "tablet" | "mobile" | "custom";
export type ImageFormat = "png" | "jpeg" | "webp";
export type ColorScheme = "auto" | "light" | "dark";
export type FixedMode = "keep" | "static" | "hide";
export type WaitUntil = "domcontentloaded" | "load" | "networkidle";

export interface CaptureOptions {
  url: string;
  mode: CaptureMode;
  device: Device;
  width: number;
  height: number;
  scale: number;
  format: ImageFormat;
  quality: number;
  waitMs: number;
  waitUntil: WaitUntil;
  userAgent?: string;
  lazyLoad: boolean;
  hideCookieBanners: boolean;
  /** CSS selector to wait for before capturing. */
  waitForSelector?: string;
  /** CSS selectors to hide, one per line. */
  hideSelectors?: string;
  transparent: boolean;
  fixed: FixedMode;
  colorScheme: ColorScheme;
  /** The visitor's own light/dark preference; "auto" emulates this so a site looks like it does in their browser. */
  systemScheme?: "light" | "dark";
  /** Browser zoom in percent (like Ctrl +/-). Independent of viewport size and device scale factor. */
  zoom: number;
}

export type ErrorCode =
  | "INVALID_URL" | "INVALID_REQUEST" | "BLOCKED" | "DNS" | "UNREACHABLE" | "TLS"
  | "TIMEOUT" | "BROWSER" | "MEMORY" | "RESOURCES" | "CHALLENGE" | "AUTH" | "HTTP"
  | "UNSUPPORTED" | "TOO_LARGE" | "BUSY" | "NETWORK" | "UNKNOWN";

export const LIMITS = {
  minW: 240, maxW: 3840, minH: 240, maxH: 4320,
  maxScale: 3, minZoom: 25, maxZoom: 300, maxWaitMs: 10_000,
  navTimeoutMs: 30_000,
  totalBudgetMs: 150_000,       // the route allows 180s (Vercel Hobby with Fluid compute allows up to 300s)
  maxBitmapSide: 60_000,        // full pages are stitched from tiles, so this is no longer Chromium's surface limit
  maxWebpSide: 16_383,          // hard limit of the WebP format
  maxPixels: 90_000_000,        // memory guard: 360 MB of raw pixels on a 2 GB function
  tilePixels: 4_000,            // device pixels per tile
  maxOutputBytes: 30_000_000,   // the response is streamed, so Vercel's 4.5 MB buffered limit doesn't apply
} as const;

export interface CaptureResultMeta {
  width: number; height: number; bytes: number; format: ImageFormat;
  ms: number; notes: string[];
}

export const ZOOM_PRESETS = [50, 60, 70, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const;
