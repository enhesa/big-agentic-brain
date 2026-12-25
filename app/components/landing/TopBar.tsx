import styles from "../../landing.module.css";
import NavLinks from "../shell/NavLinks";

/** The landing page's bar: the same as the inner pages' (../shell/TopNav.tsx), without a link home. */
export default function TopBar({ orgName }: { orgName: string }) {
  return (
    <header className={styles.topbar}>
      <div className={`${styles.wrap} ${styles.topbarInner}`}>
        <div className={styles.brand}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/branding/logo-light.svg" alt={orgName} className={styles.wordmark} />
          <span className={styles.brandSep} aria-hidden="true" />
          <span className={styles.brandName}>Big Agentic Brain</span>
        </div>
        <NavLinks />
      </div>
    </header>
  );
}
