import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freeTmpMB, killStrays, sweepTmp } from "./resources";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import sharp from "sharp";
import { assertPublicHost, BlockedHostError } from "./ssrf";
import { zoomGeometry } from "./geometry";
import { LIMITS, type CaptureOptions, type ErrorCode, type ImageFormat } from "./types";

export class CaptureError extends Error {
  constructor(public code: ErrorCode, message: string, public status = 500) { super(message); }
}

const UA = {
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
  tablet: "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  mobile: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36",
};

const COOKIE_CSS = [
  "#onetrust-consent-sdk", "#CybotCookiebotDialog", "#truste-consent-track", "#didomi-host", "#usercentrics-root",
  ".cc-window", ".fc-consent-root", ".qc-cmp2-container", ".osano-cm-window",
  '[id*="cookie-banner" i]', '[class*="cookie-banner" i]', '[id*="cookie-consent" i]', '[class*="cookie-consent" i]',
].join(",") + "{display:none!important}";

const serverless = () => !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

async function launch(scratch: string): Promise<Browser> {
  try {
    if (serverless()) {
      const sparticuz = (await import("@sparticuz/chromium")).default;
      const executablePath = await sparticuz.executablePath(); // also sets the library and font variables
      return await chromium.launch({
        args: [...sparticuz.args, "--hide-scrollbars"],
        executablePath,
        headless: true,
        timeout: 20_000,
        env: { ...process.env, TMPDIR: scratch } as Record<string, string>, // Chromium's temp files go in one folder
      });
    }
    return await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--hide-scrollbars"], timeout: 20_000 });
  } catch (e) {
    console.error("[wsnap] browser launch failed:", e);
    if (/ENOSPC|ENOMEM|EMFILE|EAGAIN/.test(String(e))) throw e; // a resource problem: retried after cleanup
    throw new CaptureError("BROWSER",
      "The screenshot browser could not start. If you're running locally, run `npm run setup:browser` (or set CHROME_PATH); otherwise try again in a moment.", 503);
  }
}

// Every capture gets its own browser. Serverless Chromium runs with --single-process, where closing a context
// kills the whole browser, so a reused one is dead (or dying) by the time the next request arrives.
const open = new Set<Browser>();
async function close(b: Browser) {
  open.delete(b);
  let t: NodeJS.Timeout | undefined;
  // A wedged browser must not keep the request (and the one-at-a-time lock) waiting.
  let hung = false;
  await Promise.race([b.close().catch(() => {}), new Promise<void>((r) => { t = setTimeout(() => { hung = true; r(); }, 5000); })]);
  clearTimeout(t);
  if (hung && serverless()) console.warn(`[wsnap] browser close timed out; killed ${killStrays()} process(es)`);
}
/** Closes any browser still open (used by tests for a clean exit). */
export async function discardBrowser() { await Promise.all([...open].map(close)); }

export function mapError(e: unknown): CaptureError {
  if (e instanceof CaptureError) return e;
  const m = e instanceof Error ? e.message : String(e);
  if (/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION/.test(m)) return new CaptureError("DNS", "That domain couldn't be found. Check the spelling of the address.", 422);
  if (/ERR_CERT|ERR_SSL|SSL_/.test(m)) return new CaptureError("TLS", "The site's security certificate is invalid, so it can't be captured safely.", 422);
  if (/ERR_BLOCKED_BY_CLIENT/.test(m)) return new CaptureError("BLOCKED", "This address points to a private or restricted network and can't be captured.", 400);
  if (/ERR_CONNECTION|ERR_ADDRESS|ERR_NETWORK|ERR_EMPTY|ERR_TOO_MANY_REDIRECTS|ERR_INTERNET/.test(m)) return new CaptureError("UNREACHABLE", "The website couldn't be reached. It may be offline or may block automated visitors.", 422);
  if (/Download is starting|page\.goto: net::ERR_ABORTED/i.test(m)) return new CaptureError("UNSUPPORTED", "This address serves a file download rather than a web page, so it can't be captured as a screenshot.", 422);
  if (/ERR_INSUFFICIENT_RESOURCES/.test(m)) return new CaptureError("RESOURCES", "The capture server ran out of temporary resources loading this page (ERR_INSUFFICIENT_RESOURCES), even after retrying. Retry in a moment; if only this site fails, it is too heavy for this hosting. Try Viewport mode.", 503);
  const net = m.match(/net::(ERR_[A-Z0-9_]+)/)?.[1];
  if (net) return new CaptureError("UNREACHABLE", `The website couldn't be loaded (${net}).`, 422);
  if (/Timeout|timed out/i.test(m)) return new CaptureError("TIMEOUT", "The page took too long to load. Try 'DOM ready' wait mode, a smaller viewport or turn off full-page capture.", 504);
  if (/out of memory|Cannot take screenshot|Unable to capture screenshot/i.test(m)) return new CaptureError("MEMORY", "The page was too large or heavy to capture. Try viewport mode, a lower scale factor or a smaller width.", 413);
  if (CRASHED.test(m)) return new CaptureError("BROWSER", "The screenshot browser crashed while rendering this page. It may be too heavy; try viewport mode or a lower scale factor.", 503);
  if (/ENOSPC|ENOMEM|EMFILE/.test(m)) return new CaptureError("RESOURCES", `The server ran out of resources (${m.match(/ENOSPC|ENOMEM|EMFILE/)![0]}). Try again in a minute.`, 503);
  // Name the real reason; strip stack, call log and server paths.
  const reason = m.split("\n")[0].replace(/(\/[\w.@-]+){2,}/g, "…").slice(0, 160);
  return new CaptureError("UNKNOWN", `The screenshot couldn't be completed: ${reason}`, 500);
}

// Sandboxed pages (e.g. a CSP "sandbox" header) never run page timers, so in-page waits are also bounded here.
async function within(step: Promise<unknown>, ms: number) {
  let t: NodeJS.Timeout | undefined;
  await Promise.race([step.catch(() => {}), new Promise<void>((r) => { t = setTimeout(r, ms); })]);
  clearTimeout(t);
}

async function dismissCookies(page: Page) {
  await page.addStyleTag({ content: COOKIE_CSS }).catch(() => {});
  await page.evaluate(() => {
    const re = /^(accept( all)?( cookies)?|allow( all)?( cookies)?|i agree|agree|got it|ok|okay|accept & continue)$/i;
    const roots = document.querySelectorAll('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[role="dialog"]');
    for (const r of Array.from(roots)) {
      const btn = Array.from(r.querySelectorAll<HTMLElement>('button,a,[role="button"]')).find((b) => re.test((b.innerText || "").trim()));
      if (btn) { btn.click(); break; }
    }
  }).catch(() => {});
  await page.waitForTimeout(350);
}

async function loadLazyContent(page: Page, maxMs: number, maxY: number) {
  await page.evaluate(async ({ budget, limit }) => {
    const eager = () => document.querySelectorAll("img[loading=lazy], iframe[loading=lazy]").forEach((i) => i.setAttribute("loading", "eager"));
    const t0 = Date.now(), step = Math.max(400, Math.floor(innerHeight * 0.9));
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    eager();
    // scrollHeight is re-read each step, so content appended while scrolling is visited too (up to the capture cap).
    for (let y = 0; y < document.documentElement.scrollHeight && y < limit && Date.now() - t0 < budget; y += step) {
      scrollTo({ top: y, behavior: "instant" }); await sleep(90);
    }
    eager();
    await sleep(250);
    scrollTo({ top: 0, behavior: "instant" }); await sleep(250);
  }, { budget: maxMs, limit: maxY }).catch(() => {});
}

async function waitForImages(page: Page, ms: number) {
  await page.evaluate(async (limit) => {
    const pending = Array.from(document.images).filter((i) => !i.complete);
    await Promise.race([
      Promise.all(pending.map((i) => new Promise((r) => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }))),
      new Promise((r) => setTimeout(r, limit)),
    ]);
  }, ms).catch(() => {});
}

async function adjustFixed(page: Page, mode: "static" | "hide") {
  await page.evaluate((m) => {
    scrollTo(0, 0);
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const p = getComputedStyle(el).position;
      if (p !== "fixed" && p !== "sticky") continue;
      if (m === "hide") el.style.setProperty("visibility", "hidden", "important");
      else el.style.setProperty("position", p === "fixed" ? "absolute" : "relative", "important");
    }
  }, mode).catch(() => {});
}

interface Raster { data: Buffer; width: number; height: number; channels: 4 }

/**
 * Screenshots a tall page in slices and joins the raw pixels. Each slice is clipped from the same unscrolled
 * layout, so fixed headers appear once and there are no seams. Slice heights land on whole device pixels.
 */
async function stitch(page: Page, vw: number, h: number, eff: number, transparent: boolean, tilePx: number, left: () => number, notes: string[]): Promise<Raster> {
  let k = 1;
  while (k < 200 && Math.abs(k * eff - Math.round(k * eff)) > 1e-6) k++;
  const tile = Math.max(k, Math.floor(tilePx / eff / k) * k);
  const H = Math.round(h * eff);
  let data: Buffer | null = null, width = 0, filled = 0;
  for (let y = 0; y < h; y += tile) {
    if (data && left() < 20_000) {
      notes.push(`Time ran short, so only the first ${y.toLocaleString("en-US")} CSS px were captured. Try a 1× scale factor or a smaller width.`);
      break;
    }
    const png = await page.screenshot({ type: "png", fullPage: true, clip: { x: 0, y, width: vw, height: Math.min(tile, h - y) }, omitBackground: transparent, animations: "disabled", timeout: Math.max(5000, Math.min(30_000, left() - 5000)) });
    const part = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (!data) { width = part.info.width; data = Buffer.alloc(width * H * 4); }
    const top = Math.round(y * eff), rows = Math.min(part.info.height, H - top), line = Math.min(width, part.info.width) * 4;
    for (let r = 0; r < rows; r++) part.data.copy(data, (top + r) * width * 4, r * part.info.width * 4, r * part.info.width * 4 + line);
    filled = top + rows;
  }
  return { data: data!.subarray(0, width * filled * 4), width, height: filled, channels: 4 };
}

async function encode(src: Buffer | Raster, format: ImageFormat, quality: number, notes: string[]): Promise<{ buf: Buffer; type: string }> {
  const fits = (b: Buffer) => b.length <= LIMITS.maxOutputBytes;
  const input = () => Buffer.isBuffer(src)
    ? sharp(src, { limitInputPixels: false })
    : sharp(src.data, { raw: { width: src.width, height: src.height, channels: src.channels }, limitInputPixels: false });
  const tooLarge = () => new CaptureError("TOO_LARGE", "This capture is too large to deliver, even after compression. Use JPEG, a lower scale factor or viewport mode.", 413);
  if (format === "png") {
    if (Buffer.isBuffer(src) && fits(src)) return { buf: src, type: "image/png" };
    for (const compressionLevel of [6, 9]) {
      const buf = await input().png({ compressionLevel }).toBuffer();
      if (fits(buf)) return { buf, type: "image/png" };
    }
    throw tooLarge();
  }
  for (let q = quality; q >= 40; q -= 10) {
    const img = input();
    const buf = format === "jpeg"
      ? await img.flatten({ background: "#ffffff" }).jpeg({ quality: q, mozjpeg: (Buffer.isBuffer(src) || src.height < 16_000), chromaSubsampling: q >= 90 ? "4:4:4" : "4:2:0" }).toBuffer()
      : await img.webp({ quality: q, effort: 3 }).toBuffer();
    if (fits(buf)) {
      if (q < quality) notes.push(`Quality was lowered from ${quality} to ${q} to fit the download size limit.`);
      return { buf, type: format === "jpeg" ? "image/jpeg" : "image/webp" };
    }
  }
  throw tooLarge();
}

const CRASHED = /Target (page, context or browser )?(has been )?closed|Target closed|Browser closed|has been disconnected|Page crashed|Target crashed|Protocol error/i;
const RESOURCES = /ERR_INSUFFICIENT_RESOURCES|ENOSPC|ENOMEM|EMFILE|EAGAIN/;
const TRANSIENT_NET = /ERR_(CONNECTION_RESET|CONNECTION_CLOSED|NETWORK_CHANGED|EMPTY_RESPONSE|HTTP2_PROTOCOL_ERROR|QUIC_PROTOCOL_ERROR|SOCKET_NOT_CONNECTED)|Execution context was destroyed/;

let running = 0;

/**
 * Captures one page in a browser of its own. Temporary failures get at most two more attempts, with a growing
 * pause, inside the time budget. One log line per attempt records what the instance looked like.
 */
export async function capture(o: CaptureOptions, signal?: AbortSignal) {
  const t0 = Date.now();
  const host = new URL(o.url).hostname;
  for (let attempt = 1; ; attempt++) {
    let swept = 0, killed = 0;
    // Only when nothing else is running: these leftovers can't belong to a live capture then.
    if (serverless() && running === 0) { killed = killStrays(); swept = sweepTmp(); }
    const log = { host, attempt, mode: o.mode, size: `${o.width}x${o.height}@${o.scale}`, tmpFreeMB: freeTmpMB(), swept, killed };
    const started = Date.now();
    const report = (result: string) => console.log("[wsnap]", JSON.stringify({ ...log, result, ms: Date.now() - started, tmpFreeAfterMB: freeTmpMB(), rssMB: Math.round(process.memoryUsage().rss / 1048576) }));
    running++;
    try {
      const r = await captureAttempt(o, t0, signal, attempt === 1 ? LIMITS.tilePixels : LIMITS.tilePixels / 2);
      report("ok");
      return { ...r, ms: Date.now() - t0 };
    } catch (e) {
      if (signal?.aborted) { report("cancelled"); throw new CaptureError("UNKNOWN", "Capture cancelled.", 499); }
      const raw = e instanceof Error ? e.message : String(e);
      report(e instanceof CaptureError ? e.code : raw.split("\n")[0].slice(0, 200));
      const temporary = !(e instanceof CaptureError) && (RESOURCES.test(raw) || CRASHED.test(raw) || TRANSIENT_NET.test(raw));
      if (attempt >= 3 || !temporary || LIMITS.totalBudgetMs - (Date.now() - t0) < 25_000) throw mapError(e);
    } finally {
      running--;
    }
    await new Promise((r) => setTimeout(r, 750 * 2 ** (attempt - 1)));
  }
}

async function captureAttempt(o: CaptureOptions, t0: number, signal: AbortSignal | undefined, tilePx: number) {
  const left = () => LIMITS.totalBudgetMs - (Date.now() - t0);
  const notes: string[] = [];
  let browser: Browser | undefined;
  let deadline: NodeJS.Timeout | undefined;
  let expired = false;
  let scratch = "";
  const onAbort = () => { if (browser) void close(browser); };
  try {
    scratch = await mkdtemp(join(tmpdir(), "wsnap-"));
    browser = await launch(scratch);
    open.add(browser);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) throw new Error("aborted");
    // page.evaluate() has no timeout of its own; closing the browser ends a page that never responds.
    deadline = setTimeout(() => { expired = true; onAbort(); }, Math.max(1000, left()));
    const mobile = o.device === "mobile" || o.device === "tablet";
    // Browser zoom, viewport size and device scale factor are three independent inputs (see lib/geometry.ts).
    const { vw, vh, eff } = zoomGeometry(o.width, o.height, o.scale, o.zoom);
    // Colour scheme is set on the context, so it is in effect before the first byte of the page is parsed.
    // "auto" emulates the visitor's own preference (Playwright would otherwise always report "light").
    const scheme = o.colorScheme === "auto" ? (o.systemScheme ?? "no-preference") : o.colorScheme;
    const ctx = await browser.newContext({
      viewport: { width: vw, height: vh },
      deviceScaleFactor: eff,
      colorScheme: scheme,
      isMobile: mobile, hasTouch: mobile,
      userAgent: o.userAgent || UA[o.device === "custom" ? "desktop" : o.device],
      serviceWorkers: "block", acceptDownloads: false, locale: "en-US",
    });

    let blockedMain = false;
    await ctx.route("**/*", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      // The page can close while a request is pending; that must never become an unhandled rejection.
      const pass = () => route.continue().catch(() => {});
      if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return pass();
      try {
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new BlockedHostError(u.protocol);
        if (u.port && u.port !== "80" && u.port !== "443") throw new BlockedHostError(u.host);
        await assertPublicHost(u.hostname);
        return pass();
      } catch {
        if (req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame()) blockedMain = true;
        return route.abort("blockedbyclient").catch(() => {});
      }
    });

    const page = await ctx.newPage();
    let resp;
    try {
      resp = await page.goto(o.url, {
        waitUntil: o.waitUntil === "networkidle" ? "load" : o.waitUntil,
        timeout: Math.min(LIMITS.navTimeoutMs, left()),
      });
    } catch (e) {
      if (blockedMain) throw new CaptureError("BLOCKED", "This address (or a redirect from it) points to a private or restricted network and can't be captured.", 400);
      throw e;
    }
    if (blockedMain) throw new CaptureError("BLOCKED", "A redirect led to a private or restricted network, so the capture was stopped.", 400);

    const status = resp?.status() ?? 0;
    if (status === 401) throw new CaptureError("AUTH", "This page requires you to sign in. WSNAP can only capture public pages.", 422);
    if (status === 403 || status === 429 || status === 503) {
      throw new CaptureError("CHALLENGE", `The site refused the request (HTTP ${status}). It may use bot protection or a CAPTCHA or require authentication.`, 422);
    }
    if (status === 404 || status === 410) throw new CaptureError("HTTP", `The page wasn't found (HTTP ${status}). Check the address for typos.`, 422);
    if (status >= 500) throw new CaptureError("HTTP", `The website's server reported an error (HTTP ${status}), so no screenshot was taken. Try again later.`, 422);
    if (status >= 400) throw new CaptureError("HTTP", `The website responded with an error (HTTP ${status}), so no screenshot was taken.`, 422);
    const ctype = resp?.headers()["content-type"] ?? "";
    if (/application\/(pdf|zip|octet-stream)|video\/|audio\//i.test(ctype)) throw new CaptureError("UNSUPPORTED", "This address is a document or media file, not a web page. WSNAP captures rendered web pages only.", 422);

    if (o.waitUntil === "networkidle") await page.waitForLoadState("networkidle", { timeout: Math.min(8000, Math.max(1000, left() - 20_000)) }).catch(() => notes.push("The page never became fully idle; captured after the wait limit."));
    if (o.hideCookieBanners) await within(dismissCookies(page), 3000);
    // Tallest page (CSS px) that the format and memory limits allow at this size.
    const side = o.format === "webp" ? LIMITS.maxWebpSide : LIMITS.maxBitmapSide;
    const cap = Math.floor(Math.min(side / eff, LIMITS.maxPixels / (vw * eff * eff)));
    // Off-screen sections using content-visibility would otherwise be captured blank.
    if (o.mode === "full") await within(page.addStyleTag({ content: "*{content-visibility:visible!important}" }), 3000);
    const lazyMs = Math.min(35_000, Math.max(0, left() - 70_000));
    // Sandboxed documents never fire page timers, so scrolling would only burn the whole budget.
    let timers = false;
    if (o.mode === "full" && o.lazyLoad) await within(page.evaluate(() => new Promise((r) => setTimeout(r, 20))).then(() => { timers = true; }), 2000);
    if (timers) await within(loadLazyContent(page, lazyMs, cap), lazyMs + 2000);
    const imgMs = Math.min(10_000, Math.max(0, left() - 18_000));
    if (timers) await within(waitForImages(page, imgMs), imgMs + 500);
    if (o.mode === "full" && o.fixed !== "keep") await adjustFixed(page, o.fixed);
    if (o.waitForSelector) {
      try { await page.waitForSelector(`css=${o.waitForSelector}`, { state: "visible", timeout: Math.max(1000, Math.min(15_000, left() - 25_000)) }); }
      catch (e) {
        if ((e as Error).name !== "TimeoutError") throw new CaptureError("INVALID_REQUEST", `"${o.waitForSelector}" isn't a valid CSS selector.`, 400);
        notes.push(`Nothing visible matched "${o.waitForSelector}" in time, so the page was captured as it was.`);
      }
    }
    if (o.waitMs > 0) await page.waitForTimeout(Math.min(o.waitMs, Math.max(0, left() - 15_000)));
    await within(page.evaluate(() => (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready), 3000);

    const wall = await page.evaluate(() => {
      const t = (document.title || "").toLowerCase(), body = (document.body?.innerText || "").slice(0, 2000).toLowerCase();
      const short = body.length < 900;
      return /just a moment|attention required|access denied|are you a robot|security check|captcha/.test(t) ||
        (short && /captcha|verify you are (a )?human|checking your browser/.test(body));
    }).catch(() => false);
    if (wall) throw new CaptureError("CHALLENGE", "The site is showing a CAPTCHA or bot-protection page instead of its content, so no screenshot was saved.", 422);

    const probe = await page.evaluate(() => {
      const visible = !!document.body && (document.body.innerText.trim().length > 0 || document.images.length > 0 || !!document.querySelector("canvas,video,svg"));
      let darkAware = !!document.querySelector('meta[name="color-scheme"]');
      const root = document.documentElement;
      if (/dark/i.test(`${root.className} ${root.getAttribute("data-theme")} ${root.getAttribute("data-bs-theme")} ${root.style.colorScheme}`)) darkAware = true;
      const scan = (rules: CSSRuleList): boolean => Array.from(rules).some((r) => {
        const m = (r as CSSMediaRule).media?.mediaText ?? "";
        return /prefers-color-scheme/.test(m) || ("cssRules" in r && scan((r as CSSGroupingRule).cssRules));
      });
      for (const ss of Array.from(document.styleSheets)) {
        try { if (scan(ss.cssRules)) { darkAware = true; break; } } catch { darkAware = true; break; } // cross-origin sheet: can't tell
      }
      return { visible, darkAware };
    }).catch(() => ({ visible: true, darkAware: true }));
    if (!probe.visible) notes.push("The page rendered almost no visible content. It may need JavaScript that was blocked, require a sign-in or reject automated browsers.");
    if (o.colorScheme === "dark" && !probe.darkAware) notes.push("This site doesn't appear to define a dark theme, so Dark mode may have no effect. Sites that only offer a manual theme toggle can't be switched automatically.");

    // Last step before the screenshot, so elements added while waiting are hidden too.
    if (o.hideSelectors) {
      const problems = await page.evaluate((lines) => lines.flatMap((sel) => {
        try {
          const found = document.querySelectorAll<HTMLElement>(sel);
          found.forEach((el) => el.style.setProperty("display", "none", "important"));
          return found.length ? [] : [`No element matched "${sel}".`];
        } catch { return [`"${sel}" isn't a valid CSS selector, so it was skipped.`]; }
      }), o.hideSelectors.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 20));
      notes.push(...problems);
    }
    let image: Buffer | Raster;
    let width: number, height: number;
    let pageHeight: number | null = null;
    const shotTimeout = Math.max(5000, Math.min(45_000, left() - 3000));
    const sized = (png: Buffer) => { width = png.readUInt32BE(16); height = png.readUInt32BE(20); return png; };
    if (o.mode === "full") {
      const pageH = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0));
      pageHeight = pageH;
      const h = Math.max(vh, Math.min(pageH, cap));
      if (pageH > cap) notes.push(`This page is ${pageH.toLocaleString("en-US")} CSS px tall. Only the first ${cap.toLocaleString("en-US")} px fit within the ${o.format === "webp" ? "WebP format" : "size"} limit. ${o.format === "webp" ? "Choose PNG or JPEG for more." : "Use a lower scale factor or a smaller zoom for more."}`);
      if (h * eff <= tilePx) image = sized(await page.screenshot({ type: "png", fullPage: true, clip: { x: 0, y: 0, width: vw, height: h }, omitBackground: o.transparent, animations: "disabled", timeout: shotTimeout }));
      else { image = await stitch(page, vw, h, eff, o.transparent, tilePx, left, notes); ({ width, height } = image); }
    } else {
      if (vw * vh * eff * eff > LIMITS.maxPixels) throw new CaptureError("MEMORY", "That resolution and scale factor is too large. Lower the scale factor.", 413);
      let png = await page.screenshot({ type: "png", omitBackground: o.transparent, animations: "disabled", timeout: shotTimeout });
      const wantH = o.height * o.scale;
      if (png.readUInt32BE(20) > wantH) png = await sharp(png).extract({ left: 0, top: 0, width: Math.min(png.readUInt32BE(16), o.width * o.scale), height: wantH }).png().toBuffer();
      image = sized(png);
    }
    if (o.transparent && o.format !== "png") notes.push("Transparent backgrounds are only supported in PNG; JPEG uses white and WebP keeps transparency.");

    const { buf, type } = await encode(image, o.format, o.quality, notes);
    const title = (await page.title().catch(() => "")).slice(0, 200);
    return { buffer: buf, contentType: type, width: width!, height: height!, notes, ms: Date.now() - t0, finalUrl: page.url(), title, status, pageHeight };
  } catch (e) {
    if (expired) throw new CaptureError("TIMEOUT", "The page took longer than the time limit to render. Try viewport mode, 'DOM ready' wait mode or a shorter extra wait.", 504);
    throw e;
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener("abort", onAbort);
    if (browser) await close(browser);
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
