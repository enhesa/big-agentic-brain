"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepThreadStep } from "@/lib/inbox-live-state";

/** The width from which the list and a thread stand side by side (inbox.module.css). */
const WIDE = "(min-width: 761px)";

/**
 * Keeps the thread beside the list where it is. The first thread opens by itself, and a refresh
 * after a new message would put another one in its place while somebody reads: with the thread in
 * the address, a refresh and a reload show the same one. It also brings its row into view in the
 * list, which scrolls on its own. On a phone nothing is open until a tap, so it does nothing.
 *
 * `chosen` is false when the server drew the page without a thread in the address.
 */
export default function KeepThread({ id, chosen }: { id: string; chosen: boolean }) {
  // useRouter() throws outside a mounted App Router (the pages' server-render tests). Same guard as InboxLive.
  let router: ReturnType<typeof useRouter> | null;
  try {
    router = useRouter();
  } catch {
    router = null;
  }
  // From the address itself, so a click on Inbox in the top bar, which takes the thread out of it, counts too.
  const inAddress = useSearchParams()?.has("thread") ?? false;

  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    let later: ReturnType<typeof setTimeout> | undefined;
    const keep = () => {
      const step = keepThreadStep({ wide: wide.matches, inAddress, chosen });
      if (step === "refresh") router?.refresh();
      if (step === "address") {
        // One tick later: the router starts to follow history.replaceState in an effect of its own, which
        // runs after this one. Before that it would keep refreshing /inbox without the thread.
        later = setTimeout(() => {
          if (window.location.pathname === "/inbox") window.history.replaceState(null, "", `/inbox?thread=${encodeURIComponent(id)}`);
        });
      }
    };
    keep();
    wide.addEventListener("change", keep);
    return () => {
      clearTimeout(later);
      wide.removeEventListener("change", keep);
    };
  }, [id, chosen, inAddress, router]);

  useEffect(() => {
    if (!window.matchMedia(WIDE).matches) return;
    const row = document.querySelector<HTMLElement>(`[data-thread="${CSS.escape(id)}"]`);
    const list = row?.closest("ol")?.parentElement;
    if (!row || !list) return;
    // The list's own scroll only: scrollIntoView would move the page too.
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 0 || top + row.offsetHeight > list.clientHeight) list.scrollTop += top - (list.clientHeight - row.offsetHeight) / 2;
  }, [id]);

  return null;
}
