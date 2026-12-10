import Shell from "@/app/components/shell/Shell";
import { DEMO_PRIVATE_NOTE } from "@/lib/demo";

/** A private page on a demo: a short note, never a sign-in wall. */
export default function DemoPrivate({ title, titleClassName = "page-title" }: { title: string; titleClassName?: string }) {
  return (
    <Shell>
      <h1 className={titleClassName}>{title}</h1>
      <div className="empty-state">
        <p>{DEMO_PRIVATE_NOTE}</p>
      </div>
    </Shell>
  );
}
