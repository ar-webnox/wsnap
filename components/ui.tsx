"use client";
import type { ReactNode } from "react";

export const inputCls =
  "h-10 w-full rounded-xl border border-line bg-soft/60 px-3 text-sm text-fg placeholder:text-muted/70 outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:opacity-50";
export const btnPrimary =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-accent-solid px-5 text-sm font-semibold text-on-accent shadow-[inset_0_1px_0_rgb(255_255_255/.25)] transition hover:brightness-110 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-panel px-3.5 text-sm font-medium text-fg transition hover:bg-soft active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50";

export function Field({ label, hint, title, children }: { label: string; hint?: string; title?: string; children: ReactNode }) {
  return (
    <label className="block" title={title}>
      <span className="mb-1.5 flex items-baseline justify-between text-[13px] font-medium">{label}{hint && <span className="font-normal text-muted">{hint}</span>}</span>
      {children}
    </label>
  );
}

export function Seg<T extends string | number>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; label: string;
  options: { v: T; label: string; icon?: ReactNode }[];
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-xl border border-line bg-soft p-0.5 md:max-xl:[&_svg]:hidden">
      {options.map((o) => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
          className={`flex h-9 items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition ${value === o.v ? "bg-fg text-bg shadow-sm" : "text-muted hover:text-fg"}`}>
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled, title }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean; title?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-disabled={disabled} disabled={disabled} title={title} onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-4 text-left disabled:cursor-not-allowed disabled:opacity-50">
      <span><span className="block text-[13px] font-medium">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      <span className={`relative h-6 w-10 shrink-0 rounded-full transition ${checked ? "bg-accent-solid" : "bg-line"}`}>
        <span className={`absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3.5">
      <p className="flex items-center gap-2 text-[13px] font-semibold"><span aria-hidden className="h-3 w-0.5 rounded-full bg-accent" />{title}</p>
      {children}
    </div>
  );
}
