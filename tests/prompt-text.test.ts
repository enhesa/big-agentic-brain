import { describe, it, expect } from "vitest";
import { isBackgroundNotice, ownWords, startsWithToolTag } from "../lib/prompt-text";

const TASK = "The invoice export skips VAT lines for the bravo region.\nCan you fix it?";

describe("ownWords: the task behind a tool's line", () => {
  it("leaves a typed prompt alone", () => {
    for (const text of [
      TASK,
      "[bug] the export skips VAT lines",
      "[nightly] drain the queue",
      "<Button> does not render since the update",
      "<my-widget> does not render since the update",
      "Fix this:\n<div>\nhello\n</div>",
      "[\n  1,\n  2\n]\nwhy does this not parse?",
      // A typed title or error line that starts and ends with a bracket.
      "[Bug] Invoice export fails with code [E1234]\n\nplease fix",
      "[ERROR] Invoice export failed: region missing [E42]\n    at run",
      "[build] export failed in [plugin:import-analysis]",
      // Bare tags are the person's own structure.
      `<task>\n${TASK}\n</task>\n<constraints>\nDo not push\n</constraints>`,
      `<instructions>\n${TASK}\n</instructions>\nthanks`,
      "<error>\nTypeError: total is undefined\n</error>\nfix this",
    ]) {
      expect(ownWords(text), text).toBe(text);
    }
  });

  it("drops a first line that is only a note in brackets", () => {
    expect(ownWords(`[Scheduler: job "nightly [eu]" sent this prompt, not the user.]\n\n${TASK}`)).toBe(TASK);
    expect(ownWords(`\n  [Board: the agent in "Billing" sent this, not the user.]  \r\n${TASK}\n`)).toBe(TASK);
  });

  it("drops a first line that is only a tag, with or without its closing tag", () => {
    expect(ownWords(`<scheduled-task name="nightly" file="a.md">\n${TASK}`)).toBe(TASK);
    expect(ownWords(`<attached-note/>\n${TASK}`)).toBe(TASK);
    expect(ownWords(`<agent-message from="billing">\n${TASK}\n</agent-message>`)).toBe(TASK);
  });

  it("takes the words after a closed block, not the block", () => {
    expect(ownWords(`<page-context page="42">\n{"mode":"edit","tab":"7"}\n</page-context>\n${TASK}`)).toBe(TASK);
  });

  it("takes off several lines in a row, and only those", () => {
    expect(ownWords(`[Board: sent by the agent in "Billing".]\n<page-context page="42">\n{}\n</page-context>\n${TASK}`)).toBe(TASK);
  });

  it("answers an empty text when nothing else is there", () => {
    expect(ownWords("[The user attached a file without any text of their own.]")).toBe("");
    expect(ownWords('<page-context page="42">')).toBe("");
    expect(ownWords("   ")).toBe("");
  });

  it("stays quick on a pasted log of a megabyte", () => {
    const log = `[2026-01-01 10:00:00]\n${"GET /health 200 in 3 ms\n".repeat(45_000)}`;
    const long = `<${"a".repeat(1_000_000)}`;
    const started = performance.now();
    expect(ownWords(log).startsWith("GET /health")).toBe(true);
    expect(ownWords(long)).toBe(long);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("startsWithToolTag", () => {
  it("knows a prompt that a tool wrapped and that was kept on one line", () => {
    expect(startsWithToolTag('<page-context id="7"> {"mode":"edit"} </page-context> what is on this page')).toBe(true);
    expect(startsWithToolTag("  <view-context page=42 cut off")).toBe(false); // no end of the tag: not known for sure
    expect(startsWithToolTag("<view-context page=42> cut off")).toBe(true);
  });

  it("leaves what a person types alone", () => {
    for (const text of ["<Button> does not render", "<my-widget> has no height", "a < b and c > d", "why does <div class=\"x\"> not show?", '<input type="date"> loses its value', "<div class='x'> overflows", "x = <y>", ""]) {
      expect(startsWithToolTag(text), text).toBe(false);
    }
  });

  it("stays quick on a long text that never closes the tag", () => {
    const started = performance.now();
    for (const long of [`<a-b ${"b=".repeat(60_000)}`, `<a${"-a".repeat(60_000)}`]) expect(startsWithToolTag(long)).toBe(false);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("isBackgroundNotice", () => {
  it("knows the client's notice that a background command ended", () => {
    expect(isBackgroundNotice("<task-notification>\n<status>completed</status>\n</task-notification>")).toBe(true);
    expect(isBackgroundNotice("[SYSTEM NOTIFICATION - NOT USER INPUT]\nA background command ended.")).toBe(true);
  });

  it("is not fooled by a prompt about one", () => {
    expect(isBackgroundNotice("Why do I get a <task-notification> after every build?")).toBe(false);
    expect(isBackgroundNotice("[system] notification bell does not ring")).toBe(false);
  });
});
