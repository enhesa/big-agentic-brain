import { describe, it, expect } from "vitest";
import { TAKE_UP_TOAST, fillArgs, openFailureText, takeUpPrompt, takeUpWith, type TakeUpDeps } from "../plugins/claude-code/hooks/take-up";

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
  });
});

describe("filling the message box", () => {
  it("never replaces: a box read as empty may still hold text", () => {
    expect(fillArgs("", "P")).toEqual({ text: "P", mode: "append" });
    expect(fillArgs("  \n", "P")).toEqual({ text: "P", mode: "append" });
  });

  it("appends after a draft", () => {
    expect(fillArgs("see PR", "Q")).toEqual({ text: "\nQ", mode: "append" });
    expect(fillArgs("see PR\n", "Q")).toEqual({ text: "Q", mode: "append" });
  });

  it("does not add the prompt twice", () => {
    expect(fillArgs("P", "P")).toBeNull();
    expect(fillArgs("see PR\nP", "P")).toBeNull();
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

describe("taking up a thread", () => {
  const ID = "abc123";
  const PROMPT = takeUpPrompt(ID)!;
  function deps(over: Partial<TakeUpDeps> = {}) {
    const calls: string[] = [];
    const filledWith: unknown[] = [];
    const d: TakeUpDeps = {
      read: async () => ({ text: "" }),
      fill: async args => {
        filledWith.push(args);
        return { isFilled: true };
      },
      copy: async () => {
        calls.push("copy");
      },
      done: async () => {
        calls.push("done");
      },
      ...over,
    };
    return { d, calls, filledWith };
  }

  it("fills the box and says so", async () => {
    const { d, calls, filledWith } = deps();
    expect(await takeUpWith(ID, d)).toBe("filled");
    expect(filledWith).toEqual([{ text: PROMPT, mode: "append" }]);
    expect(calls).toEqual(["done"]);
  });

  it("falls back to copy when the box refuses", async () => {
    const { d, calls } = deps({ fill: async () => ({ isFilled: false }) });
    expect(await takeUpWith(ID, d)).toBe("copied");
    expect(calls).toEqual(["copy"]);
  });

  it("falls back to copy when fill or read rejects", async () => {
    const a = deps({
      fill: async () => {
        throw new Error("x");
      },
    });
    expect(await takeUpWith(ID, a.d)).toBe("copied");
    expect(a.calls).toEqual(["copy"]);
    const b = deps({
      read: async () => {
        throw new Error("x");
      },
    });
    expect(await takeUpWith(ID, b.d)).toBe("copied");
    expect(b.calls).toEqual(["copy"]);
  });

  it("does not fill again when the prompt is already there", async () => {
    const { d, calls, filledWith } = deps({ read: async () => ({ text: `note\n${PROMPT}` }) });
    expect(await takeUpWith(ID, d)).toBe("filled");
    expect(filledWith).toEqual([]);
    expect(calls).toEqual(["done"]);
  });

  it("does nothing for a bad id", async () => {
    const { d, calls, filledWith } = deps();
    expect(await takeUpWith("x", d)).toBe("refused");
    expect(filledWith).toEqual([]);
    expect(calls).toEqual([]);
  });
});
