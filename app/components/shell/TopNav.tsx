import Link from "next/link";
import styles from "./Shell.module.css";
import NavLinks from "./NavLinks";

/**
 * The inner-page bar, deliberately identical in style to the landing page's TopBar
 * (app/components/landing/TopBar.tsx): the same light sticky bar, solid paper so the page
 * does not show through it, the same navy wordmark, the same links (NavLinks). The bar keeps one
 * size at every scroll position: it used to shrink on scroll, which was jumpy, so that is gone.
 * Decided: "the navbar on the inner pages the same as the homepage".
 */
export default function TopNav({ orgName }: { orgName: string }) {
  return (
    <header className={styles.topbar}>
      <div className={`container ${styles.topbarInner}`}>
        <Link href="/" className={styles.brand} aria-label="Big Agentic Brain, home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/branding/logo-light.svg" alt={orgName} className={styles.wordmark} />
          <span className={styles.brandSep} aria-hidden="true" />
          <span className={styles.brandName}>Big Agentic Brain</span>
        </Link>
        <NavLinks />
      </div>
    </header>
  );
}
