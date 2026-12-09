import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { MAIL_NOTICE_KEY, MAIL_NOTICE_TITLE, newMailText, notificationsOn } from "../plugins/claude-code/hooks/notice";

describe("desktop notification setting", () => {
  it("is off unless the person turned it on", () => {
    expect(notificationsOn(undefined)).toBe(false);
    expect(notificationsOn("")).toBe(false);
    expect(notificationsOn("off")).toBe(false);
    expect(notificationsOn("yes")).toBe(false);
    expect(notificationsOn("on")).toBe(true);
  });

  it("is declared in the manifest as off or on, off by default", () => {
    const manifest = JSON.parse(readFileSync("plugins/claude-code/.claude-plugin/plugin.json", "utf8"));
    const field = manifest.userConfig.desktop_notifications;
    expect(field.type).toBe("string");
    expect(field.options).toEqual(["off", "on"]);
    expect(field.default).toBe("off");
  });
});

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
