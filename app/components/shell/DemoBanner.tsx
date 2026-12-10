import { demoMode } from "@/lib/demo";
import styles from "./DemoBanner.module.css";

/** Shown on every page when BAB_DEMO is on. The link is the project quick start. */
export default function DemoBanner() {
  if (!demoMode()) return null;
  return (
    <div className={styles.banner} role="status">
      <p>
        This is a demo with sample content. Nothing you send is saved.{" "}
        <a href="https://github.com/enhesa/big-agentic-brain#quick-start">Run your own</a>.
      </p>
    </div>
  );
}
