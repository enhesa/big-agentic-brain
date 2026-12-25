"use client";

import { useEffect } from "react";

/**
 * A link to one day (/changelog#2026-11-05) opens the month that day is folded in. Not every browser
 * does so by itself.
 */
export default function OpenDay() {
  useEffect(() => {
    const open = () => {
      const day = document.getElementById(window.location.hash.slice(1));
      const month = day?.closest("details");
      if (!day || !month || month.open) return;
      month.open = true;
      day.scrollIntoView();
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
