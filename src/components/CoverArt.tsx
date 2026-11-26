"use client";

import { useState } from "react";
import { hashHue } from "@/lib/format";

/** Album cover from the Cover Art Archive, with a generated cover when none exists. */
export function CoverArt({
  id,
  title,
  size = 250,
  rank,
  priority = false,
}: {
  id: string;
  title: string;
  size?: 250 | 500;
  rank?: number;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const hue = hashHue(id);
  return (
    <div className="cover">
      {failed ? (
        <div
          className="cover-fallback"
          style={{ background: `linear-gradient(140deg, hsl(${hue} 55% 42%), hsl(${(hue + 50) % 360} 60% 22%))` }}
          aria-hidden
        >
          {title}
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- remote covers come from many hosts via redirects
        <img
          src={`https://coverartarchive.org/release-group/${id}/front-${size}`}
          alt={`Cover of ${title}`}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          onError={() => setFailed(true)}
        />
      )}
      {rank ? <span className="rank">{rank}</span> : null}
    </div>
  );
}
