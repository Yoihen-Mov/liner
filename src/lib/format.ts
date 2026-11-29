/** Shared formatting helpers, safe on server and client. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** SQLite datetime('now') strings are UTC without a zone marker. */
export const parseUtc = (s: string) => new Date(s.includes("T") ? s : `${s.replace(" ", "T")}Z`);

export function timeAgo(s: string, now = Date.now()): string {
  const secs = Math.max(0, (now - parseUtc(s).getTime()) / 1000);
  if (secs < 60) return "just now";
  const mins = secs / 60;
  if (mins < 60) return `${Math.floor(mins)}m`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d`;
  return shortDate(s.slice(0, 10));
}

/** timeAgo as words in a sentence: "just now", "5m ago", "on 23 Nov 2026". */
export function agoText(s: string, now = Date.now()): string {
  const t = timeAgo(s, now);
  return t === "just now" ? t : /^\d+[mhd]$/.test(t) ? `${t} ago` : `on ${t}`;
}

/** "2026-11-23" -> "23 Nov 2026" */
export function shortDate(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  if (!y || !m) return d;
  return day ? `${day} ${MONTHS[m - 1]} ${y}` : `${MONTHS[m - 1]} ${y}`;
}

export const monthName = (m: number) => MONTHS_LONG[m - 1];

export const year = (d: string | null | undefined) => (d ? d.slice(0, 4) : "");

/** Half-star integer (1..10) -> "3.5" */
export const starText = (r: number | null | undefined) => (r ? (r / 2).toFixed(r % 2 ? 1 : 0) : "");

export function duration(ms: number | null): string {
  if (!ms) return "";
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function hashHue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % 360;
}

export const today = () => new Date().toISOString().slice(0, 10);

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
