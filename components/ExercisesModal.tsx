"use client";

import { useEffect, useRef } from "react";
import { CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { useT } from "@/i18n/LocaleProvider";
import { EXERCISES, EXERCISE_GROUPS, type ExerciseId } from "@/lib/exercises";

/**
 * /tablatura's exercise picker: the list only. Picking one closes this and
 * loads it into the page's own renderer, where the loop, speed and
 * metronome are. Same dialog shape and close behaviour as TunerModal.
 */
export default function ExercisesModal({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (id: ExerciseId) => void;
}) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="tuner-dialog m-auto w-full max-w-md max-h-[85dvh] rounded-lg border border-line bg-background p-6 text-foreground shadow-xl"
      aria-labelledby="exercises-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the dialog element itself is a click on ::backdrop (see TunerModal).
        if (e.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="exercises-title" className="text-lg font-medium">
          {t("exercise.title")}
        </h2>
        <button
          onClick={() => dialogRef.current?.close()}
          aria-label={t("exercise.close")}
          className="rounded-full border border-line p-1.5 transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out"
        >
          <XIcon size={18} aria-hidden />
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">{t("exercise.intro")}</p>

      {EXERCISE_GROUPS.map((group) => (
        <section key={group} className="mt-5" aria-labelledby={`exercise-group-${group}`}>
          <h3 id={`exercise-group-${group}`} className="text-sm font-semibold">
            {t(`exercise.group.${group}`)}
          </h3>
          <ul className="mt-2 flex flex-col divide-y divide-line border-t border-line">
            {EXERCISES.filter((exercise) => exercise.group === group).map(({ id, tempo }) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(id);
                    dialogRef.current?.close();
                  }}
                  className="group -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[15px] font-medium transition-colors group-hover-fine:text-accent">{t(`exercise.${id}.title`)}</span>
                    <span className="text-[13px] text-muted">{t(`exercise.${id}.body`)}</span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted">{t("exercise.bpm", { bpm: String(tempo) })}</span>
                  <CaretRightIcon size={16} aria-hidden className="shrink-0 text-muted transition-colors group-hover-fine:text-accent" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </dialog>
  );
}
