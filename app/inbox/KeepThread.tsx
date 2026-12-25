"use client";

import { useEffect } from "react";

/** The width from which the list and a thread stand side by side (inbox.module.css). */
const WIDE = "(min-width: 761px)";

/**
 * Keeps the thread beside the list where it is. The first thread opens by itself, and a refresh
 * after a new message would put another one in its place while somebody reads: with the thread in
 * the address, a refresh and a reload show the same one. It also brings its row into view in the
 * list, which scrolls on its own. On a phone nothing is open until a tap, so it does nothing.
 */
export default function KeepThread({ id }: { id: string }) {
  useEffect(() => {
    if (!window.matchMedia(WIDE).matches) return;
    // One tick later: the router starts to follow history.replaceState in an effect of its own, which
    // runs after this one. Before that it would keep refreshing /inbox without the thread.
    const later = setTimeout(() => {
      if (window.location.pathname === "/inbox" && !new URLSearchParams(window.location.search).has("thread")) {
        window.history.replaceState(null, "", `/inbox?thread=${encodeURIComponent(id)}`);
      }
    });
    const row = document.querySelector<HTMLElement>(`[data-thread="${CSS.escape(id)}"]`);
    const list = row?.closest("ol")?.parentElement;
    if (row && list) {
      // The list's own scroll only: scrollIntoView would move the page too.
      const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (top < 0 || top + row.offsetHeight > list.clientHeight) list.scrollTop += top - (list.clientHeight - row.offsetHeight) / 2;
    }
    return () => clearTimeout(later);
  }, [id]);
  return null;
}
