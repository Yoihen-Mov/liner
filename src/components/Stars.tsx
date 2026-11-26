import type { CSSProperties } from "react";
import { starText } from "@/lib/format";

export const STAR = "M12 2.6l2.9 6.1 6.7.8-5 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6-5-4.6 6.7-.8z";

export function StarRow() {
  return (
    <span className="stars-row">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" aria-hidden>
          <path d={STAR} fill="currentColor" />
        </svg>
      ))}
    </span>
  );
}

/** Read-only half-star rating. `rating` is in half-stars (1..10). */
export function Stars({ rating, size = 14, gap = 2 }: { rating: number | null; size?: number; gap?: number }) {
  if (!rating) return null;
  // Fill width accounts for the gaps between stars so a half star cuts exactly in the middle
  const full = Math.floor(rating / 2);
  const half = rating % 2;
  const width = full * (size + gap) + (half ? size / 2 : 0);
  return (
    <span
      className="stars"
      style={{ "--size": `${size}px`, "--gap": `${gap}px` } as CSSProperties}
      role="img"
      aria-label={`${starText(rating)} out of 5 stars`}
    >
      <span className="stars-bg"><StarRow /></span>
      <span className="stars-fg" style={{ width }}><StarRow /></span>
    </span>
  );
}

export function Heart({ size = 14 }: { size?: number }) {
  return (
    <span className="heart" role="img" aria-label="Liked">
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
        <path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z" />
      </svg>
    </span>
  );
}
