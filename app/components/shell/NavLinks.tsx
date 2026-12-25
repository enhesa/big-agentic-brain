"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import styles from "./NavLinks.module.css";
import { NAV_ITEMS, type NavItem } from "../nav-items";
import InboxBadge from "./InboxBadge";
import { useInboxUnread } from "./useInboxUnread";

/**
 * The links of the top bar, the same on the landing page and on every inner page: one list
 * (NAV_ITEMS), the page you are on, and the live Inbox badge.
 *
 * Where the words do not fit on one line beside the logo, the bar holds the pages marked `narrow` and
 * More, with the others. More is a native <details>, so it opens without JavaScript and works from the
 * keyboard. Its links are a second copy; the stylesheet shows one copy at a time.
 */
export default function NavLinks() {
  const pathname = usePathname() ?? "";
  const inbox = useInboxUnread();
  const more = useRef<HTMLDetailsElement>(null);

  // More closes like a menu: on Escape, with the focus back on it, and on a press beside it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !more.current?.open) return;
      more.current.open = false;
      more.current.querySelector("summary")?.focus();
    };
    const onPress = (e: PointerEvent) => {
      if (more.current?.open && !more.current.contains(e.target as Node)) more.current.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPress);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPress);
    };
  }, []);

  // A thread's own page (/conversations/<id>) belongs to the Inbox: it has no item of its own.
  const isCurrent = (item: NavItem) =>
    pathname === item.href || pathname.startsWith(`${item.href}/`) || (item.href === "/inbox" && pathname.startsWith("/conversations/"));

  const link = (item: NavItem, extra = "") => (
    <Link
      key={item.href}
      href={item.href}
      data-label={item.label}
      className={[styles.navLink, isCurrent(item) && styles.navLinkOn, extra].filter(Boolean).join(" ")}
      aria-current={isCurrent(item) ? "page" : undefined}
    >
      {item.label}
      {item.href === "/inbox" ? <InboxBadge count={inbox.count} /> : null}
    </Link>
  );

  // The Inbox item hides while BAB_INBOX_PAGE=0 and carries the unread count.
  const items: NavItem[] = NAV_ITEMS.filter((item) => item.href !== "/inbox" || !inbox.off);
  const rest = items.filter((item) => !item.narrow);
  return (
    <nav className={styles.nav} aria-label="Primary">
      {items.map((item) => link(item, item.narrow ? "" : styles.wide))}
      <details ref={more} className={styles.more}>
        <summary className={rest.some(isCurrent) ? `${styles.moreLabel} ${styles.moreOn}` : styles.moreLabel}>More</summary>
        <div className={styles.morePanel} onClick={() => more.current && (more.current.open = false)}>
          {rest.map((item) => link(item))}
        </div>
      </details>
    </nav>
  );
}
