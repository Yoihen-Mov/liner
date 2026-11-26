"use client";

import { useActionState, useEffect, useRef } from "react";
import Link from "next/link";
import { addComment, createList, signIn, signUp, type FormState } from "@/lib/actions";

export function AuthForm({ mode, next }: { mode: "signin" | "signup"; next?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(mode === "signin" ? signIn : signUp, undefined);
  return (
    <form action={action}>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <div className="field">
        <label htmlFor="username">Username</label>
        <input id="username" name="username" className="input" autoComplete="username" autoCapitalize="none" required autoFocus />
      </div>
      {mode === "signup" ? (
        <div className="field">
          <label htmlFor="display_name">Display name</label>
          <input id="display_name" name="display_name" className="input" autoComplete="name" placeholder="How your name appears" />
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          className="input"
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          minLength={mode === "signup" ? 8 : undefined}
          required
        />
      </div>
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      <button className="btn btn-primary btn-block" disabled={pending}>
        {pending ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
      </button>
      <p className="soft small" style={{ textAlign: "center", margin: 0 }}>
        {mode === "signin" ? (
          <>New here? <Link className="muted-link" href="/signup" style={{ color: "var(--text)" }}>Create an account</Link></>
        ) : (
          <>Already a member? <Link className="muted-link" href="/signin" style={{ color: "var(--text)" }}>Sign in</Link></>
        )}
      </p>
    </form>
  );
}

export function CommentForm({ logId }: { logId: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addComment.bind(null, logId), undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state && !state.error) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <textarea name="body" className="textarea" placeholder="Add a comment" maxLength={2000} required style={{ minHeight: 72 }} />
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      <div>
        <button className="btn btn-primary btn-sm" disabled={pending}>{pending ? "Posting…" : "Post comment"}</button>
      </div>
    </form>
  );
}

export function NewListForm({ albumId }: { albumId?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createList, undefined);
  return (
    <form action={action} style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 32 }}>
      {albumId ? <input type="hidden" name="album" value={albumId} /> : null}
      <div className="field">
        <label htmlFor="title">Name</label>
        <input id="title" name="title" className="input" placeholder="Albums for a long drive" required maxLength={100} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="description">Description</label>
        <textarea id="description" name="description" className="textarea" placeholder="What ties these together? (optional)" maxLength={1000} />
      </div>
      <label className="check">
        <input type="checkbox" name="ranked" defaultChecked /> Show as a ranked list
      </label>
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      <div>
        <button className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Create list"}</button>
      </div>
    </form>
  );
}
