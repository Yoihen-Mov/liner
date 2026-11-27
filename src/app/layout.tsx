import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Archivo, Caveat, DM_Mono, Sacramento } from "next/font/google";
import "./globals.css";
import { AppProviders } from "@/components/AppProviders";
import { LogTrigger, MobileTabBar, NavLinks, SearchTrigger, UserMenu } from "@/components/Controls";
import { currentUser } from "@/lib/auth";
import { openReportCount } from "@/lib/moderation";
import { openRatingFlagCount } from "@/lib/trust";
import { unreadCount } from "@/lib/queries";
import { SITE_URL } from "@/lib/site";

// One grotesk for everything: condensed and heavy for headlines (font-stretch), regular width for reading
const sans = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-sans", display: "swap" });
// Catalogue numbers, track numbers and running times
const mono = DM_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono", display: "swap" });
// Shelf-talker notes, the way a record shop writes "staff pick!"
const hand = Caveat({ subsets: ["latin"], variable: "--font-hand", display: "swap" });
// The wordmark, signed like a record
const script = Sacramento({ subsets: ["latin"], weight: "400", variable: "--font-script", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "Liner — every record, remembered", template: "%s · Liner" },
  description: "The social diary for music. Log what you hear, rate it, and find what's next through people you trust.",
};

// Let the phone tab bar sit behind the home indicator and use the safe-area insets
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8f4ec" },
    { media: "(prefers-color-scheme: dark)", color: "#131116" },
  ],
};

async function TabBar() {
  const me = await currentUser();
  return <MobileTabBar username={me?.username ?? null} />;
}

async function NavUser() {
  const me = await currentUser();
  if (!me) {
    return (
      <>
        <Link href="/signin" className="btn btn-quiet">Sign in</Link>
        <Link href="/signup" className="btn btn-primary">Join Liner</Link>
      </>
    );
  }
  const [unread, openReports] = await Promise.all([unreadCount(me.id), me.role === "moderator" ? Promise.all([openReportCount(), openRatingFlagCount()]).then(([r, f]) => r + f) : undefined]);
  return (
    <>
      <LogTrigger />
      <Link href="/notifications" className="icon-btn bell" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
          <path d="M6 9a6 6 0 1112 0c0 5 2 6 2 6H4s2-1 2-6zM10 19a2 2 0 004 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {unread ? <span className="badge">{unread > 9 ? "9+" : unread}</span> : null}
      </Link>
      <UserMenu username={me.username} name={me.display_name} openReports={openReports} />
    </>
  );
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${hand.variable} ${script.variable}`}>
      <body>
        <AppProviders>
          <header className="nav">
            <div className="shell nav-inner">
              <Link href="/" className="wordmark" aria-label="Liner home">
                Liner
              </Link>
              <Suspense
                fallback={
                  <nav className="nav-links" aria-label="Main">
                    <Link href="/">Home</Link>
                    <Link href="/discover">Discover</Link>
                    <Link href="/queue">Queue</Link>
                  </nav>
                }
              >
                <NavLinks />
              </Suspense>
              <div className="nav-right">
                <SearchTrigger />
                <Suspense fallback={<div style={{ width: 120 }} />}>
                  <NavUser />
                </Suspense>
              </div>
            </div>
          </header>
          <main>{children}</main>
          <Suspense fallback={null}>
            <TabBar />
          </Suspense>
        </AppProviders>
      </body>
    </html>
  );
}
