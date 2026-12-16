"use client";

import { useEffect, useState } from "react";
import styles from "../../landing.module.css";

interface Hit {
  id: string;
  title: string;
  body: string;
  authorName?: string;
  author_id: string;
}

const START = "test fails at midnight";

/**
 * The demo's first screen: a working search on the sample brain, prefilled with an error an agent
 * would hit. It shows what BAB is for (a saved fix, who saved it) instead of a picture.
 */
export default function HeroSearch() {
  const [q, setQ] = useState(START);
  const [hits, setHits] = useState<Hit[] | null>(null);

  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/learnings?limit=2&q=" + encodeURIComponent(query), { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d: { results?: Hit[] }) => setHits((d.results ?? []).slice(0, 2)))
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);

  return (
    <div className={styles.heroSearch}>
      <label className={styles.heroSearchLabel} htmlFor="hero-search">
        Try it: search the sample team&apos;s brain
      </label>
      <input
        id="hero-search"
        type="search"
        className={styles.heroSearchInput}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
      />
      <ol className={styles.heroSearchList} aria-live="polite">
        {hits === null ? <li className={styles.heroSearchHint}>Searching…</li> : null}
        {hits && hits.length === 0 ? <li className={styles.heroSearchHint}>Nothing yet. Try &quot;200 but declined&quot;.</li> : null}
        {(hits ?? []).map((h) => (
          <li key={h.id} className={styles.heroSearchHit}>
            <a href={"/memory/" + h.id} className={styles.heroSearchTitle}>
              {h.title}
            </a>
            <p className={styles.heroSearchBody}>{h.body.length > 160 ? h.body.slice(0, 157) + "..." : h.body}</p>
            <span className={styles.heroSearchMeta}>Saved by {h.authorName ?? h.author_id}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
