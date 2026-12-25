/**
 * When the More menu closes, for an event anywhere on the page: on Escape ("refocus": the focus goes
 * back to More), and on a press or a focus outside it. The focus moves out when someone tabs past the
 * last link, and the open sheet would hide where they are.
 */
export function closesMenu(
  e: { type: string; key?: string; target: EventTarget | null },
  menu: Pick<HTMLDetailsElement, "open" | "contains">,
): "close" | "refocus" | null {
  if (!menu.open) return null;
  if (e.type === "keydown") return e.key === "Escape" ? "refocus" : null;
  return menu.contains(e.target as Node | null) ? null : "close";
}
