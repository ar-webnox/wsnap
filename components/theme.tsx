"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";

export type Theme = "light" | "dark" | "system";
const Ctx = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: "dark", setTheme: () => {} });
export const useTheme = () => useContext(Ctx);

function apply(t: Theme) {
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.add("theme-switching");
  root.classList.toggle("dark", dark);
  const bg = getComputedStyle(root).getPropertyValue("--bg").trim(); // also forces the restyle
  if (bg) document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bg));
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
}

const read = (): Theme => { try { return (localStorage.getItem("wsnap:theme") as Theme) || "dark"; } catch { return "dark"; } };

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, set] = useState<Theme>("dark");
  useEffect(() => {
    const sync = () => { const t = read(); set(t); apply(t); };
    const onStorage = (e: StorageEvent) => (e.key === "wsnap:theme" || e.key === null) && sync();
    const os = matchMedia("(prefers-color-scheme: dark)");
    const onOs = () => read() === "system" && apply("system");
    sync();
    addEventListener("storage", onStorage); os.addEventListener("change", onOs);
    return () => { removeEventListener("storage", onStorage); os.removeEventListener("change", onOs); };
  }, []);
  const setTheme = useCallback((t: Theme) => {
    set(t); apply(t);
    try { localStorage.setItem("wsnap:theme", t); } catch {}
  }, []);
  return <Ctx.Provider value={{ theme, setTheme }}>{children}</Ctx.Provider>;
}
