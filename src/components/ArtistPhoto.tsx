"use client";

import { useState } from "react";

/**
 * A small round artist photo for lists, from Wikimedia Commons through /api/artist-photo, or the
 * artist's initial when there's none. The photo's credit and licence are on the artist page.
 */
export function ArtistPhoto({ id, name, size = 44 }: { id: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="avatar" style={{ width: size, height: size, background: "var(--bg-hover)", color: "var(--text-soft)", fontSize: size * 0.36 }} aria-hidden>
        {name[0]}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a redirect to Wikimedia Commons
    <img
      className="artist-avatar"
      src={`/api/artist-photo/${id}?size=small`}
      alt=""
      title="Photo from Wikimedia Commons; credit on the artist page"
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      style={{ width: size, height: size }}
    />
  );
}
