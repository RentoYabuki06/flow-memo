"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { navigate } from "@/lib/route";

const PATHS = {
  menu: "M4 7h16M4 12h16M4 17h16",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  tag: "M9 4 7 20M17 4l-2 16M4.5 9h16M3.5 15h16",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  quote: "M5 17c2.5-1 4-3 4-6V7H4v5h3M15 17c2.5-1 4-3 4-6V7h-5v5h3",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9h.01",
  expand: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
  shrink: "M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6",
  close: "M6 6l12 12M18 6 6 18",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  notes: "M5 4h14v16H5zM8.5 9h7M8.5 13h7M8.5 17h4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3.5V7M16 3.5V7",
  shuffle: "M4 7h3l10 10h3M4 17h3l3-3M14 10l3-3h3M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5",
  question: "M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 18h.01",
  untagged: "M5 12h14",
  chart: "M5 20V11M12 20V5M19 20v-6",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  gear: "M4 7h10M18 7h2M4 17h2M10 17h10M16 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM8 19.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z",
  left: "M14.5 6l-6 6 6 6",
  right: "M9.5 6l6 6-6 6",
  down: "M6 9.5l6 6 6-6",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 2.6 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d={PATHS[name]} />
    </svg>
  );
}

type BtnProps = React.ComponentProps<"button">;

export function IconButton({ icon, label, className = "", size, ...p }: BtnProps & { icon: IconName; label: string; size?: number }) {
  return (
    <button type="button" aria-label={label} title={label} className={`inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-sub hover:bg-hover hover:text-ink disabled:opacity-40 ${className}`} {...p}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function Button({ kind = "plain", className = "", ...p }: BtnProps & { kind?: "plain" | "primary" | "danger" }) {
  const look = {
    plain: "border border-line bg-card text-ink hover:bg-hover",
    primary: "bg-green text-white hover:brightness-110",
    danger: "border border-line bg-card text-danger hover:bg-hover",
  }[kind];
  return <button type="button" className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-medium disabled:opacity-45 ${look} ${className}`} {...p} />;
}

/** #/ 以降への内部リンク。新しいタブで開く操作はブラウザーに任せる。 */
export function Link({ to, onNavigate, ...p }: React.ComponentProps<"a"> & { to: string; onNavigate?: () => void }) {
  return (
    <a
      href={`#/${to}`}
      {...p}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        navigate(to);
        onNavigate?.();
      }}
    />
  );
}

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`m-auto max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-line bg-card p-0 ${wide ? "max-w-3xl" : "max-w-md"}`}
    >
      <div className="p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">{title}</h2>
          <IconButton icon="close" label="閉じる" className="-my-2 -mr-2" onClick={onClose} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ title, children, action, onConfirm, onClose }: { title: string; children: ReactNode; action: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-sm leading-relaxed">{children}</div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose} autoFocus>やめる</Button>
        <Button kind="danger" onClick={() => { onConfirm(); onClose(); }}>{action}</Button>
      </div>
    </Modal>
  );
}

export type MenuItem = { label: string; run: () => void; danger?: boolean };

export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    const list = [...root.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      button.current?.focus();
    } else if (e.key === "ArrowDown") list[(at + 1) % list.length]?.focus();
    else if (e.key === "ArrowUp") list[(at - 1 + list.length) % list.length]?.focus();
    else return;
    e.preventDefault();
  };
  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <button ref={button} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex size-11 items-center justify-center rounded-lg text-sub hover:bg-hover hover:text-ink">
        <Icon name="more" />
      </button>
      {open && (
        <div role="menu" className="absolute top-11 right-0 z-20 w-52 rounded-lg border border-line bg-card py-1 shadow-lg">
          {items.map((it) => (
            <button key={it.label} role="menuitem" type="button" onClick={() => { setOpen(false); it.run(); }} className={`flex min-h-11 w-full items-center px-4 text-left text-sm hover:bg-hover focus-visible:bg-hover ${it.danger ? "text-danger" : ""}`}>
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line bg-card p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={`min-h-10 rounded-md px-3 text-sm ${v === value ? "bg-green-soft font-medium text-green-ink" : "text-sub hover:text-ink"}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-10 text-center text-sm leading-relaxed text-sub">{children}</p>;
}

export const field = "min-h-11 w-full rounded-lg border border-line bg-card px-3 text-base";
