"use client";

import { useEffect, useRef, useState } from "react";
import { ClockCounterClockwiseIcon, TrashIcon } from "@phosphor-icons/react";
import { useT } from "@/i18n/LocaleProvider";
import type { TabHistoryEntry } from "@/lib/tabHistory";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });

export default function TabHistoryMenu({
  history,
  onSelect,
  onDelete,
}: {
  history: TabHistoryEntry[];
  onSelect: (entry: TabHistoryEntry) => void;
  onDelete: (id: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Same dismissal pattern as PreferencesMenu/NavMenu: outside click or Escape.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        onClick={() => setOpen((v) => !v)}
        aria-label={t("tabHistory.ariaLabel")}
        aria-expanded={open}
        className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
      >
        <ClockCounterClockwiseIcon size={18} aria-hidden />
      </button>
      {/* Always mounted, so closing can fade out too (faster than the
          open); invisible + pointer-events-none keep it out of reach while
          shut. */}
      {(
        <div className={`absolute right-0 top-full z-10 mt-2 origin-top-right transition-[opacity,scale,visibility,background-color,border-color] ease-[cubic-bezier(0.23,1,0.32,1)] ${open ? "visible opacity-100 duration-150" : "pointer-events-none invisible opacity-0 duration-[120ms] motion-safe:scale-[0.97]"} flex max-h-[min(28rem,60vh)] w-72 flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-lg border border-line bg-background p-1.5 shadow-lg`}>
          {history.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted">{t("tabHistory.empty")}</p>
          ) : (
            history.map((entry) => {
              const title = entry.tab.title ?? t("tab.untitled");
              return (
                // A real <button> can't contain another focusable element
                // (invalid HTML — the delete button below would get hoisted
                // out of it by the browser's parser, breaking both click
                // and focus order), so the row itself is a div acting as a
                // button, with a genuine nested <button> for delete.
                <div
                  key={entry.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelect(entry);
                    setOpen(false);
                  }}
                  onKeyDown={(e) => {
                    // Keys bubbling up from the delete button are its own.
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(entry);
                      setOpen(false);
                    }
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover-fine:text-accent"
                >
                  <div className="min-w-0 flex-1 text-left">
                    <div className="truncate">{title}</div>
                    <div className="text-xs text-muted">{dateFormat.format(entry.importedAt)}</div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      // This row is about to unmount; keep focus somewhere real.
                      buttonRef.current?.focus();
                      onDelete(entry.id);
                    }}
                    aria-label={t("tabHistory.deleteAriaLabel", { title })}
                    className="shrink-0 text-muted transition hover-fine:text-difficulty-dificil active:scale-[0.97] duration-[160ms] ease-out"
                  >
                    <TrashIcon size={16} aria-hidden />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
