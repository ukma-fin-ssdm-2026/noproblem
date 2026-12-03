import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  getActiveParagraph,
  getEnterAction,
  getFormatToolbarState,
  getOrderedParagraphNumber,
  normalizeParagraphFormat,
  paragraphFormatClassName,
  rollbackRejectedParagraphFormat,
  shouldPreserveParagraphContent,
  splitParagraphAt,
  toggleParagraphFormat,
} from "./paragraph-format.mjs";
import { ParagraphLocks } from "./paragraph-locks.js";

function createParagraphLocks() {
  return new ParagraphLocks({
    root: {},
    getCanEdit: () => true,
    getClient: () => ({ userId: "current-user" }),
    getPresenceName: () => undefined,
  });
}

test("ordered numbering restarts after a different paragraph type", () => {
  const paragraphs = [
    { id: 1, format_type: "ordered" },
    { id: 2, format_type: "ordered" },
    { id: 3, format_type: "quote" },
    { id: 4, format_type: "ordered" },
  ];

  assert.equal(getOrderedParagraphNumber(paragraphs, 1), 1);
  assert.equal(getOrderedParagraphNumber(paragraphs, 2), 2);
  assert.equal(getOrderedParagraphNumber(paragraphs, 4), 1);
});

test("a one-item ordered sequence starts at one", () => {
  assert.equal(
    getOrderedParagraphNumber([{ id: 7, format_type: "ordered" }], 7),
    1,
  );
});

test("clicking an active block format returns to normal", () => {
  assert.equal(toggleParagraphFormat("normal", "normal"), "normal");
  for (const formatType of ["h1", "bullet", "ordered", "quote"]) {
    assert.equal(toggleParagraphFormat(formatType, formatType), "normal");
  }
  assert.equal(toggleParagraphFormat("normal", "quote"), "quote");
});

test("FR-034 toggles H1 for the active paragraph", () => {
  assert.equal(toggleParagraphFormat("normal", "h1"), "h1");
  assert.equal(toggleParagraphFormat("h1", "h1"), "normal");
});

test("format classes come only from the whitelist", () => {
  assert.equal(
    paragraphFormatClassName("ordered"),
    "document-paragraph--ordered",
  );
  assert.equal(
    paragraphFormatClassName("unknown"),
    "document-paragraph--normal",
  );
  assert.equal(normalizeParagraphFormat("<img>"), "normal");
});

test("Enter chooses native handling, list exit, or list continuation", () => {
  assert.deepEqual(getEnterAction("quote", "text", 2), { kind: "native" });
  assert.deepEqual(getEnterAction("bullet", "", 0), { kind: "exit-list" });
  assert.deepEqual(getEnterAction("bullet", " \t ", 1), {
    kind: "exit-list",
  });
  assert.deepEqual(getEnterAction("ordered", "text", 0), {
    kind: "continue-list",
    caret: 0,
  });
  assert.deepEqual(getEnterAction("bullet", "text", 2), {
    kind: "continue-list",
    caret: 2,
  });
  assert.deepEqual(getEnterAction("bullet", "text", 4), {
    kind: "continue-list",
    caret: 4,
  });
});

test("Enter clamps an invalid caret to the content bounds", () => {
  assert.deepEqual(getEnterAction("bullet", "text", -1), {
    kind: "continue-list",
    caret: 0,
  });
  assert.deepEqual(getEnterAction("bullet", "text", null), {
    kind: "continue-list",
    caret: 4,
  });
});

test("list splitting handles the beginning, middle, and end", () => {
  assert.deepEqual(splitParagraphAt("abc", 0), {
    before: "",
    after: "abc",
  });
  assert.deepEqual(splitParagraphAt("abc", 1), {
    before: "a",
    after: "bc",
  });
  assert.deepEqual(splitParagraphAt("abc", 3), {
    before: "abc",
    after: "",
  });
  assert.deepEqual(splitParagraphAt("", 0), {
    before: "",
    after: "",
  });
});

test("list splitting replaces a selected range", () => {
  assert.deepEqual(splitParagraphAt("abXYcd", 2, 4), {
    before: "ab",
    after: "cd",
  });
});

test("list splitting preserves Unicode and snaps left inside a surrogate pair", () => {
  assert.deepEqual(splitParagraphAt("A😀B", 2), {
    before: "A",
    after: "😀B",
  });
  assert.deepEqual(splitParagraphAt("котик 🐈‍⬛", 6), {
    before: "котик ",
    after: "🐈‍⬛",
  });
});

test("list splitting enforces the 10,000-code-point content limit", () => {
  const maximum = "😀".repeat(10_000);
  assert.deepEqual(splitParagraphAt(maximum, maximum.length), {
    before: maximum,
    after: "",
  });
  assert.throws(
    () => splitParagraphAt(`${maximum}x`, maximum.length),
    RangeError,
  );
});

test("list splitting rejects invalid selection bounds", () => {
  assert.throws(() => splitParagraphAt("abc", 2, 1), RangeError);
  assert.throws(() => splitParagraphAt("abc", 4), RangeError);
});

test("active paragraph selection returns null for an absent paragraph", () => {
  const paragraph = { id: 3, format_type: "h1" };
  assert.equal(getActiveParagraph([paragraph], 3), paragraph);
  assert.equal(getActiveParagraph([paragraph], 9), null);
  assert.equal(getActiveParagraph([paragraph], null), null);
});

test("toolbar buttons are disabled without edit access, a paragraph, or its lock", () => {
  for (const { options, ariaPressed } of [
    {
      options: { canEdit: false, paragraph: { format_type: "h1" } },
      ariaPressed: "true",
    },
    { options: { canEdit: true, paragraph: null }, ariaPressed: "false" },
    {
      options: {
        canEdit: true,
        paragraph: { format_type: "h1" },
        foreignLocked: true,
      },
      ariaPressed: "true",
    },
  ]) {
    const state = getFormatToolbarState(options);
    assert.equal(state.buttons.h1.disabled, true);
    assert.equal(state.buttons.h1.ariaPressed, ariaPressed);
  }
});

test("toolbar exposes the active format with aria-pressed", () => {
  const state = getFormatToolbarState({
    canEdit: true,
    paragraph: { format_type: "ordered" },
    foreignLocked: false,
  });

  assert.equal(state.buttons.ordered.disabled, false);
  assert.equal(state.buttons.ordered.ariaPressed, "true");
  assert.equal(state.buttons.quote.ariaPressed, "false");
});

test("toolbar buttons are disabled while a format update is pending", () => {
  const state = getFormatToolbarState({
    canEdit: true,
    paragraph: { format_type: "quote" },
    foreignLocked: false,
    busy: true,
  });

  assert.equal(state.buttons.quote.disabled, true);
  assert.equal(state.buttons.quote.ariaPressed, "true");
});

test("pending local text is protected from remote paragraph refreshes", () => {
  assert.equal(
    shouldPreserveParagraphContent({
      isFocused: true,
      hasLocalLock: false,
      hasPendingSave: false,
    }),
    false,
  );
  assert.equal(
    shouldPreserveParagraphContent({
      isFocused: false,
      hasLocalLock: false,
      hasPendingSave: true,
    }),
    true,
  );
  assert.equal(
    shouldPreserveParagraphContent({
      isFocused: true,
      hasLocalLock: true,
      hasPendingSave: false,
    }),
    true,
  );
  assert.equal(
    shouldPreserveParagraphContent({
      isFocused: false,
      hasLocalLock: false,
      hasPendingSave: false,
    }),
    false,
  );
});

test("a rejected format change rolls back without undoing a later format", () => {
  assert.equal(
    rollbackRejectedParagraphFormat("quote", "quote", "normal"),
    "normal",
  );
  assert.equal(
    rollbackRejectedParagraphFormat("h1", "quote", "normal"),
    "h1",
  );
});

test("paragraph lock state identifies foreign and unknown locks", () => {
  const locks = createParagraphLocks();
  locks.online = true;
  locks.locks.set(1, "other-user");
  locks.locks.set(2, "current-user");
  locks.unknownLocks.add(3);
  locks.restConflicts.add(4);

  assert.equal(locks.isLockedByOther(1), true);
  assert.equal(locks.isLockedByOther(2), false);
  assert.equal(locks.isLockedByOther(3), true);
  assert.equal(locks.isLockedByOther(4), true);
});

test("paragraph content is sent through the textarea text value, not HTML", async () => {
  const source = await readFile(
    new URL("../pages/document.js", import.meta.url),
    "utf8",
  );
  const untrustedText = "<img src=x onerror=alert(1)>";
  const paragraph = { content: untrustedText };
  const textarea = { value: "" };
  textarea.value = paragraph.content;

  assert.match(source, /textarea\.value = paragraph\.content;/);
  assert.doesNotMatch(
    source,
    /\b(?:innerHTML|insertAdjacentHTML|eval)\b/,
  );
  assert.equal(textarea.value, untrustedText);
});

test("document rendering imports its Unicode offset converter", async () => {
  const source = await readFile(
    new URL("../pages/document.js", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /import\s*\{[^}]*\butf16ToCodePointOffset\b[^}]*\}\s*from "\.\.\/core\/inline-formats\.mjs"/s,
  );
});

//p.s. File was created with Copilot assistance and reviewed by Olha Bidochka