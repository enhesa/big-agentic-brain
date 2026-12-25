/**
 * What a prompt asks, without what a tool put in front of it. Not every prompt is typed by a
 * person: a scheduler, another agent or the client itself sends some, with a first line of its own
 * (`[Scheduler: job "nightly" sent this prompt, not the user.]`, `<scheduled-task name="nightly">`).
 * Searched as sent, every such prompt finds the same memories about schedulers.
 */

/** Claude Code's notice that a background command or agent ended: nobody asked for anything. */
export function isBackgroundNotice(prompt: string): boolean {
  return /^\s*(?:<task-notification\b|\[SYSTEM NOTIFICATION\b)/.test(prompt);
}

/**
 * True for a text that starts with a tag only a tool writes: a name of two words or more, with
 * attributes (`<view-context id="7"> {"mode": ...`). `<input type="date"> loses its value` is a
 * person's question about HTML, so a one-word tag stays. For a prompt kept on one line, where
 * ownWords finds no first line to take off.
 */
export function startsWithToolTag(text: string): boolean {
  const inside = /^\s*<[a-z]+(?:-[a-z]+)+\s([^<>]*)>/.exec(text)?.[1];
  return inside !== undefined && inside.includes("=");
}

/** The most lines taken off the front, and the longest one that counts as a tool's line. */
const WRAPPERS_MAX = 4;
const WRAPPER_LINE_MAX = 600;

/** True when the line is one [note]: its first bracket closes at its very end. "[Bug] It fails [E42]" is a title. */
function isNote(line: string): boolean {
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "[") depth++;
    else if (line[i] === "]") depth--;
    if (depth === 0) return i > 0 && i === line.length - 1;
  }
  return false;
}

/**
 * The prompt's own words. A first line that is only a [note], or only a tag that says more than its
 * name (`<scheduled-task name="nightly">`, `<note/>`), is a tool's. When the tag is closed further on, the
 * words after it are the task; with none after it, the ones inside. A bare <task> or <context> is how
 * people structure a prompt: it stays. Cheap on a pasted log of any size: it looks at first lines
 * only and splits nothing.
 */
export function ownWords(prompt: string): string {
  let text = prompt.trim();
  for (let i = 0; i < WRAPPERS_MAX; i++) {
    const end = text.indexOf("\n");
    if ((end < 0 ? text.length : end) > WRAPPER_LINE_MAX) break;
    const first = (end < 0 ? text : text.slice(0, end)).trim();
    const rest = end < 0 ? "" : text.slice(end + 1).trim();
    const tag = /^<([a-z][a-z-]*)(?:\s[^<>]*|\/)>$/.exec(first);
    if (tag) {
      const close = rest.indexOf(`</${tag[1]}>`);
      const after = close < 0 ? "" : rest.slice(close + tag[1].length + 3).trim();
      text = after || (close < 0 ? rest : rest.slice(0, close).trim());
    } else if (isNote(first)) {
      text = rest;
    } else {
      break;
    }
  }
  return text;
}
