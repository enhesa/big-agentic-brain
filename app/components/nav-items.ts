/**
 * The primary navigation, in one place. Both bars, the landing page's and the inner pages', draw it
 * with app/components/shell/NavLinks.tsx (same navbar on all pages).
 *
 * `narrow` marks the pages that keep their place in the bar on a narrow screen, where one line holds
 * the logo and about three words. The others stand under More there.
 *
 * Every item is a plain link. There is no call-to-action pill: a button in the nav implied
 * one of these was more important than the others, which it is not.
 *
 * "How it works" (/docs) and Feedback (/feedback) are not here on purpose: they live in the
 * homepage footer next to News. There is no Chats item: the /conversations list page is gone,
 * and the Inbox (/inbox) is the way to read threads.
 */
export type NavItem = { href: string; label: string; narrow?: boolean };

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/memory", label: "Memory", narrow: true },
  { href: "/inbox", label: "Inbox", narrow: true },
  { href: "/reminders", label: "Reminders" },
  { href: "/tasks", label: "Tasks", narrow: true },
  { href: "/changelog", label: "News" },
  { href: "/usage", label: "Usage" },
  { href: "/live", label: "Live" },
  { href: "/#get-started", label: "Get started" },
];
