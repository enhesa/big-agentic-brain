/**
 * BAB_DEMO: a public read-only instance. Writes are refused, visitor identity
 * is not stored, and search stays open. The sample brain is BAB_SEED_DEMO.
 */
import { config } from "./config";

/** The only identity a demo read runs as. Not a visitor. */
export const DEMO_READER_EMAIL = "demo.reader@example.com";

export const DEMO_WRITE_MESSAGE =
  "This is a read-only demo. Writes are turned off. Run your own brain to save a memory.";

export const DEMO_PRIVATE_NOTE =
  "This page is private on a real brain. This demo does not sign you in, and it keeps nothing about you.";

export function demoMode(): boolean {
  return config().demo;
}
