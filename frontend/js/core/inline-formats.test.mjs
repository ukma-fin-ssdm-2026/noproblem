import assert from "node:assert/strict";
import test from "node:test";

import {
  getInlineFormatState,
  getInlineFormatToolbarState,
  getInlineRuns,
  normalizeInlineFormats,
  splitInlineFormats,
  toggleInlineFormat,
  transformInlineFormats,
  utf16ToCodePointOffset,
} from "./inline-formats.mjs";

test("normalizes overlapping ranges separately for each allowed mark", () => {
  assert.deepEqual(
    normalizeInlineFormats("abcdef", [
      { start: 0, end: 3, mark: "bold" },
      { start: 2, end: 5, mark: "bold" },
      { start: 1, end: 4, mark: "italic" },
    ]),
    [
      { start: 0, end: 5, mark: "bold" },
      { start: 1, end: 4, mark: "italic" },
    ],
  );
});

test("rejects unknown marks and ranges outside Unicode code-point bounds", () => {
  assert.throws(
    () => normalizeInlineFormats("x", [{ start: 0, end: 1, mark: "html" }]),
    RangeError,
  );
  assert.throws(
    () => normalizeInlineFormats("😀", [{ start: 0, end: 2, mark: "bold" }]),
    RangeError,
  );
});

test("converts browser UTF-16 selections to Unicode code-point offsets", () => {
  assert.equal(utf16ToCodePointOffset("a😀b", 1), 1);
  assert.equal(utf16ToCodePointOffset("a😀b", 3), 2);
  assert.equal(utf16ToCodePointOffset("a😀b", 2), 1);
});

test("toggles bold and italic on selected text, including overlapping marks", () => {
  const content = "abc";
  const bold = toggleInlineFormat(content, [], 0, 2, "bold");
  assert.deepEqual(bold, [{ start: 0, end: 2, mark: "bold" }]);
  assert.deepEqual(toggleInlineFormat(content, bold, 0, 2, "bold"), []);
  assert.deepEqual(
    toggleInlineFormat(content, bold, 1, 3, "italic"),
    [
      { start: 0, end: 2, mark: "bold" },
      { start: 1, end: 3, mark: "italic" },
    ],
  );
});

test("reports none, mixed, and fully formatted selection states", () => {
  const formats = [{ start: 0, end: 2, mark: "bold" }];
  assert.equal(getInlineFormatState("abcd", formats, 2, 4, "bold"), "none");
  assert.equal(getInlineFormatState("abcd", formats, 1, 3, "bold"), "mixed");
  assert.equal(getInlineFormatState("abcd", formats, 0, 2, "bold"), "all");
});

test("inline toolbar is disabled without an editable selected paragraph", () => {
  const noParagraph = getInlineFormatToolbarState({
    canEdit: true,
    paragraph: null,
    selectionStart: 0,
    selectionEnd: 1,
  });
  assert.equal(noParagraph.buttons.bold.disabled, true);

  const guest = getInlineFormatToolbarState({
    canEdit: false,
    paragraph: { id: 1 },
    content: "x",
    selectionStart: 0,
    selectionEnd: 1,
  });
  assert.equal(guest.buttons.italic.disabled, true);

  const foreignLock = getInlineFormatToolbarState({
    canEdit: true,
    paragraph: { id: 1 },
    content: "x",
    selectionStart: 0,
    selectionEnd: 1,
    foreignLocked: true,
  });
  assert.equal(foreignLock.buttons.bold.disabled, true);
});

test("transforms ranges around insertion, replacement, and deletion", () => {
  const content = "abcd";
  const formats = [{ start: 1, end: 3, mark: "bold" }];
  assert.deepEqual(
    transformInlineFormats(content, "abXcd", formats),
    [{ start: 1, end: 4, mark: "bold" }],
  );
  assert.deepEqual(
    transformInlineFormats(content, "aXd", formats),
    [{ start: 1, end: 2, mark: "bold" }],
  );
  assert.deepEqual(
    transformInlineFormats(content, "ad", formats),
    [],
  );
});

test("splits text and formatting by Unicode selection boundaries", () => {
  assert.deepEqual(
    splitInlineFormats(
      "a😀bc",
      [
        { start: 0, end: 2, mark: "bold" },
        { start: 1, end: 4, mark: "italic" },
      ],
      3,
    ),
    {
      before: "a😀",
      after: "bc",
      beforeInlineFormats: [
        { start: 0, end: 2, mark: "bold" },
        { start: 1, end: 2, mark: "italic" },
      ],
      afterInlineFormats: [{ start: 0, end: 2, mark: "italic" }],
    },
  );
});

test("renders markup-looking content as literal text runs", () => {
  const content = '<img src=x onerror=alert(1)>';
  assert.deepEqual(getInlineRuns(content, []), [
    { text: content, bold: false, italic: false },
  ]);
});


// p.s. File was created by Copilot and reviewed by Olha Bidochka