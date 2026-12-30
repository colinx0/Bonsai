import { WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
      className={`m-auto max-h-[90dvh] w-[calc(100vw-2rem)] overflow-y-auto rounded-panel border border-line bg-soil p-0 text-ink backdrop:bg-black/65 ${wide ? "max-w-3xl" : "max-w-lg"}`}
    >
      <div className="p-5 sm:p-7">
        <div className="mb-5 flex items-start justify-between gap-4">
          <h2 className="text-2xl font-semibold">{title}</h2>
          <button type="button" className="icon-btn -mr-2 -mt-2" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Problem({ error, children }: { error: unknown; children?: ReactNode }) {
  if (!error) return null;
  return (
    <div role="alert" className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-ctl border border-bad/40 bg-bad/10 px-3.5 py-3 text-[15px] text-bad">
      <WarningCircle size={20} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">{error instanceof Error ? error.message : String(error)}</span>
      {children}
    </div>
  );
}

/** A bubble that keeps filling and emptying: Bonsai's sign that work is going on. */
export function Growing({ label, hue = 130 }: { label: string; hue?: number }) {
  return (
    <div role="status" className="flex flex-col items-center gap-5 py-20 text-center">
      <svg viewBox="0 0 80 80" className="size-20" aria-hidden>
        <circle cx="40" cy="40" r="38" fill="var(--color-stone)" stroke="var(--color-ink)" strokeWidth="1.5" />
        <circle cx="40" cy="40" r="36" fill={`oklch(0.86 0.085 ${hue})`} className="growing" />
      </svg>
      <p className="text-dim">{label}</p>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[15px] font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-dim">{hint}</span>}
    </label>
  );
}

export function TypePicker({ value, onChange }: { value: "exam" | "skill"; onChange: (v: "exam" | "skill") => void }) {
  const opts = [
    { v: "exam" as const, name: "Exam Prep" },
    { v: "skill" as const, name: "Skill Acquisition" },
  ];
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="mb-1.5 text-[15px] font-medium">What are you here for?</legend>
      {opts.map((o) => (
        <label key={o.v} className={`press cursor-pointer rounded-ctl border px-4 py-3 has-focus-visible:outline-2 has-focus-visible:outline-leaf ${value === o.v ? "border-leaf bg-leaf/10" : "border-line hover:bg-stone"}`}>
          <input type="radio" name="ptype" className="sr-only" checked={value === o.v} onChange={() => onChange(o.v)} />
          <span className="block font-medium">{o.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
