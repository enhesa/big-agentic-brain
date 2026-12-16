import Shell from "@/app/components/shell/Shell";
import { DEMO_PRIVATE_NOTE } from "@/lib/demo";
import { DEMO_CONTENT } from "@/lib/demo-seed";

// These two read the sample file, never the database: messages and reminders are private, and
// a demo page is public.
const nameOf = (email: string): string => DEMO_CONTENT.people.find((p) => p.email === email)?.name ?? email;

/** The sample threads, in the order of the sample file. Read-only: the demo has no reader to send as. */
export function demoThreads(): { subject: string; messages: { from: string; to: string; body: string }[] }[] {
  return DEMO_CONTENT.messages
    .filter((m) => !m.thread)
    .map((root) => ({
      subject: root.subject ?? "(no subject)",
      messages: DEMO_CONTENT.messages
        .filter((m) => m.key === root.key || m.thread === root.key)
        // A reply names no recipient: it goes to the other person of the thread.
        .map((m) => ({ from: nameOf(m.from), to: nameOf(m.to ?? (m.from === root.from ? (root.to ?? root.from) : root.from)), body: m.body })),
    }));
}

/** The sample tasks. */
export function demoTodos(): { title: string; body: string; owner: string; due: string | null }[] {
  return DEMO_CONTENT.todos.map((t) => ({ title: t.title, body: t.body, owner: nameOf(t.owner), due: t.dueAt }));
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
