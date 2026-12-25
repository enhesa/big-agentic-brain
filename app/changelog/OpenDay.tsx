"use client";

import { useEffect } from "react";

/** Opens the month the day of this hash is folded in, and goes to the day. */
export function openDay(page: Pick<Document, "getElementById">, hash: string): void {
  const day = page.getElementById(hash.slice(1));
  const month = day?.closest("details");
  if (!day || !month || month.open) return;
  month.open = true;
  day.scrollIntoView();
}

/**
 * A link to one day (/changelog#2026-11-05) opens the month that day is folded in. Not every browser
 * does so by itself.
 */
export default function OpenDay() {
  useEffect(() => {
    const open = () => openDay(document, window.location.hash);
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
