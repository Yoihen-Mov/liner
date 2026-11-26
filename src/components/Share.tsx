"use client";

import { useEffect, useState } from "react";
import { useApp } from "./AppProviders";

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "review";

/** Opens a story-sized (1080×1920) card, of a review or a Year in Liner recap, ready for Instagram or TikTok. */
export function ShareButton({ card, link, title, primary = false }: { card: string; link: string; title: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={`btn ${primary ? "btn-primary" : ""}`} onClick={() => setOpen(true)}>
        <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden>
          <path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 002 2h10a2 2 0 002-2v-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Share
      </button>
      {open ? <ShareDialog card={card} link={link} title={title} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ShareDialog({ card, link, title, onClose }: { card: string; link: string; title: string; onClose: () => void }) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const filename = `liner-${slug(title)}.png`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const download = () => {
    const a = document.createElement("a");
    a.href = card;
    a.download = filename;
    a.click();
  };

  // On phones this opens the system share sheet, which includes Instagram and TikTok stories
  const share = async () => {
    setBusy(true);
    try {
      const blob = await (await fetch(card)).blob();
      const file = new File([blob], filename, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${title} on Liner` });
      } else {
        download();
        toast({ message: "Saved the image. Add it to your story from your photos." });
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast({ message: "Couldn’t share the image. Try Download instead." });
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    await navigator.clipboard.writeText(`${window.location.origin}${link}`);
    toast({ message: "Link copied." });
  };

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Share" style={{ width: "min(460px, calc(100vw - 24px))" }}>
        <div className="spread" style={{ marginBottom: 16 }}>
          <div>
            <div className="eyebrow">Share</div>
            <div className="sheet-title" style={{ marginTop: 4 }}>Made for stories</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>
        <div className={loaded ? undefined : "skel"} style={{ width: 216, aspectRatio: "9 / 16", margin: "0 auto 20px", borderRadius: 16, overflow: "hidden", boxShadow: "var(--shadow)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- generated per request */}
          <img src={card} alt={`Story card for ${title}`} width={216} height={384} onLoad={() => setLoaded(true)} style={{ width: "100%", height: "100%", opacity: loaded ? 1 : 0, transition: "opacity .2s" }} />
        </div>
        <div className="stack" style={{ gap: 10 }}>
          <button className="btn btn-primary btn-block" onClick={share} disabled={busy}>{busy ? "Preparing…" : "Share to stories"}</button>
          <div className="row">
            <button className="btn" style={{ flex: 1 }} onClick={download}>Download image</button>
            <button className="btn" style={{ flex: 1 }} onClick={copyLink}>Copy link</button>
          </div>
        </div>
      </div>
    </>
  );
}
