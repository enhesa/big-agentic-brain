import { describe, it, expect } from "vitest";
import { MAIL_NOTICE_KEY, MAIL_NOTICE_TITLE, newMailText } from "../plugins/claude-code/hooks/notice";

describe("new mail notice", () => {
  it("names the sender and the subject", () => {
    expect(newMailText(["Jane", "Bob"], "Review the acme change")).toBe("Jane: Review the acme change");
  });

  it("says who wrote when there is no subject", () => {
    expect(newMailText(["Jane"], null)).toBe("Jane wrote you on BAB");
    expect(newMailText(["Jane"], "  ")).toBe("Jane wrote you on BAB");
  });

  it("falls back to a colleague when the sender is unknown", () => {
    expect(newMailText([], "Hi")).toBe("A colleague: Hi");
    expect(newMailText([""], undefined)).toBe("A colleague wrote you on BAB");
  });

  it("keeps colleague text to one clean, short line", () => {
    const text = newMailText(["Ja\nne"], `a\tb\u001b[31m${"x".repeat(500)}`);
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(text.length).toBeLessThanOrEqual(240);
  });

  it("has a fixed title and key, so a newer notice replaces an older one", () => {
    expect(MAIL_NOTICE_TITLE).toBe("BAB message");
    expect(MAIL_NOTICE_KEY).toBe("bab-new-mail");
  });
});
