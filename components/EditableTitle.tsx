"use client";

import { useState } from "react";
import { PencilSimpleIcon } from "@phosphor-icons/react";

/**
 * The tab's title, renamed in place: the whole title is the click target, a
 * pen shows on hover (always, on touch screens), and it turns into a field
 * with the same type. Enter or leaving the field keeps the name, Escape
 * drops it; an empty name goes back to the placeholder ("Tablatura sin
 * título").
 */
export default function EditableTitle({
  title,
  placeholder,
  editLabel,
  onRename,
}: {
  title?: string;
  placeholder: string;
  /** "Editar título": the button's spoken name and the field's label. */
  editLabel: string;
  onRename: (title: string | undefined) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const type = "text-2xl font-semibold leading-tight";

  function commit() {
    if (draft === null) return;
    const next = draft.trim() || undefined;
    setDraft(null);
    if (next !== title) onRename(next);
  }

  if (draft !== null) {
    return (
      <input
        autoFocus
        value={draft}
        placeholder={placeholder}
        aria-label={editLabel}
        maxLength={120}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
        className={`${type} -mx-1.5 w-full rounded-lg border border-accent bg-background px-1.5 outline-none`}
      />
    );
  }

  return (
    <h2 className={type}>
      <button
        type="button"
        onClick={() => setDraft(title ?? "")}
        className="group -mx-1.5 flex w-full items-center gap-2 rounded-lg border border-transparent px-1.5 text-left transition hover-fine:border-line focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="min-w-0 break-words">{title ?? placeholder}</span>
        <PencilSimpleIcon
          size={20}
          aria-hidden
          className="shrink-0 text-muted opacity-0 transition-opacity group-hover-fine:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100"
        />
        <span className="sr-only">{editLabel}</span>
      </button>
    </h2>
  );
}
