import Link from "next/link";
import { hashHue } from "@/lib/format";

export function Avatar({ username, name, size = 32, link = true }: { username: string; name: string; size?: number; link?: boolean }) {
  const hue = hashHue(username);
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2);
  const el = (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: `linear-gradient(140deg, hsl(${hue} 50% 48%), hsl(${(hue + 40) % 360} 55% 32%))`,
      }}
      aria-hidden={link ? undefined : true}
      title={name}
    >
      {initials}
    </span>
  );
  return link ? (
    <Link href={`/u/${username}`} aria-label={name}>
      {el}
    </Link>
  ) : (
    el
  );
}
