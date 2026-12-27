"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Moon, Settings, Sun, Trash2, X, Monitor , Camera, History } from "lucide-react";
import { useTheme, type Theme } from "./theme";
import { ShortcutSettings, useShortcut, useBindings, hint } from "./Shortcuts";
import { Seg, btnGhost } from "./ui";
import { InstallButton } from "./Pwa";

function Logo() {
  return (
    <a href="#top" className="flex items-center gap-2.5 lg:flex-col" aria-label="WSNAP home">
      <img src="/icons/v3/icon.svg" alt="" width={36} height={36} className="size-8 rounded-[9px] ring-1 ring-line lg:size-10" />
      <span className="text-[15px] font-bold tracking-[-0.04em] lg:hidden">WSNAP</span>
    </a>
  );
}

export function Nav() {
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const { keys } = useBindings();
  const toggle = () => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark");
  useShortcut("theme", toggle);
  useShortcut("settings", () => setOpen(true));
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [open]);
  return (
    <header className="rail sticky top-0 z-30 border-b border-line bg-panel/90 backdrop-blur lg:fixed lg:inset-y-0 lg:left-0 lg:w-20 lg:border-b-0 lg:border-r">
      <div className="flex h-14 items-center justify-between px-3 sm:px-6 lg:h-full lg:flex-col lg:px-0 lg:py-4">
        <Logo />
        <nav aria-label="Main" className="flex items-center gap-0.5 lg:w-full lg:flex-1 lg:flex-col lg:gap-1.5 lg:pt-6">
          <a href="#studio" className="navlink max-[419px]:hidden"><Camera className="size-[18px]" /><span className="max-lg:sr-only">Studio</span></a>
          <a href="#recent" className="navlink"><History className="size-[18px]" /><span className="max-lg:sr-only">Recent</span></a>
          <span aria-hidden className="hidden lg:block lg:flex-1" />
          <InstallButton />
          <button className="grid size-10 place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg" aria-label="Toggle theme"
            title={hint("Switch theme", keys.theme)} onClick={toggle}>
            <Sun className="hidden size-[18px] dark:block" /><Moon className="size-[18px] dark:hidden" />
          </button>
          <button className="grid size-10 place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg" aria-label="Settings" onClick={() => setOpen(true)}>
            <Settings className="size-[18px]" />
          </button>
        </nav>
      </div>
      {open && createPortal(
        <div className="fixed inset-0 z-40 grid place-items-end bg-black/50 p-0 sm:place-items-center sm:p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Settings" onClick={(e) => e.stopPropagation()}
            className="rise w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-line bg-panel p-5 shadow-2xl sm:rounded-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold">Settings</h2>
              <button aria-label="Close" className="grid size-9 place-items-center rounded-lg hover:bg-soft" onClick={() => setOpen(false)}><X className="size-4" /></button>
            </div>
            <p className="mb-2 text-[13px] font-medium">Appearance</p>
            <Seg<Theme> label="Theme" value={theme} onChange={setTheme} options={[
              { v: "light", label: "Light", icon: <Sun className="size-3.5" /> },
              { v: "dark", label: "Dark", icon: <Moon className="size-3.5" /> },
              { v: "system", label: "System", icon: <Monitor className="size-3.5" /> },
            ]} />
            <div className="mt-5"><ShortcutSettings /></div>
            <p className="mb-2 mt-5 text-[13px] font-medium">Recent captures</p>
            <p className="mb-3 text-xs text-muted">Captures and settings are stored only in this browser (IndexedDB). Nothing is saved on our servers.</p>
            <button className={btnGhost} onClick={() => { window.dispatchEvent(new Event("wsnap:clear-history")); setOpen(false); }}>
              <Trash2 className="size-4" />Clear history
            </button>
          </div>
        </div>,
        document.body,
      )}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="mt-4 border-t border-line">
      <div className="mx-auto flex max-w-[90rem] flex-col gap-3 px-4 py-8 text-xs text-muted md:flex-row md:items-center md:justify-between sm:px-6">
        <span>© {new Date().getFullYear()} WSNAP. Screenshots are rendered live in a real Chromium browser and never stored.</span>
        <span>Public pages only. Private networks are blocked.</span>
        <span className="shrink-0">Designed &amp; Developed by{" "}
          <a href="https://github.com/ar-webnox" target="_blank" rel="noopener noreferrer" className="inline-block py-1 font-semibold text-fg underline decoration-line underline-offset-4 hover:text-accent hover:decoration-accent">AR WebNox</a>
        </span>
      </div>
    </footer>
  );
}
