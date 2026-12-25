"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./tasks.module.css";

/** The card the server rendered for ?card=. */
export type OpenCard = { id: string; title: string; body: React.ReactNode };

const BOARD = "/tasks";

function cardInAddress(): string | null {
  return new URLSearchParams(window.location.search).get("card");
}

/** The link that opens a card: the title on its face. */
function openerOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-open-card="${CSS.escape(id)}"]`);
}

/**
 * The detail drawer: a native <dialog> opened with showModal(), so Esc closes it, focus stays
 * inside and the page behind is inert. A click anywhere on a card (or its title link) opens that
 * card; clicks on other links, buttons, forms and text selections are left alone, and a click with
 * Ctrl, Cmd or Shift opens the link in a new tab as usual.
 *
 * The page holds the details of one card at most: the one in the address (/tasks?card=<id>). A
 * click shows the drawer with the title at once, puts the card in the address and refreshes the
 * page, which brings its details. Back closes the drawer. A poll refresh keeps it open with fresh
 * content, because the address still names the card.
 */
export default function CardDrawer({ card }: { card: OpenCard | null }) {
  // useRouter() throws outside a mounted App Router (page render tests); real requests have one.
  let router: ReturnType<typeof useRouter> | null;
  try {
    router = useRouter();
  } catch {
    router = null;
  }
  const routerRef = useRef(router);
  routerRef.current = router;

  const [open, setOpen] = useState<{ id: string; title: string } | null>(card ? { id: card.id, title: card.title } : null);
  const ref = useRef<HTMLDialogElement>(null);
  const downOnBackdrop = useRef(false);
  /** true while the entry under this one in the browser's history is the board, so closing can go back to it. */
  const pushed = useRef(false);
  const openId = open?.id ?? null;
  /** The card that is or was open last: focus goes back to it, also when Back closed the drawer. */
  const lastId = useRef(openId);
  if (openId) lastId.current = openId;
  const ready = card && card.id === openId ? card : null;

  useEffect(() => {
    function show(id: string | undefined) {
      if (!id) return;
      setOpen({ id, title: openerOf(id)?.textContent ?? "" });
      pushed.current = true;
      window.history.pushState(null, "", `${BOARD}?card=${encodeURIComponent(id)}`);
    }
    function onClick(e: MouseEvent) {
      const t = e.target;
      if (!(t instanceof Element) || e.defaultPrevented || e.button !== 0) return;
      const opener = t.closest<HTMLElement>("[data-open-card]");
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      if (opener) {
        e.preventDefault();
        show(opener.dataset.openCard);
        return;
      }
      const face = t.closest<HTMLElement>("[data-card]");
      if (!face || t.closest("a, button, input, select, textarea, form, label")) return;
      if (window.getSelection()?.toString()) return;
      show(face.dataset.card);
    }
    // Back and Forward: the address says which card is open.
    function onPopState() {
      const id = cardInAddress();
      pushed.current = false;
      setOpen(id ? { id, title: openerOf(id)?.textContent ?? "" } : null);
    }
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  // The details of the open card are not on the page yet: ask for them.
  const missing = openId !== null && ready === null;
  useEffect(() => {
    if (!missing) return;
    const load = () => routerRef.current?.refresh();
    if (navigator.onLine) {
      load();
      return;
    }
    // Offline, a refresh would leave the board for the browser's error page: wait for the network.
    window.addEventListener("online", load, { once: true });
    return () => window.removeEventListener("online", load);
  }, [missing, openId]);

  // Open or close the dialog to match the state.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    // The page behind must not scroll while the drawer is open; only the drawer does.
    const root = document.documentElement;
    root.style.overflow = openId ? "hidden" : "";
    if (openId && !d.open) {
      d.showModal();
      // Start on the panel itself, not its close button, so the drawer opens calm; Tab moves on.
      d.querySelector<HTMLElement>("[data-detail]")?.focus();
    } else if (!openId && d.open) d.close();
    return () => {
      root.style.overflow = "";
    };
  }, [openId]);

  const onClose = useCallback(() => {
    setOpen(null);
    if (cardInAddress() !== null) {
      if (pushed.current) window.history.back();
      else window.history.replaceState(null, "", BOARD);
      pushed.current = false;
    }
    // Look the card up by id: a refresh may have replaced the node that opened the drawer.
    if (lastId.current) openerOf(lastId.current)?.focus();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.drawer}
      aria-labelledby={openId ? `cc-d-${openId}` : undefined}
      onClose={onClose}
      // A click on the backdrop (the dialog box itself, outside the panel) closes it; a drag that
      // only ends there (a text selection started in the panel) does not.
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) e.currentTarget.close();
      }}
      data-drawer=""
    >
      {open ? (
        <div className={styles.drawerPanel} data-detail={open.id} aria-busy={ready ? undefined : true} tabIndex={-1}>
          <div className={styles.drawerHead}>
            <h2 id={`cc-d-${open.id}`} className={styles.drawerTitle}>
              {ready?.title ?? open.title}
            </h2>
            <button type="button" className={styles.drawerClose} aria-label="Close details" onClick={() => ref.current?.close()}>
              <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {ready ? (
            ready.body
          ) : (
            <p className={styles.drawerWait} role="status">
              Loading the details
            </p>
          )}
        </div>
      ) : null}
    </dialog>
  );
}
