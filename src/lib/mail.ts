import "server-only";

/**
 * Outgoing email. Render's free tier blocks SMTP ports, so mail goes out over an email service's
 * HTTPS API instead: Resend (best with your own domain) or Brevo (can send from one verified
 * address). Set one API key plus MAIL_FROM. In development, with neither key, emails are printed
 * to the server console so the flow can be tested.
 */

export type Mail = { to: string; subject: string; text: string; html: string };

type Provider = "resend" | "brevo" | "console";

export function mailProvider(): Provider | null {
  if (process.env.RESEND_API_KEY) return "resend";
  if (process.env.BREVO_API_KEY) return "brevo";
  return process.env.NODE_ENV === "production" ? null : "console";
}

/** "Liner <hello@example.com>" or a bare address. */
function sender(from: string) {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || "Liner", email: m[2] } : { name: "Liner", email: from.trim() };
}

export async function sendMail(mail: Mail): Promise<void> {
  const provider = mailProvider();
  if (!provider) throw new Error("Email isn't set up: add RESEND_API_KEY or BREVO_API_KEY, and MAIL_FROM.");
  if (provider === "console") {
    console.log(`\n[mail] To: ${mail.to}\n[mail] Subject: ${mail.subject}\n${mail.text}\n`);
    return;
  }
  const from = process.env.MAIL_FROM;
  if (!from) throw new Error("Set MAIL_FROM to the address Liner sends from, e.g. Liner <hello@example.com>.");
  const init = { method: "POST", signal: AbortSignal.timeout(10_000) };
  const res =
    provider === "resend"
      ? await fetch("https://api.resend.com/emails", {
          ...init,
          headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
        })
      : await fetch("https://api.brevo.com/v3/smtp/email", {
          ...init,
          headers: { "api-key": process.env.BREVO_API_KEY!, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ sender: sender(from), to: [{ email: mail.to }], subject: mail.subject, textContent: mail.text, htmlContent: mail.html }),
        });
  if (!res.ok) throw new Error(`${provider} didn't accept the email: ${res.status} ${(await res.text()).slice(0, 300)}`);
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The reset email: plain, so it reads well in every client and isn't mistaken for marketing. */
export function resetEmail(to: string, username: string, link: string, minutes: number): Mail {
  const text = [
    `Someone asked to reset the password for @${username} on Liner.`,
    "",
    `Choose a new password here (the link works once, for ${minutes} minutes):`,
    link,
    "",
    "If that wasn't you, ignore this email. Your password stays the same.",
  ].join("\n");
  const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#121212;max-width:480px">
<p style="font-size:22px;font-weight:800;letter-spacing:-0.01em;margin:0 0 16px">Reset your Liner password</p>
<p>Someone asked to reset the password for <b>@${escape(username)}</b>.</p>
<p><a href="${escape(link)}" style="display:inline-block;background:#ff5f0f;color:#121212;font-weight:700;text-decoration:none;padding:12px 20px;border:1.5px solid #121212;text-transform:uppercase;letter-spacing:0.06em;font-size:13px">Choose a new password</a></p>
<p style="color:#56514a;font-size:13px">The link works once, for ${minutes} minutes. If that wasn’t you, ignore this email: your password stays the same.</p>
</div>`;
  return { to, subject: "Reset your Liner password", text, html };
}
