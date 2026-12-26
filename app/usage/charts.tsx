import type { CSSProperties, ReactNode } from "react";
import styles from "./usage.module.css";

/**
 * The charts of /usage, in HTML and CSS. Server components: no dependencies, no client JS. A chart is
 * one picture with an aria-label; the exact numbers stand in the box that shows on hover and in the
 * Numbers table under it. Words are page text, so they keep their size at every width (a scaled
 * SVG shrank them on a phone). Colours are the --u-* tokens of usage.module.css.
 *
 * Colour says what a thing is, never how it ranks: teal, steel and violet for series, coral only
 * for something bad, muted for what is neither. The three series were checked with the dataviz
 * skill's validate_palette.js on white: every pair is at least 12.6 apart for a colour-blind reader
 * and 18.3 for everyone else, and each is 3 to 1 on a sheet. Steel reads as gray, so every chart also
 * has a legend.
 */

/** The most steps on an axis. */
const TICKS_MAX = 5;

/**
 * Round marks from 0 to at least the largest value, in 2 to 5 equal whole steps of 1, 2, 2.5 or 5 x
 * 10^n: the lowest top that fits, so the marks fill the plot, and then the fewest steps.
 */
export function axisTicks(largest: number): number[] {
  if (!Number.isFinite(largest) || largest <= 1) return [0, 1];
  const pow = 10 ** Math.floor(Math.log10(largest));
  let best = { step: 0, count: 0 };
  for (const base of [pow / 10, pow]) {
    for (const m of [1, 2, 2.5, 5]) {
      const step = m * base;
      const count = Math.max(2, Math.ceil(largest / step));
      if (!Number.isInteger(step) || count > TICKS_MAX) continue;
      const lower = step * count - best.step * best.count;
      if (best.count === 0 || lower < 0 || (lower === 0 && count < best.count)) best = { step, count };
    }
  }
  return Array.from({ length: best.count + 1 }, (_, i) => i * best.step);
}

/**
 * Which weeks (their Mondays, oldest first) name their month over a table with one narrow column per
 * week: the first week of each month, and the oldest week when the next name leaves room for it.
 * "wide" names only show where there is room. On a phone the names stand an equal number of months
 * apart, and none runs into the next one or over the edge: at 320 pixels the columns share 118, and
 * a name takes up to 27.
 */
export function monthMarks(mondays: string[]): Array<"all" | "wide" | null> {
  const n = mondays.length;
  const starts = mondays.flatMap((m, i) => (Number(m.slice(8)) <= 7 ? [i] : []));
  if (starts[0] === undefined || starts[0] >= 2) starts.unshift(0);
  const every = Math.ceil(n / 17);
  const newest = starts.filter((i) => i <= n * 0.86).length - 1;
  const onPhone = starts.filter((_, at) => at <= newest && (newest - at) % every === 0);
  // The oldest week can stand just before a month.
  if (onPhone[1] - onPhone[0] < n * 0.23) onPhone.shift();
  return mondays.map((_, i) => (onPhone.includes(i) ? "all" : starts.includes(i) ? "wide" : null));
}

const fmt = new Intl.NumberFormat("en-GB");
export function formatCount(n: number): string {
  return fmt.format(n);
}

/** A share of the plot's height. A value above 0 is never less than 2 pixels, so it can be seen. */
function tall(value: number, top: number): CSSProperties {
  return { height: value > 0 ? `max(2px, ${round((value / top) * 100)}%)` : 0 };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ------------------------------------------------------- the frame of a chart */

export interface Series {
  name: string;
  /** usage.module.css class with the series colour as its background. */
  className: string;
}

/** What the box on a week says: its name, then one line per number. */
export interface Tip {
  title: string;
  lines: Array<{ name: string; value: string; className?: string }>;
}

export interface Datum {
  /** The label under the axis, such as "6 Oct". */
  label: string;
  values: number[];
  tip: Tip;
}

/** The names of two or more series. One series needs none: the card's title names it. */
export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className={styles.legend} aria-label="Legend">
      {series.map((s) => (
        <li key={s.name}>
          <i className={`${styles.swatch} ${s.className}`} /> {s.name}
        </li>
      ))}
    </ul>
  );
}

/** Axis, grid, one slot per week with its box, and the weeks' names. `marks` draws what stands in a slot. */
function Plot({
  data,
  ticks,
  label,
  testId,
  behind,
  marks,
}: {
  data: Datum[];
  ticks: number[];
  label: string;
  testId: string;
  /** Drawn once behind the slots, over the whole plot. */
  behind?: ReactNode;
  marks: (d: Datum, i: number) => ReactNode;
}) {
  const n = data.length;
  const top = ticks[ticks.length - 1];
  // At most eight names, counted back from the newest. On a phone every other one goes.
  const every = Math.ceil(n / 8);
  return (
    <div className={`${styles.chart} ${n > 26 ? styles.dense : ""}`} role="img" aria-label={label} data-testid={testId}>
      <div className={styles.yAxis}>
        {[...ticks].reverse().map((t) => (
          <span key={t}>{formatCount(t)}</span>
        ))}
      </div>
      <div className={styles.plot}>
        {ticks.map((t) => (
          <i key={t} className={t === 0 ? styles.base : styles.gridline} style={{ bottom: `${round((t / top) * 100)}%` }} />
        ))}
        {behind}
        <div className={styles.slots}>
          {data.map((d, i) => {
            const back = n - 1 - i;
            const isNamed = back % every === 0;
            return (
              <div key={`${d.label}-${i}`} className={styles.slot}>
                {marks(d, i)}
                {isNamed && (
                  <span className={`${styles.xLabel} ${n > 5 && (back / every) % 2 === 1 ? styles.xLabelAlt : ""} ${i === n - 1 && n > 13 ? styles.xLabelEnd : ""}`}>
                    {d.label}
                  </span>
                )}
                {/* The box opens toward the middle, beside the week it is about. One week fills the plot: its box is inside. */}
                <span className={`${styles.tip} ${n === 1 ? styles.tipIn : i < n / 2 ? styles.tipRight : styles.tipLeft}`}>
                  <b>{d.tip.title}</b>
                  {d.tip.lines.map((l) => (
                    <span key={l.name} className={styles.tipLine}>
                      {l.className && <i className={`${styles.swatch} ${l.className}`} />}
                      <span>{l.name}</span>
                      <strong>{l.value}</strong>
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The numbers of a chart as a table, newest week first. */
export function NumbersTable({ label, head, rows, testId }: { label: string; head: string[]; rows: Array<Array<string>>; testId?: string }) {
  return (
    <details className={styles.numbers}>
      <summary>Numbers</summary>
      <div className={`${styles.tableWrap} ${styles.numbersWrap}`} tabIndex={0} role="region" aria-label={label}>
        <table className={styles.table} data-testid={testId}>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i > 0 ? styles.num : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((cells, r) => (
              <tr key={`${cells[0]}-${r}`}>
                {cells.map((c, i) => (
                  <td key={head[i]} className={i > 0 ? styles.num : undefined}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/* ------------------------------------------------------------- charts per week */

/** One series over time: a line over a light wash, with a dot on the newest week. */
export function AreaLine({ data, label, testId }: { data: Datum[]; label: string; testId: string }) {
  const n = data.length;
  const ticks = axisTicks(Math.max(0, ...data.map((d) => d.values[0])));
  const top = ticks[ticks.length - 1];
  const x = (i: number) => round(((i + 0.5) / n) * 100);
  const line = data.map((d, i) => `${x(i)},${round(100 - (d.values[0] / top) * 100)}`).join(" ");
  return (
    <Plot
      data={data}
      ticks={ticks}
      label={label}
      testId={testId}
      behind={
        // Stretched to the plot; the stroke keeps its width (usage.module.css).
        <svg className={styles.lineArt} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={`${x(0)},100 ${line} ${x(n - 1)},100`} className={styles.area} />
          <polyline points={line} className={styles.line} />
        </svg>
      }
      marks={(d, i) => <i className={`${styles.dot} ${i === n - 1 ? styles.dotEnd : ""}`} style={{ bottom: `${round((d.values[0] / top) * 100)}%` }} />}
    />
  );
}

/** Two or more series side by side per week, on one shared count axis. */
export function GroupedColumns({ data, series, label, testId }: { data: Datum[]; series: Series[]; label: string; testId: string }) {
  const ticks = axisTicks(Math.max(0, ...data.flatMap((d) => d.values)));
  const top = ticks[ticks.length - 1];
  return (
    <Plot
      data={data}
      ticks={ticks}
      label={label}
      testId={testId}
      marks={(d) => (
        <span className={styles.columns}>
          {d.values.map((v, j) => (
            <i key={series[j].name} className={`${styles.column} ${series[j].className}`} style={tall(v, top)} />
          ))}
        </span>
      )}
    />
  );
}

/** Parts of one total per week, one on the other: the first series stands on the axis. The newest week shows its total. */
export function StackedColumns({ data, series, label, testId }: { data: Datum[]; series: Series[]; label: string; testId: string }) {
  const total = (d: Datum) => d.values.reduce((a, b) => a + b, 0);
  const ticks = axisTicks(Math.max(0, ...data.map(total)));
  const top = ticks[ticks.length - 1];
  return (
    <Plot
      data={data}
      ticks={ticks}
      label={label}
      testId={testId}
      marks={(d, i) => (
        <span className={styles.columns}>
          <span className={styles.pile} style={tall(total(d), top)}>
            {i === data.length - 1 && total(d) > 0 && <span className={styles.cap}>{formatCount(total(d))}</span>}
            {d.values.map((v, j) => (v > 0 ? <i key={series[j].name} className={series[j].className} style={{ flexGrow: v }} /> : null))}
          </span>
        </span>
      )}
    />
  );
}

/* ------------------------------------------------------ small trends, no axis */

/** A running total as a small line for a tile, as wide as the tile. Needs 2+ points. */
export function SparkLine({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const top = Math.max(1, ...values);
  const y = (v: number) => round(100 - (v / top) * 100);
  const line = values.map((v, i) => `${round((i / (values.length - 1)) * 100)},${y(v)}`).join(" ");
  return (
    <div className={styles.spark} role="img" aria-label={label} title={label}>
      <svg className={styles.lineArt} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,100 ${line} 100,100`} className={styles.area} />
        <polyline points={line} className={styles.line} />
      </svg>
      <i className={`${styles.dot} ${styles.dotEnd} ${styles.sparkEnd}`} style={{ bottom: `${100 - y(values[values.length - 1])}%` }} />
    </div>
  );
}

export interface SparkWeek {
  /** null: nothing was measured that week, which is not the same as 0. */
  value: number | null;
  title: string;
}

/** One small column per week, the newest one darker: for a number that is not a running total. Needs 2+ weeks. */
export function SparkColumns({ weeks, label, className, className2 }: { weeks: SparkWeek[]; label: string; className?: string; className2?: string }) {
  if (weeks.length < 2) return null;
  const top = Math.max(1e-9, ...weeks.map((w) => w.value ?? 0));
  const fill = className ?? styles.bg1;
  return (
    <div className={`${styles.spark} ${styles.sparkColumns} ${weeks.length > 26 ? styles.dense : ""}`} role="img" aria-label={label}>
      {weeks.map((w, i) => (
        <span key={i} title={w.title}>
          <i className={i === weeks.length - 1 ? (className2 ?? fill) : fill} style={tall(w.value ?? 0, top)} />
        </span>
      ))}
    </div>
  );
}

export interface TrendCell {
  key: string;
  label: string;
  /** One count per week, oldest first. */
  values: number[];
  /** What the cell counts, for its hover. */
  title: string;
  /** usage.module.css class with the colour of the columns. */
  className: string;
}

/**
 * Several counts side by side, each with its total and small columns per week on its own scale: how
 * many of this per week, not a comparison between cells.
 */
export function TrendCells({ cells, weeks, label }: { cells: TrendCell[]; weeks: string[]; label: string }) {
  return (
    <ul className={styles.cells} data-cells={cells.length} aria-label={label}>
      {cells.map((c) => (
        <li key={c.key} className={styles.cell} title={c.title}>
          <span className={styles.cellLabel}>{c.label}</span>
          <strong className={styles.cellValue}>{formatCount(c.values.reduce((s, v) => s + v, 0))}</strong>
          <SparkColumns
            className={c.className}
            label={`${c.label} per week: ${c.values.join(", ")}`}
            weeks={c.values.map((v, i) => ({ value: v, title: `${weeks[i] ?? ""}: ${formatCount(v)}` }))}
          />
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------ horizontal bars */

export interface BarRow {
  key: string;
  label: ReactNode;
  n: number;
  title: string;
  muted?: boolean;
}

/** A bar as long as its share of the largest value, with the value at its tip. */
export function Bar({ n, max, muted }: { n: number; max: number; muted?: boolean }) {
  return (
    <span className={styles.barTrack}>
      {n > 0 && <i className={`${styles.bar} ${muted ? styles.bgMuted : styles.bg1}`} style={{ "--share": (n / max).toFixed(4) } as CSSProperties} />}
      <span className={styles.barValue}>{formatCount(n)}</span>
    </span>
  );
}

/** Ranked horizontal bars. `columns` puts a long list in two columns on a wide screen, read downwards. */
export function HBars({ rows, label, columns = 1 }: { rows: BarRow[]; label: string; columns?: 1 | 2 }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul
      className={`${styles.hbars} ${columns === 2 ? styles.hbars2 : ""}`}
      style={columns === 2 ? ({ "--rows": Math.ceil(rows.length / 2) } as CSSProperties) : undefined}
      aria-label={label}
    >
      {rows.map((r) => (
        <li key={r.key} className={styles.hbar} title={r.title}>
          <span className={styles.hbarLabel}>{r.label}</span>
          <Bar n={r.n} max={max} muted={r.muted} />
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------------------------------------- stacked bar */

export interface Segment {
  key: string;
  name: string;
  n: number;
  className: string;
}

/** Part-to-whole in one bar, with a 2px gap between the parts and a legend with counts. */
export function StackedBar({ segments, label }: { segments: Segment[]; label: string }) {
  const total = segments.reduce((s, x) => s + x.n, 0);
  const share = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
  return (
    <div className={styles.stack}>
      <div className={styles.stackBar} role="img" aria-label={label}>
        {segments.map((s) =>
          s.n > 0 ? <i key={s.key} className={s.className} style={{ flexGrow: s.n }} title={`${s.name}: ${formatCount(s.n)} (${share(s.n)}%)`} /> : null,
        )}
      </div>
      <ul className={styles.legend}>
        {segments.map((s) => (
          <li key={s.key} title={`${s.name}: ${formatCount(s.n)} of ${formatCount(total)}`}>
            <i className={`${styles.swatch} ${s.className}`} />
            <span>{s.name}</span>
            <strong className={styles.legendValue}>{formatCount(s.n)}</strong>
            <span className={styles.legendPct}>{share(s.n)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
