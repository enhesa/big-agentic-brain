import Shell from "@/app/components/shell/Shell";
import { DEMO_PRIVATE_NOTE } from "@/lib/demo";
import { getDb } from "@/lib/db";

interface ThreadRow { id: string; subject: string | null }
interface MessageRow { thread_id: string; from_name: string; to_name: string; body: string }
interface TodoRow { title: string; body: string | null; owner_name: string; due_at: string | null }

/** The sample threads, oldest first. Read-only: the demo has no reader to send as. */
export function demoThreads(): { subject: string; messages: { from: string; to: string; body: string }[] }[] {
  const db = getDb();
  const threads = db.prepare("SELECT id, subject FROM threads ORDER BY created_at, rowid LIMIT 10").all() as unknown as ThreadRow[];
  const messages = db
    .prepare(
      `SELECT m.thread_id, COALESCE(f.name, m.from_id) AS from_name, COALESCE(t.name, m.to_id) AS to_name, m.body
       FROM messages m LEFT JOIN users f ON f.id = m.from_id LEFT JOIN users t ON t.id = m.to_id
       ORDER BY m.created_at, m.rowid`,
    )
    .all() as unknown as MessageRow[];
  return threads.map((t) => ({
    subject: t.subject ?? "(no subject)",
    messages: messages.filter((m) => m.thread_id === t.id).map((m) => ({ from: m.from_name, to: m.to_name, body: m.body })),
  }));
}

/** The sample tasks. */
export function demoTodos(): { title: string; body: string; owner: string; due: string | null }[] {
  const rows = getDb()
    .prepare("SELECT t.title, t.body, COALESCE(u.name, t.owner_id) AS owner_name, t.due_at FROM todos t LEFT JOIN users u ON u.id = t.owner_id ORDER BY t.created_at, t.rowid LIMIT 20")
    .all() as unknown as TodoRow[];
  return rows.map((r) => ({ title: r.title, body: r.body ?? "", owner: r.owner_name, due: r.due_at }));
}

const label = (
  <span className="demo-example-label" style={{ display: "inline-block", fontSize: "0.75rem", fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", padding: "2px 8px", borderRadius: 999, border: "1px solid currentColor", opacity: 0.7, marginLeft: 8 }}>
    Example
  </span>
);

/** A private page on a demo: the sample content, read-only and labelled Example. */
export default function DemoExamples({ title, kind, titleClassName = "page-title" }: { title: string; kind: "inbox" | "tasks"; titleClassName?: string }) {
  const threads = kind === "inbox" ? demoThreads() : [];
  const todos = kind === "tasks" ? demoTodos() : [];
  return (
    <Shell>
      <h1 className={titleClassName}>
        {title}
        {label}
      </h1>
      <p className="page-lede">{DEMO_PRIVATE_NOTE} Below is what a sample team sees. It is read-only.</p>
      {kind === "inbox" ? (
        <ul className="demo-examples" style={{ listStyle: "none", padding: 0, display: "grid", gap: 16 }}>
          {threads.map((t) => (
            <li key={t.subject} className="card" style={{ padding: 16 }}>
              <h2 style={{ fontSize: "1.05rem", margin: "0 0 8px" }}>
                {t.subject}
                {label}
              </h2>
              {t.messages.map((m, i) => (
                <p key={i} style={{ margin: "6px 0" }}>
                  <strong>{m.from}</strong> to {m.to}: {m.body}
                </p>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="demo-examples" style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
          {todos.map((t) => (
            <li key={t.title} className="card" style={{ padding: 16 }}>
              <h2 style={{ fontSize: "1.05rem", margin: "0 0 6px" }}>
                {t.title}
                {label}
              </h2>
              <p style={{ margin: "4px 0" }}>{t.body}</p>
              <p style={{ margin: "4px 0", opacity: 0.7 }}>
                {t.owner}
                {t.due ? `, due ${t.due}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Shell>
  );
}
