"use client";

import { useActionState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  addComment,
  changeEmail,
  changePassword,
  createList,
  requestPasswordReset,
  resetPassword,
  signIn,
  signUp,
  type FormState,
} from "@/lib/actions";

const linkStyle = { color: "var(--text)" };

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
        <>
          <div className="field">
            <label htmlFor="display_name">Display name</label>
            <input id="display_name" name="display_name" className="input" autoComplete="name" placeholder="How your name appears" />
          </div>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" className="input" autoComplete="email" autoCapitalize="none" maxLength={254} required aria-describedby="email-hint" />
            <span id="email-hint" className="field-hint">Only for resetting your password. Never shown to anyone.</span>
          </div>
        </>
      ) : null}
      <div className="field">
        <div className="field-head">
          <label htmlFor="password">Password</label>
          {mode === "signin" ? <Link href="/forgot" className="field-link">Forgot it?</Link> : null}
        </div>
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

/** Asks for a reset link. The confirmation reads the same whether or not an account matched. */
export function ForgotForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(requestPasswordReset, undefined);
  if (state?.ok) {
    return (
      <div className="form-done" role="status">
        <p style={{ margin: 0 }}>{state.ok}</p>
        <p className="soft small" style={{ margin: "12px 0 0" }}>
          Nothing after a few minutes? Check your spam folder. <Link className="muted-link" href="/signin" style={linkStyle}>Back to sign in</Link>
        </p>
      </div>
    );
  }
  return (
    <form action={action}>
      <div className="field">
        <label htmlFor="who">Username or email</label>
        <input id="who" name="who" className="input" autoComplete="username" autoCapitalize="none" maxLength={254} required autoFocus />
      </div>
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      <button className="btn btn-primary btn-block" disabled={pending}>{pending ? "One moment…" : "Send reset link"}</button>
      <p className="soft small" style={{ textAlign: "center", margin: 0 }}>
        Remembered it? <Link className="muted-link" href="/signin" style={linkStyle}>Sign in</Link>
      </p>
    </form>
  );
}

/** A hidden username field lets password managers save the new password against the right account. */
const UsernameForManagers = ({ username }: { username: string }) => <input type="text" name="username" value={username} autoComplete="username" readOnly hidden />;

function NewPasswordFields({ autoFocus }: { autoFocus?: boolean }) {
  return (
    <>
      <div className="field">
        <label htmlFor="password">New password</label>
        <input id="password" name="password" type="password" className="input" autoComplete="new-password" minLength={8} required autoFocus={autoFocus} aria-describedby="password-hint" />
        <span id="password-hint" className="field-hint">At least 8 characters.</span>
      </div>
      <div className="field">
        <label htmlFor="confirm">New password again</label>
        <input id="confirm" name="confirm" type="password" className="input" autoComplete="new-password" minLength={8} required />
      </div>
    </>
  );
}

export function ResetForm({ token, username }: { token: string; username: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(resetPassword, undefined);
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <UsernameForManagers username={username} />
      <NewPasswordFields autoFocus />
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      <button className="btn btn-primary btn-block" disabled={pending}>{pending ? "Saving…" : "Save and sign in"}</button>
    </form>
  );
}

export function PasswordForm({ username }: { username: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(changePassword, undefined);
  return (
    <form action={action} className="settings-form">
      <UsernameForManagers username={username} />
      <div className="field">
        <label htmlFor="current">Current password</label>
        <input id="current" name="current" type="password" className="input" autoComplete="current-password" required />
      </div>
      <NewPasswordFields />
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="form-ok" role="status">{state.ok}</p> : null}
      <div>
        <button className="btn" disabled={pending}>{pending ? "Saving…" : "Change password"}</button>
      </div>
    </form>
  );
}

export function EmailForm({ email }: { email: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(changeEmail, undefined);
  return (
    <form action={action} className="settings-form">
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" className="input" autoComplete="email" autoCapitalize="none" maxLength={254} defaultValue={email ?? ""} required />
      </div>
      <div className="field">
        <label htmlFor="email-current">Your password, to confirm</label>
        <input id="email-current" name="current" type="password" className="input" autoComplete="current-password" required />
      </div>
      {state?.error ? <p className="form-error" role="alert">{state.error}</p> : null}
      {state?.ok ? <p className="form-ok" role="status">{state.ok}</p> : null}
      <div>
        <button className="btn" disabled={pending}>{pending ? "Saving…" : email ? "Change email" : "Add email"}</button>
      </div>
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
