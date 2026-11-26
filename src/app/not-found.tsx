import Link from "next/link";

export default function NotFound() {
  return (
    <div className="shell auth" style={{ textAlign: "center" }}>
      <div className="eyebrow">404</div>
      <h1 className="page-title" style={{ margin: "10px 0 12px" }}>That page skipped.</h1>
      <p className="soft">We couldn’t find what you were looking for. Try searching instead.</p>
      <Link href="/discover" className="btn btn-primary" style={{ marginTop: 16 }}>Go to Discover</Link>
    </div>
  );
}
