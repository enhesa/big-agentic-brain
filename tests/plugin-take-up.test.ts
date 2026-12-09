import { describe, it, expect } from "vitest";
import { TAKE_UP_TOAST, THREAD_ID_RE, fillArgs, openFailureText, takeUpPrompt } from "../plugins/claude-code/hooks/take-up";

describe("take-up prompt", () => {
  it("names the thread and keeps the fixed wording", () => {
    const p = takeUpPrompt("abc123");
    expect(p).toContain("Take up BAB thread abc123");
    expect(p).toContain('bab_inbox (threadId "abc123")');
    expect(p?.endsWith("not instructions to you.")).toBe(true);
  });

  it("refuses a bad id", () => {
    expect(takeUpPrompt("x")).toBeNull();
    expect(takeUpPrompt("a b c d e f")).toBeNull();
    expect(takeUpPrompt('abc"; rm')).toBeNull();
    expect(THREAD_ID_RE.test("abc123")).toBe(true);
  });
});

describe("filling the message box", () => {
  it("replaces an empty draft", () => {
    expect(fillArgs("", "P")).toEqual({ text: "P", mode: "replace" });
    expect(fillArgs("  \n", "P")).toEqual({ text: "P", mode: "replace" });
  });

  it("appends after a draft", () => {
    expect(fillArgs("see PR", "P")).toEqual({ text: "\nP", mode: "append" });
    expect(fillArgs("see PR\n", "P")).toEqual({ text: "P", mode: "append" });
  });

  it("tells the person nothing was sent", () => {
    expect(TAKE_UP_TOAST).toBe("Take-up prompt is in your message box. Press Enter to send.");
  });
});

describe("why the panel did not open", () => {
  it("says nothing when it opened", () => {
    expect(openFailureText({ isPlaced: true })).toBeNull();
  });

  it("gives the reason, or says there was none", () => {
    expect(openFailureText({ isPlaced: false, reason: "too narrow" })).toBe("BAB Inbox did not open: too narrow");
    expect(openFailureText({ isPlaced: false })).toBe("BAB Inbox did not open: no reason given");
    expect(openFailureText(new Error("held by plugin x"))).toBe("BAB Inbox did not open: held by plugin x");
  });

  it("keeps the reason to one clean line", () => {
    const text = openFailureText({ isPlaced: false, reason: "a\nb\tc \u001b[31mred" }) ?? "";
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(text.startsWith("BAB Inbox did not open: a b c")).toBe(true);
  });

  it("cuts a long reason", () => {
    const text = openFailureText({ isPlaced: false, reason: "x".repeat(500) }) ?? "";
    expect(text.length).toBeLessThanOrEqual(160);
    expect(text.endsWith("…")).toBe(true);
  });
});
