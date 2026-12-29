// A warm serverless instance keeps /tmp and any surviving processes between requests. Chromium and its libraries
// already take about 200 MB of the 512 MB there, so leftovers from a frozen or crashed capture soon starve the next
// one (net::ERR_INSUFFICIENT_RESOURCES). Everything here runs only while no capture is using the instance.
import { readdirSync, readFileSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LEFTOVER = /^(wsnap-|playwright[-_]|puppeteer_|\.?org\.chromium|\.com\.google|core(\.|$))/;

export const freeTmpMB = () => { try { const s = statfsSync(tmpdir()); return Math.round((s.bavail * s.bsize) / 1048576); } catch { return -1; } };

/** Kills Chromium processes a previous capture failed to close (Linux only). */
export function killStrays(executable = join(tmpdir(), "chromium")): number {
  let killed = 0;
  try {
    for (const pid of readdirSync("/proc")) {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
      try {
        if (readFileSync(`/proc/${pid}/cmdline`, "utf8").split(/[\0 ]/)[0] !== executable) continue;
        process.kill(Number(pid), "SIGKILL"); killed++;
      } catch {} // the process exited or isn't ours
    }
  } catch {}
  return killed;
}

/** Removes leftover browser files; returns how many entries went. */
export function sweepTmp(): number {
  let removed = 0;
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!LEFTOVER.test(name)) continue;
      try { rmSync(join(tmpdir(), name), { recursive: true, force: true }); removed++; } catch {}
    }
  } catch {}
  return removed;
}
