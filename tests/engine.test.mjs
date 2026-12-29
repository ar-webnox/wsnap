import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import sharp from "sharp";
import { capture, mapError, CaptureError, discardBrowser } from "./capture.ts";
import { ZOOM_PRESETS } from "./types.ts";

const pages = {
  "/scheme": `<!doctype html><title>Scheme</title><style>html,body{margin:0;height:100%;background:#fff}@media(prefers-color-scheme:dark){html,body{background:#101010}}</style><p>hello</p>`,
  "/nodark": `<!doctype html><title>NoDark</title><style>html,body{margin:0;height:100%;background:#fff}</style><p>hello</p>`,
  "/resp": `<!doctype html><title>Resp</title><style>html,body{margin:0;height:100%;background:#00f}@media(max-width:800px){html,body{background:#f00}}</style><p>x</p>`,
  "/tall": `<!doctype html><title>Tall</title><style>body{margin:0}div{height:5000px;background:linear-gradient(#0a0,#a00)}</style><div></div>`,
  "/blank": `<!doctype html><title>Blank</title>`,
};
let server, base;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/pdf") { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF-1.4"); }
    if (req.url === "/gone") { res.writeHead(404, { "content-type": "text/html" }); return res.end("nope"); }
    const p = pages[req.url];
    res.writeHead(p ? 200 : 404, { "content-type": "text/html" }); res.end(p ?? "nf");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await discardBrowser(); });

const base0 = { mode: "viewport", device: "desktop", width: 800, height: 500, scale: 1, format: "png", quality: 90, waitMs: 0, waitUntil: "load",
  lazyLoad: false, hideCookieBanners: false, transparent: false, fixed: "keep", colorScheme: "auto", zoom: 100 };
const shot = (path, o = {}) => capture({ ...base0, url: base + path, ...o });
async function px(buf, x = 5, y = 5) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]];
}
const dark = ([r, g, b]) => r < 60 && g < 60 && b < 60, light = ([r, g, b]) => r > 230 && g > 230 && b > 230;

test("color scheme: auto follows the visitor's system preference, light/dark force it; same in full-page and viewport", async () => {
  for (const mode of ["viewport", "full"]) {
    const t = (o) => shot("/scheme", { mode, ...o }).then((r) => px(r.buffer));
    assert.ok(dark(await t({ colorScheme: "auto", systemScheme: "dark" })), `${mode} auto+dark system`);
    assert.ok(light(await t({ colorScheme: "auto", systemScheme: "light" })), `${mode} auto+light system`);
    assert.ok(light(await t({ colorScheme: "auto" })), `${mode} auto, no hint`);
    assert.ok(light(await t({ colorScheme: "light", systemScheme: "dark" })), `${mode} light overrides dark system`);
    assert.ok(dark(await t({ colorScheme: "dark", systemScheme: "light" })), `${mode} dark overrides light system`);
  }
});
test("dark mode on a site without a dark theme: page stays light and the user is told", async () => {
  const r = await shot("/nodark", { colorScheme: "dark" });
  assert.ok(light(await px(r.buffer)));
  assert.ok(r.notes.some((n) => /dark theme/i.test(n)));
  assert.ok(!(await shot("/scheme", { colorScheme: "dark" })).notes.some((n) => /dark theme/i.test(n)));
});
test("zoom changes layout (CSS viewport) but keeps output size; scale changes pixels but not layout", async () => {
  const w = 1440;
  const a = await shot("/resp", { width: w, height: 600, zoom: 100 }); assert.deepEqual([a.width, a.height], [1440, 600]); assert.ok(!dark(await px(a.buffer)) && (await px(a.buffer))[2] > 200, "100% -> wide layout (blue)");
  const b = await shot("/resp", { width: w, height: 600, zoom: 200 }); assert.deepEqual([b.width, b.height], [1440, 600]); assert.ok((await px(b.buffer))[0] > 200, "200% -> 720px CSS viewport (red)");
  const c = await shot("/resp", { width: w, height: 600, zoom: 50 }); assert.deepEqual([c.width, c.height], [1440, 600]); assert.ok((await px(c.buffer))[2] > 200, "50% -> wide layout (blue)");
  const d = await shot("/resp", { width: w, height: 600, zoom: 100, scale: 2 }); assert.deepEqual([d.width, d.height], [2880, 1200]); assert.ok((await px(d.buffer))[2] > 200, "scale 2 does not change layout");
  const e = await shot("/resp", { width: w, height: 600, zoom: 200, scale: 2 }); assert.deepEqual([e.width, e.height], [2880, 1200]); assert.ok((await px(e.buffer))[0] > 200, "zoom 200 + scale 2: layout red, pixels 2x");
});
test("every zoom preset and custom zooms produce exact output widths in both modes", async () => {
  for (const zoom of [...ZOOM_PRESETS, 33, 137, 300]) {
    for (const [width, scale] of [[1440, 1], [1366, 2], [393, 3]]) {
      for (const mode of ["viewport", "full"]) {
        const r = await shot("/tall", { mode, width, height: 800, scale, zoom });
        assert.equal(r.width, width * scale, `zoom ${zoom} ${mode} ${width}@${scale}x width`);
        if (mode === "viewport") assert.equal(r.height, 800 * scale, `zoom ${zoom} viewport height`);
        else assert.ok(r.height >= 1, "full height");
      }
    }
  }
});
test("full page captures the whole document at 100% zoom", async () => {
  const r = await shot("/tall", { mode: "full", width: 800, height: 500 });
  assert.deepEqual([r.width, r.height], [800, 5000]); assert.equal(r.pageHeight, 5000);
});
test("viewport mode captures exactly the viewport", async () => {
  const r = await shot("/tall", { mode: "viewport", width: 800, height: 500 });
  assert.deepEqual([r.width, r.height], [800, 500]);
});
test("metadata, formats", async () => {
  const r = await shot("/scheme", { format: "webp" });
  assert.equal(r.contentType, "image/webp"); assert.equal(r.title, "Scheme"); assert.equal(r.status, 200); assert.match(r.finalUrl, /\/scheme$/);
  assert.equal((await shot("/scheme", { format: "jpeg" })).contentType, "image/jpeg");
});
test("unsupported / failing pages give specific errors and never an image", async () => {
  await assert.rejects(() => shot("/pdf"), (e) => e instanceof CaptureError && e.code === "UNSUPPORTED");
  await assert.rejects(() => shot("/gone"), (e) => e instanceof CaptureError && e.code === "HTTP" && /wasn't found/.test(e.message));
  assert.ok((await shot("/blank")).notes.some((n) => /almost no visible content/.test(n)));
});
test("navigation timeout is reported as TIMEOUT", async () => {
  const slow = http.createServer(() => {}); await new Promise((r) => slow.listen(0, "127.0.0.1", r));
  slow.unref();
  await assert.rejects(() => capture({ ...base0, url: `http://127.0.0.1:${slow.address().port}/`, waitUntil: "domcontentloaded" }), (e) => e.code === "TIMEOUT");
  slow.closeAllConnections?.(); slow.close();
});

test("sandboxed page (no page timers) still captures in full-page mode", async () => {
  const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html", "content-security-policy": "sandbox" }); res.end("<body style='height:2000px'>sandboxed</body>"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const r = await capture({ ...base0, mode: "full", lazyLoad: true, hideCookieBanners: true, url: `http://127.0.0.1:${srv.address().port}/` });
    assert.equal(r.height, 2016);
    assert.ok(r.ms < 25_000);
  } finally { srv.close(); }
});

test("serverless Chromium: consecutive captures all succeed", { skip: process.platform !== "linux" || process.arch !== "x64" }, async () => {
  const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<body>hello</body>"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const saved = { ...process.env };
  Object.assign(process.env, { VERCEL: "1", AWS_LAMBDA_JS_RUNTIME: "nodejs22.x" });
  try {
    for (let i = 0; i < 6; i++) {
      const r = await capture({ ...base0, mode: i % 2 ? "full" : "viewport", url: `http://127.0.0.1:${srv.address().port}/` });
      assert.equal(r.width, 800);
    }
  } finally { restoreEnv(saved); srv.close(); }
});

// Each 100px band encodes its own index in its colour, so a gap, repeat or shift anywhere is detectable.
for (const [label, env, opts] of [
  ["1x", {}, { scale: 1, zoom: 100 }],
  ["1.25x zoom, serverless Chromium", { VERCEL: "1", AWS_LAMBDA_JS_RUNTIME: "nodejs22.x" }, { scale: 1, zoom: 125 }],
]) test(`tiled full page (${label}): exact stitching far beyond one surface`, { skip: env.VERCEL && (process.platform !== "linux" || process.arch !== "x64") }, async () => {
  const bands = 300;
  const html = `<body style="margin:0"><div style="position:fixed;top:0;left:0;width:40px;height:20px;background:#fff"></div>` +
    Array.from({ length: bands }, (_, i) => `<div style="height:100px;background:rgb(${i % 256},${Math.floor(i / 256) * 40},128)"></div>`).join("");
  const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const saved = { ...process.env }; Object.assign(process.env, env);
  try {
    const r = await capture({ ...base0, ...opts, mode: "full", format: "png", fixed: "keep", url: `http://127.0.0.1:${srv.address().port}/` });
    const eff = opts.zoom / 100;
    assert.ok(Math.abs(r.height - bands * 100 * eff) <= 2, `height ${r.height}`);
    const { data, info } = await sharp(r.buffer).raw().toBuffer({ resolveWithObject: true });
    for (let i = 1; i < bands; i++) {
      const at = (Math.floor((i * 100 + 50) * eff) * info.width + Math.floor(info.width / 2)) * info.channels;
      assert.deepEqual([data[at], data[at + 1]], [i % 256, Math.floor(i / 256) * 40], `band ${i}`);
    }
    for (let y = 100; y < r.height; y += 97) assert.notEqual(data[(y * info.width + 10) * info.channels + 2], 255, `fixed header repeated at ${y}`);
  } finally { restoreEnv(saved); srv.close(); }
});

test("very tall page: WebP stops at its format limit with a note; JPEG keeps the full height", async () => {
  const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<body style='margin:0;height:20000px;background:#456'>x"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${srv.address().port}/`;
    const w = await capture({ ...base0, mode: "full", format: "webp", url });
    assert.equal(w.height, 16383); assert.ok(w.notes.some((n) => /WebP format limit/.test(n)));
    const j = await capture({ ...base0, mode: "full", format: "jpeg", url });
    assert.equal(j.height, 20000); assert.equal((await sharp(j.buffer).metadata()).height, 20000);
  } finally { srv.close(); }
});

test("every emulation setting reaches the page: size, zoom, scale, touch, user-agent, color scheme", async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith("/r?")) { seen.push({ ...Object.fromEntries(new URL(req.url, "http://x").searchParams), ua: req.headers["user-agent"] }); return res.end(); }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(`<meta name="viewport" content="width=device-width"><body>x<script>fetch("/r?w="+innerWidth+"&h="+innerHeight+"&d="+devicePixelRatio+"&t="+navigator.maxTouchPoints+"&s="+matchMedia("(prefers-color-scheme: dark)").matches)</script>`);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const run = async (o) => { seen.length = 0; const r = await capture({ ...base0, mode: "viewport", waitMs: 500, url, ...o }); return { r, p: seen[0] }; };
  try {
    let { r, p } = await run({ device: "desktop", width: 1920, height: 1080, scale: 2, zoom: 125, colorScheme: "dark" });
    assert.deepEqual([p.w, p.h, p.d, p.t, p.s, r.width, r.height], ["1536", "864", "2.5", "0", "true", 3840, 2160]);
    ({ r, p } = await run({ device: "mobile", width: 390, height: 844, scale: 1, zoom: 100, colorScheme: "light" }));
    assert.deepEqual([p.w, p.s, r.width, r.height], ["390", "false", 390, 844]); assert.ok(+p.t > 0 && /Android/.test(p.ua));
    ({ p } = await run({ device: "tablet", width: 768, height: 1024 })); assert.match(p.ua, /iPad/);
    ({ p } = await run({ device: "desktop", userAgent: "WSNAP-test-agent" })); assert.equal(p.ua, "WSNAP-test-agent");
  } finally { srv.close(); }
});

test("wait for selector and hide selectors change what is captured and explain failures", async () => {
  const srv = http.createServer((_, res) => { res.writeHead(200, { "content-type": "text/html" });
    res.end(`<body style="margin:0;background:#fff"><div id="ad" style="height:300px;background:#f00"></div><script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",'<div id="late" style="height:200px;background:#00f"></div>'),2500)</script>`); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const top = async (r) => [...(await sharp(r.buffer).raw().toBuffer()).subarray(0, 3)];
  try {
    const r = await capture({ ...base0, mode: "viewport", waitMs: 0, url, waitForSelector: "#late", hideSelectors: "#ad\n.nothing\n<<" });
    assert.deepEqual(await top(r), [0, 0, 255]);
    assert.ok(r.notes.some((n) => /No element matched ".nothing"/.test(n)) && r.notes.some((n) => /isn't a valid CSS selector/.test(n)));
    await assert.rejects(() => capture({ ...base0, mode: "viewport", url, waitForSelector: ">>>" }), (e) => e.code === "INVALID_REQUEST");
  } finally { srv.close(); }
});

test("leftovers from a frozen capture are cleared, so the next capture has room", { skip: process.platform !== "linux" || process.arch !== "x64" }, async () => {
  const { mkdirSync, writeFileSync, existsSync, mkdtempSync, rmSync, copyFileSync } = await import("node:fs");
  const { spawn } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { killStrays, sweepTmp } = await import("./resources.ts");
  const saved = { ...process.env };
  const dir = mkdtempSync(`${tmpdir()}/sweeptest-`);
  process.env.TMPDIR = dir;
  try {
    for (const n of ["playwright_chromiumdev_profile-x", "wsnap-y", ".org.chromium.Chromium.z"]) { mkdirSync(`${dir}/${n}`); writeFileSync(`${dir}/${n}/junk`, "x".repeat(1000)); }
    writeFileSync(`${dir}/keep.txt`, "x");
    copyFileSync("/bin/sleep", `${dir}/chromium`); const { chmodSync } = await import("node:fs"); chmodSync(`${dir}/chromium`, 0o755);
    const orphan = spawn(`${dir}/chromium`, ["60"]);
    const exited = new Promise((r) => orphan.on("exit", r));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(killStrays(), 1); await exited;
    assert.equal(sweepTmp(), 3);
    assert.ok(existsSync(`${dir}/keep.txt`) && existsSync(`${dir}/chromium`), "unrelated files and the browser itself stay");
  } finally { restoreEnv(saved); rmSync(dir, { recursive: true, force: true }); }
});

test("resource errors are reported as such, not as an unreachable website", () => {
  const e = mapError(new Error("page.goto: net::ERR_INSUFFICIENT_RESOURCES at https://example.com/"));
  assert.equal(e.code, "RESOURCES");
  assert.equal(mapError(new Error("page.goto: net::ERR_NAME_NOT_RESOLVED at x")).code !== "RESOURCES", true);
});

// Edit process.env in place: replacing the object would detach it from os.tmpdir() for later tests.
function restoreEnv(saved) {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
}
