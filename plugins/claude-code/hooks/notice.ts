// What the person is told when new BAB mail arrives: the same line for the in-app toast and the
// desktop notification. Pure, so tests/plugin-notice.test.ts covers it.
import { clean } from './take-up'

/** Heads the desktop notification. */
export const MAIL_NOTICE_TITLE = 'BAB message'
/** One key for every new-mail notification, so a newer one replaces the one still showing. */
export const MAIL_NOTICE_KEY = 'bab-new-mail'

/** "Jane: subject", or "Jane wrote you on BAB" without one. Colleague text is cleaned and cut. */
export function newMailText(from: readonly string[], subject: string | null | undefined): string {
  const who = clean(from[0], 40) || 'A colleague'
  const about = clean(subject, 200)
  return about ? `${who}: ${about}` : `${who} wrote you on BAB`
}

/**
 * Whether the person turned desktop notifications on (the `desktop_notifications` setting).
 * Off unless it reads exactly "on": a notification outside the app is opt-in.
 */
export function notificationsOn(value: unknown): boolean {
  return value === 'on'
}
