import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Small single-series charts for stats pages. One accent hue, no legend (the heading names
 * the series), thin marks with rounded data-ends, hover tooltips, and a hidden table so
 * screen readers get every value.
 */

export function StatTiles({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <div className="tiles">
      {items.map((t) => (
        <div key={t.label} className="tile-stat">
          <div className="v">{t.value}</div>
          <div className="l">{t.label}</div>
        </div>
      ))}
    </div>
  );
}

/** Vertical columns over time (logs per month, or per year). The tallest column is labelled. */
export function ColumnChart({ data, label, unit }: { data: { label: string; key: string; n: number }[]; label: string; unit: string }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  const peak = data.reduce((best, d) => (d.n > best.n ? d : best), data[0] ?? { n: 0, key: "" });
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <div className="cols" role="img" aria-label={label}>
        {data.map((d) => (
          <div key={d.key} className="col" data-tip={`${d.label}: ${d.n.toLocaleString()} ${d.n === 1 ? unit : `${unit}s`}`}>
            {d.key === peak.key && d.n > 0 ? <span className="col-val">{d.n}</span> : null}
            <span className="col-bar" style={{ height: `${(d.n / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="col-labels" aria-hidden>
        {data.map((d) => (
          <span key={d.key}>{d.label}</span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}><th scope="row">{d.label}</th><td>{d.n}</td></tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Horizontal bars for ranked categories (artists, genres, decades), value at the bar's tip. */
export function BarList({
  rows,
  label,
  format = (n) => n.toLocaleString(),
}: {
  rows: { key: string; name: string; n: number; href?: string; note?: string }[];
  label: string;
  format?: (n: number) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="barlist" role="list" aria-label={label}>
      {rows.map((r) => (
        <div key={r.key} className="barlist-row" role="listitem" title={`${r.name}: ${format(r.n)}${r.note ? ` · ${r.note}` : ""}`}>
          <span className="barlist-name">{r.href ? <Link href={r.href} className="muted-link">{r.name}</Link> : r.name}</span>
          <span className="barlist-track">
            <span className="barlist-bar" style={{ width: `${Math.max(3, (r.n / max) * 100)}%` }} />
            <span className="barlist-val">{format(r.n)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
