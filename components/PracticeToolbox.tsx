"use client";

import type { ReactNode } from "react";
import { GaugeIcon, HandIcon, MetronomeIcon, RepeatIcon, TimerIcon } from "@phosphor-icons/react";
import { useT } from "@/i18n/LocaleProvider";

export type PracticeToolboxProps = {
  /** "rail": a vertical column in the page margin (wide screens). "row": a horizontal row of pills. */
  variant: "rail" | "row";
  /** Whether a loop is on; its ends are dragged on the tab itself. */
  loop: boolean;
  onLoop: () => void;
  /** Percent of the tab's own tempo; null hides speed (a tab without one sets BPM by hand). */
  speed: number | null;
  speedDisabled: boolean;
  onSpeed: () => void;
  countIn: boolean;
  /** Beats left while counting in; the button shows it in place of its icon. */
  countdown: number | null;
  onCountIn: () => void;
  click: boolean;
  onClick: () => void;
  /** Finger numbers beside every fretted note (lib/chordRow.ts tabFingers). */
  fingers: boolean;
  onFingers: () => void;
};

type Tool = {
  id: string;
  icon: ReactNode;
  label: string;
  /** For the rail's short caption, when it differs from the label. */
  caption?: string;
  ariaLabel?: string;
  on: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/**
 * The tab's practice tools (loop, speed, count-in, click, finger numbers) in
 * one place, the same in both layouts. Toggles, not actions: "on" is an accent ring
 * and wash, the same voice as everything else you can switch.
 */
export default function PracticeToolbox(props: PracticeToolboxProps) {
  const t = useT();
  const tools: Tool[] = [
    {
      id: "loop",
      icon: <RepeatIcon size={18} aria-hidden />,
      label: t("practice.loop"),
      on: props.loop,
      onPress: props.onLoop,
    },
    ...(props.speed !== null
      ? [
          {
            id: "speed",
            icon: <GaugeIcon size={18} aria-hidden />,
            label: `${props.speed} %`,
            ariaLabel: t("practice.speedValue", { percent: String(props.speed) }),
            on: props.speed !== 100,
            disabled: props.speedDisabled,
            onPress: props.onSpeed,
          },
        ]
      : []),
    {
      id: "countIn",
      icon:
        props.countdown !== null ? (
          <span aria-hidden className="inline-grid size-[18px] place-items-center text-sm font-semibold leading-none tabular-nums">
            {props.countdown}
          </span>
        ) : (
          <TimerIcon size={18} aria-hidden />
        ),
      label: t("practice.countIn"), on: props.countIn, onPress: props.onCountIn },
    { id: "click", icon: <MetronomeIcon size={18} aria-hidden />, label: t("practice.click"), on: props.click, onPress: props.onClick },
    { id: "fingers", icon: <HandIcon size={18} aria-hidden />, label: t("practice.fingers"), on: props.fingers, onPress: props.onFingers },
  ];
  const pressable = (tool: Tool) => (tool.id === "speed" ? {} : { "aria-pressed": tool.on });
  if (props.variant === "rail") {
    return (
      <div role="toolbar" aria-orientation="vertical" aria-label={t("practice.toolbar")} className="flex w-20 flex-col items-center gap-3 rounded-full border border-line px-1 pt-4 pb-7">
        {tools.map((tool) => (
          <div key={tool.id} className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={tool.onPress}
              disabled={tool.disabled}
              aria-label={tool.ariaLabel ?? tool.label}
              {...pressable(tool)}
              className="group flex flex-col items-center gap-1 select-none disabled:opacity-50 disabled:pointer-events-none"
            >
              <span
                className={`grid size-10 place-items-center rounded-full border transition duration-[160ms] ease-out group-active:scale-[0.97] ${
                  tool.on ? "border-accent bg-accent/10 text-accent" : "border-line group-hover-fine:border-accent"
                }`}
              >
                {tool.icon}
              </span>
              <span className={`text-xs tabular-nums ${tool.on ? "text-foreground" : "text-muted"}`}>{tool.caption ?? tool.label}</span>
            </button>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div role="toolbar" aria-label={t("practice.toolbar")} className="flex flex-wrap items-center gap-2">
      {tools.map((tool) => (
        <div key={tool.id} className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={tool.onPress}
            disabled={tool.disabled}
            aria-label={tool.ariaLabel}
            {...pressable(tool)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-sm font-medium tabular-nums touch-manipulation select-none transition hover-fine:border-accent active:scale-[0.97] duration-[160ms] ease-out disabled:opacity-50 disabled:pointer-events-none ${
              tool.on ? "border-accent bg-accent/10" : "border-line"
            }`}
          >
            <span className="text-accent">{tool.icon}</span>
            {tool.label}
          </button>
        </div>
      ))}
    </div>
  );
}
