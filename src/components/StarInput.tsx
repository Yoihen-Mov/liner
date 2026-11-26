"use client";

import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { StarRow } from "./Stars";
import { starText } from "@/lib/format";

/** Half-star rating input: tap or drag across the stars, or use the arrow keys. Value is 1..10 or null. */
export function StarInput({
  value,
  onChange,
  size = 36,
  gap = 6,
  autoFocus = false,
  label = "Rating",
  compact = false,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  size?: number;
  gap?: number;
  autoFocus?: boolean;
  label?: string;
  /** Small inline version for track rows: a quiet number instead of the large serif one. */
  compact?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dragging = useRef(false);
  const moved = useRef(false);

  const valueAt = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const x = Math.min(Math.max(clientX - rect.left, 0), rect.width - 1);
    const index = Math.min(4, Math.floor(x / (size + gap)));
    const within = x - index * (size + gap);
    return index * 2 + (within < size / 2 ? 1 : 2);
  };

  const onPointerDown = (e: PointerEvent) => {
    dragging.current = true;
    moved.current = false;
    ref.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const v = valueAt(e.clientX);
    setHover(v);
    if (dragging.current && v !== value) {
      moved.current = true;
      onChange(v);
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const v = valueAt(e.clientX);
    if (!moved.current) onChange(v === value ? null : v); // tapping the current rating clears it
    dragging.current = false;
    if (e.pointerType !== "mouse") setHover(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const current = value ?? 0;
    let next: number | null | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(10, current + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = current <= 1 ? null : current - 1;
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") next = null;
    else if (/^[1-5]$/.test(e.key)) next = Number(e.key) * 2;
    if (next !== undefined) {
      e.preventDefault();
      onChange(next);
    }
  };

  const shown = hover ?? value ?? 0;
  const full = Math.floor(shown / 2);
  const width = full * (size + gap) + (shown % 2 ? size / 2 : 0);

  return (
    <div className="row" style={{ gap: compact ? 8 : 16 }}>
      <div
        ref={ref}
        className="stars star-input"
        style={{ "--size": `${size}px`, "--gap": `${gap}px` } as CSSProperties}
        role="slider"
        tabIndex={0}
        autoFocus={autoFocus}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={value ? value / 2 : 0}
        aria-valuetext={value ? `${starText(value)} stars` : "Not rated"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
      >
        <span className="stars-bg"><StarRow /></span>
        <span className="stars-fg" style={{ width, top: 4, bottom: 4 }}><StarRow /></span>
      </div>
      <span
        className={compact ? "small" : "serif"}
        style={{ fontSize: compact ? 13 : 28, minWidth: compact ? 22 : 40, color: shown ? "var(--text)" : "var(--text-faint)" }}
      >
        {shown ? starText(shown) : "–"}
      </span>
    </div>
  );
}
