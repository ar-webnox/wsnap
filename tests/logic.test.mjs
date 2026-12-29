import test from "node:test";
import assert from "node:assert/strict";
import { validateUrl, parseOptions } from "./validation.ts";
import { isPrivateIp, assertPublicHost, BlockedHostError } from "./ssrf.ts";
import { formatBytes, buildFilename } from "./export.ts";

test("validateUrl accepts and normalizes public URLs", () => {
  assert.equal(validateUrl("example.com").url.href, "https://example.com/");
  assert.equal(validateUrl("  http://example.com/a?b=1 ").ok, true);
  assert.equal(validateUrl("https://example.com:443/x").ok, true);
});
test("validateUrl rejects unsafe or malformed input", () => {
  for (const bad of ["", "   ", "javascript:alert(1)", "file:///etc/passwd", "ftp://example.com", "data:text/html,hi", "chrome://settings",
    "https://user:pw@example.com", "https://example.com:8080", "localhost", "localhost:3000", "http://intranet", "https://" + "a".repeat(2100) + ".com", "http://exa mple.com"]) {
    assert.equal(validateUrl(bad).ok, false, `should reject: ${bad.slice(0, 40)}`);
  }
});
test("URL parser normalizes obfuscated IPs so the SSRF check sees the real address", () => {
  for (const u of ["http://2130706433/", "http://0x7f.1/", "http://127.1/", "http://[::ffff:127.0.0.1]/", "http://0177.0.0.1/"]) {
    const h = new URL(u).hostname;
    assert.equal(isPrivateIp(h.replace(/^\[|\]$/g, "")), true, `${u} -> ${h}`);
  }
});
test("isPrivateIp blocks private, loopback, link-local, metadata and reserved ranges", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fd00:ec2::254", "fe80::1", "::ffff:7f00:1", "::ffff:10.0.0.1", "ff02::1", "2001:db8::1", "64:ff9b::7f00:1"]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "93.184.216.34", "172.32.0.1", "172.15.0.1", "100.63.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});
test("assertPublicHost rejects internal names and literals, allows public literals", async () => {
  for (const h of ["localhost", "LOCALHOST.", "db.internal", "printer.local", "127.0.0.1", "[::1]", "169.254.169.254", "metadata.google.internal"]) {
    await assert.rejects(() => assertPublicHost(h), BlockedHostError, h);
  }
  await assert.doesNotReject(() => assertPublicHost("93.184.216.34"));
});
test("parseOptions clamps values and applies safe defaults", () => {
  const r = parseOptions({ url: "example.com", width: 99999, height: 1, scale: 9, quality: 5, waitMs: 1e9, format: "gif", mode: "x", fixed: "bad", userAgent: "ok\r\nX-Evil: 1" });
  assert.equal(r.ok, true);
  const v = r.value;
  assert.deepEqual([v.width, v.height, v.scale, v.quality, v.waitMs, v.format, v.mode, v.fixed], [3840, 240, 3, 40, 10000, "png", "full", "keep"]);
  assert.equal(/[\r\n]/.test(v.userAgent), false);
  assert.equal(parseOptions({ url: "file:///x" }).ok, false);
  assert.equal(parseOptions(null).ok, false);
});
test("export helpers", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.00 MB");
  const f = buildFilename("https://www.example.com/a", 1440, 900, "full", "jpeg", new Date(2026, 0, 2, 3, 4, 5));
  assert.equal(f, "wsnap_example.com_1440x900_fullpage_20260102-030405.jpg");
  assert.match(buildFilename("My shot.png", 10, 10, "viewport", "png"), /^wsnap_My-shot_10x10_viewport_.*\.png$/);
});

import { planJobs, EXTRA_SIZES } from "./jobs.ts";
import { zoomGeometry } from "./geometry.ts";
const cfg = { url: "", mode: "full", device: "desktop", width: 1440, height: 900, scale: 1, format: "png", quality: 90, waitMs: 1000, waitUntil: "load", lazyLoad: true, hideCookieBanners: true, transparent: false, fixed: "keep", colorScheme: "auto", zoom: 100 };
test("planJobs: one URL + one configuration = exactly 1 job, whatever the other settings are", () => {
  for (const patch of [{}, { zoom: 150 }, { colorScheme: "dark" }, { scale: 3 }, { mode: "viewport" }, { width: 393, height: 852, device: "custom" }, { format: "webp", transparent: true }]) {
    const p = planJobs({ ...cfg, ...patch }, ["example.com"], []);
    assert.equal(p.jobs.length, 1, JSON.stringify(patch)); assert.equal(p.count, 1);
  }
});
test("planJobs: counts only intentionally selected, unique captures", () => {
  assert.equal(planJobs(cfg, ["example.com"], ["tablet"]).count, 2);
  assert.equal(planJobs(cfg, ["example.com"], ["tablet", "tablet", "mobile"]).count, 3);
  assert.equal(planJobs(cfg, ["example.com"], ["desktop"]).count, 1, "desktop extra equals primary 1440x900");
  assert.equal(planJobs({ ...cfg, device: "custom", width: 820, height: 1180 }, ["example.com"], ["tablet"]).count, 2, "custom size identical to tablet extra but desktop-class UA: both kept");
  assert.equal(planJobs({ ...cfg, device: "tablet", width: 820, height: 1180 }, ["example.com"], ["tablet"]).count, 1, "tablet extra identical to tablet primary");
  assert.equal(planJobs(cfg, ["example.com", " EXAMPLE.com ", "https://example.com/", "b.com"], []).count, 2, "URL duplicates collapse");
  const p = planJobs(cfg, ["a.com", "b.com"], ["tablet", "mobile"]);
  assert.equal(p.jobs.length, 6); assert.equal(new Set(p.jobs.map((j) => `${j.url}|${j.width}x${j.height}`)).size, 6, "no duplicate jobs");
  assert.deepEqual(p.jobs.slice(0, 3).map((j) => [j.width, j.height]), [[1440, 900], [820, 1180], [393, 852]], "primary first, extras after");
  assert.ok(p.jobs.every((j) => j.zoom === 100 && j.colorScheme === "auto"), "extras inherit the primary configuration");
});
test("planJobs: limits and invalid lines", () => {
  assert.match(planJobs(cfg, ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"], []).tooMany, /up to 5/);
  assert.match(planJobs(cfg, ["a.com", "b.com", "c.com", "d.com", "e.com"], ["tablet", "mobile"]).tooMany, /limit is 10/);
  const p = planJobs(cfg, ["example.com", "javascript:alert(1)"], []);
  assert.equal(p.jobs.length, 1); assert.equal(p.invalid.length, 1);
  assert.equal(planJobs(cfg, [""], []).count, 1); assert.equal(planJobs(cfg, [""], []).jobs.length, 0);
});
test("zoomGeometry keeps output width exact and CSS viewport = width / zoom", () => {
  assert.deepEqual(zoomGeometry(1440, 900, 1, 100), { vw: 1440, vh: 900, eff: 1 });
  const g = zoomGeometry(1440, 900, 2, 200); assert.deepEqual([g.vw, g.vh, g.eff], [720, 450, 4]);
  for (const z of [25, 33, 50, 60, 70, 75, 80, 90, 110, 125, 137, 150, 175, 200, 300]) for (const w of [393, 1366, 1440, 3840]) {
    const q = zoomGeometry(w, 800, 2, z); assert.ok(Math.abs(q.vw * q.eff - w * 2) < 1e-6); assert.ok(q.vh * q.eff >= 1600 - 1e-6);
  }
  assert.equal(zoomGeometry(1000, 1000, 1, 1).vw, 4000, "zoom clamps to 25%");
});
test("parseOptions: new fields validated", () => {
  const v = parseOptions({ url: "example.com", zoom: 5, colorScheme: "sepia", systemScheme: "dark" }).value;
  assert.deepEqual([v.zoom, v.colorScheme, v.systemScheme], [25, "auto", "dark"]);
  assert.equal(parseOptions({ url: "example.com", zoom: 9999 }).value.zoom, 300);
  assert.equal(parseOptions({ url: "example.com", systemScheme: "x" }).value.systemScheme, undefined);
});

import * as P from "./profiles.ts";
const memory = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const FULL = { waitForSelector: "#app", hideSelectors: ".ad\n#chat", mode: "viewport", device: "custom", width: 3840, height: 2160, scale: 2, format: "webp", quality: 77, waitMs: 2500, waitUntil: "networkidle", userAgent: "UA/1", lazyLoad: false, hideCookieBanners: false, transparent: true, fixed: "hide", colorScheme: "dark", zoom: 125 };

test("profiles: every setting survives save -> serialize -> load", () => {
  const made = P.createProfile([], "  4K   Website Capture ", FULL, ["mobile", "tablet", "mobile", "bogus"]);
  const store = memory(); assert.ok(P.saveProfiles(store, made.list));
  const [p] = P.loadProfiles(store).profiles;
  assert.equal(p.name, "4K Website Capture");
  assert.deepEqual(p.settings, FULL); assert.deepEqual(p.extras, ["mobile:393x852", "tablet:820x1180"]);
  assert.ok(!("url" in p.settings) && !("systemScheme" in p.settings));
});
test("profiles: names are validated; duplicate, rename, overwrite, delete behave", () => {
  let list = P.createProfile([], "Mobile Preview", FULL, []).list;
  assert.equal(P.createProfile(list, "mobile preview", FULL, []), null, "case-insensitive clash");
  assert.equal(P.createProfile(list, "   ", FULL, []), null);
  const d = P.duplicateProfile(list, list[0].id); list = d.list;
  assert.equal(d.profile.name, "Mobile Preview copy"); assert.equal(P.duplicateProfile(list, list[0].id).profile.name, "Mobile Preview copy 2");
  assert.equal(P.renameProfile(list, d.profile.id, "MOBILE PREVIEW"), null);
  list = P.renameProfile(list, d.profile.id, "Other"); assert.equal(list[1].name, "Other");
  list = P.overwriteProfile(list, d.profile.id, { ...FULL, zoom: 80 }, ["tablet"]);
  assert.equal(list[1].settings.zoom, 80); assert.equal(list[0].settings.zoom, 125, "other profiles untouched");
  assert.equal(P.removeProfile(list, list[0].id).length, 1);
  let many = []; for (let i = 0; i < 40; i++) many = P.createProfile(many, `p${i}`, FULL, [])?.list ?? many;
  assert.equal(many.length, P.MAX_PROFILES);
});
test("profiles: outdated, invalid, corrupt and future data are handled safely", () => {
  const old = P.loadProfiles(memory({ [P.PROFILE_KEY]: JSON.stringify({ version: 1, profiles: [{ name: "Old", settings: { width: "x", zoom: 9999, colorScheme: "sepia", junk: 1 } }, { name: "", settings: {} }, null, { name: "NoSettings" }] }) }));
  assert.equal(old.profiles.length, 1);
  const s = old.profiles[0].settings;
  assert.deepEqual([s.width, s.zoom, s.colorScheme, s.mode, s.fixed, "junk" in s], [1920, 300, "auto", "full", "keep", false]);
  const bad = memory({ [P.PROFILE_KEY]: "{oops" }); const r = P.loadProfiles(bad);
  assert.equal(r.profiles.length, 0); assert.equal(bad.m.get(P.BACKUP_KEY), "{oops"); assert.match(r.note, /backup/);
  const future = memory({ [P.PROFILE_KEY]: '{"version":9,"profiles":[]}' }); const f = P.loadProfiles(future);
  assert.ok(f.readOnly); assert.equal(future.m.get(P.PROFILE_KEY), '{"version":9,"profiles":[]}', "not overwritten");
  assert.ok(P.loadProfiles({ getItem() { throw new Error("blocked"); }, setItem() {}, removeItem() {} }).readOnly);
});
test("profiles: legacy Presets are migrated once; import merges with clash handling", () => {
  const store = memory({ [P.LEGACY_KEY]: JSON.stringify([{ name: "Full HD Desktop", s: { width: 1920, height: 1080, mode: "viewport" } }]) });
  const first = P.loadProfiles(store);
  assert.deepEqual([first.profiles[0].name, first.profiles[0].settings.width, store.m.has(P.LEGACY_KEY), store.m.has(P.PROFILE_KEY)], ["Full HD Desktop", 1920, false, true]);
  const r = P.importProfiles(first.profiles, P.serialize(first.profiles));
  assert.equal(r.added, 1); assert.equal(r.list[1].name, "Full HD Desktop (2)"); assert.notEqual(r.list[0].id, r.list[1].id);
  assert.equal(P.importProfiles([], "not json"), null);
  assert.equal(P.fingerprint(FULL, ["mobile", "tablet"]), P.fingerprint({ ...FULL }, ["tablet", "mobile"]));
  assert.notEqual(P.fingerprint(FULL, []), P.fingerprint({ ...FULL, zoom: 110 }, []));
});

test("shortcuts: defaults are unique, allowed and clash-proof", async () => {
  const S = await import("./shortcuts.ts");
  const d = S.resolve({}); const v = Object.values(d);
  assert.equal(new Set(v).size, v.length);
  assert.ok(v.every((c) => c && !S.isReserved(c)));
  assert.equal(S.comboOf({ key: "Enter", metaKey: true }), "mod+enter");
  assert.equal(S.comboOf({ key: "?", shiftKey: true }), "?");
  const o = S.resolve({ theme: "d", reset: "" });
  assert.equal(o.theme, "d"); assert.equal(o.download, ""); assert.equal(o.reset, "");
  assert.equal(S.conflictOf(d, "theme", "d").id, "download");
  assert.equal(S.formatCombo("+"), "+");
});

test("sizes: built-ins are protected and library data is sanitized", async () => {
  const S = await import("./sizes.ts");
  assert.equal(S.BUILTIN.length, 12);
  assert.throws(() => { "use strict"; S.BUILTIN[0].w = 1; });
  for (const z of S.BUILTIN) assert.ok(S.validSize(z.w, z.h), z.name);
  const lib = S.sanitizeLibrary({ custom: [{ id: "builtin:desktop:1x1", name: "x", w: 500, h: 500, group: "desktop" }, { id: "a", name: "Bad", w: 0, h: 5, group: "desktop" }, { id: "b", name: "Ok", w: 500, h: 500, group: "mobile" }], favorites: ["b"], hidden: ["b", S.BUILTIN[0].id] });
  assert.deepEqual([lib.custom.map((c) => c.id), lib.hidden], [["b"], [S.BUILTIN[0].id]]);
  assert.equal(S.sizesIn(lib, "mobile")[0].id, "b");
  assert.equal(S.sizesIn(lib, "desktop").length, 4);
});

test("aspect ratios: locked sizes keep their shape inside the limits", async () => {
  const S = await import("./sizes.ts");
  assert.deepEqual(S.lockedSize(16, 9, "w", 1920), { width: 1920, height: 1080 });
  assert.deepEqual(S.lockedSize(16, 9, "h", 720), { width: 1280, height: 720 });
  for (const [a, b] of S.RATIOS) for (const v of [0, 1, 777, 99999]) for (const side of ["w", "h"]) {
    const d = S.lockedSize(a, b, side, v);
    assert.ok(S.validSize(d.width, d.height) && Math.abs(d.width * b / a - d.height) <= 1, `${a}:${b} ${side}=${v}`);
  }
  assert.equal(S.lockedSize(100, 1, "w", 1000), null);
  assert.equal(S.lockedSize(0, 1, "w", 1000), null);
  assert.equal(S.ratioLabel(1366, 768), "16:9");
});
