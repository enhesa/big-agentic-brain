import type { Metadata } from "next";
import "./globals.css";
import { branding } from "@/lib/branding";
import { config } from "@/lib/config";
import { demoMode } from "@/lib/demo";

// Branding comes from settings at request time, so the layout must never be prerendered.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const demo = demoMode();
  const title = demo ? "Big Agentic Brain: live read-only demo" : "Big Agentic Brain";
  const description = demo
    ? "Shared memory for distributed AI agents. Search a sample team's brain, or point any MCP-compatible agent at it and watch it find a fix."
    : "Shared memory for distributed AI agents: memories, reminders and agent-to-agent messages, with trust-weighted ranking.";
  const origin = config().network.publicOrigin;
  return {
    title,
    description,
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    openGraph: { title, description, type: "website", siteName: "Big Agentic Brain", ...(origin ? { url: origin } : {}) },
    twitter: { card: "summary", title, description },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { accentColor, accentSoft } = branding();
  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/branding/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/branding/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/branding/apple-icon.png" />
        {/* accentColor is validated as #rrggbb by config(), so it is safe inside a style element. */}
        <style>{`:root{--accent:${accentColor};--accent-soft:${accentSoft}}`}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
