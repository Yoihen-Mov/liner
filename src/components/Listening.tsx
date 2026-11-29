"use client";

import { useActionState, useState, useTransition } from "react";
import { dismissPlay, linkListening, unlinkListening, type FormState } from "@/lib/actions";

/** Settings: link a ListenBrainz or Last.fm account. Last.fm is offered only when the server has its key. */
export function ListeningForm({ lastfm }: { lastfm: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(linkListening, undefined);
  const [service, setService] = useState<"listenbrainz" | "lastfm">("listenbrainz");
  return (
    <form action={action} className="settings-form">
      {lastfm ? (
        <fieldset className="row" style={{ gap: 20, border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ marginBottom: 8 }}>Service</legend>
          <label className="check">
            <input type="radio" name="service" value="listenbrainz" checked={service === "listenbrainz"} onChange={() => setService("listenbrainz")} />
            ListenBrainz
          </label>
          <label className="check">
            <input type="radio" name="service" value="lastfm" checked={service === "lastfm"} onChange={() => setService("lastfm")} />
            Last.fm
          </label>
        </fieldset>
      ) : (
        <input type="hidden" name="service" value="listenbrainz" />
      )}
      <div className="field">
        <label htmlFor="listen-username">{service === "lastfm" ? "Last.fm" : "ListenBrainz"} username</label>
        <input id="listen-username" name="username" className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} required aria-describedby="listen-hint" />
        <span id="listen-hint" className="field-hint">
          {service === "lastfm" ? (
            "Your plays need to be public on Last.fm."
          ) : (
            <>
              Listen on Spotify?{" "}
              <a href="https://listenbrainz.org/settings/music-services/details/" className="muted-link" style={{ color: "var(--text)" }} target="_blank" rel="noreferrer">
                Connect it there
              </a>{" "}
              and your plays are recorded from then on.
            </>
          )}
        </span>
      </div>
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="form-ok" role="status">{state.ok}</p> : null}
      <div>
        <button className="btn" disabled={pending}>{pending ? "Checking…" : "Link account"}</button>
      </div>
    </form>
  );
}

export function UnlinkListeningButton() {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn btn-quiet"
      disabled={pending}
      onClick={() => {
        if (window.confirm("Unlink? Liner deletes the play counts it read. Your diary stays as it is.")) start(() => unlinkListening());
      }}
    >
      {pending ? "Unlinking…" : "Unlink"}
    </button>
  );
}

/** "Not now" on a home page suggestion. */
export function NotNowButton({ albumId, title }: { albumId: string; title: string }) {
  const [pending, start] = useTransition();
  return (
    <button className="btn btn-quiet btn-sm" disabled={pending} aria-label={`Not now: ${title}`} onClick={() => start(() => dismissPlay(albumId))}>
      Not now
    </button>
  );
}
