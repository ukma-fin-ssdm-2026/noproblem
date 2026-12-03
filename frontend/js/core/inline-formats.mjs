import { splitParagraphAt } from "./paragraph-format.mjs";

const MARKS = new Set(["bold", "italic"]);

export function normalizeInlineFormats(content, formats) {
  if (typeof content !== "string" || !Array.isArray(formats)) {
    throw new TypeError("Invalid inline formats.");
  }
  const grouped = new Map([
    ["bold", []],
    ["italic", []],
  ]);
  for (const range of formats) {
    if (
      !range ||
      typeof range !== "object" ||
      !Number.isSafeInteger(range.start) ||
      !Number.isSafeInteger(range.end) ||
      !MARKS.has(range.mark) ||
      range.start < 0 ||
      range.end <= range.start ||
      range.end > Array.from(content).length
    ) {
      throw new RangeError("Inline format range is invalid.");
    }
    grouped.get(range.mark).push([range.start, range.end]);
  }

  const normalized = [];
  for (const [mark, spans] of grouped) {
    spans.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    const merged = [];
    for (const [start, end] of spans) {
      const previous = merged.at(-1);
      if (previous && start <= previous[1]) {
        previous[1] = Math.max(previous[1], end);
      } else {
        merged.push([start, end]);
      }
    }
    for (const [start, end] of merged) {
      normalized.push({ start, end, mark });
    }
  }
  return normalized.sort(
    (left, right) =>
      left.start - right.start ||
      left.end - right.end ||
      left.mark.localeCompare(right.mark),
  );
}

export function utf16ToCodePointOffset(content, offset) {
  const bounded = Math.min(Math.max(offset, 0), content.length);
  const previous = content.charCodeAt(bounded - 1);
  const current = content.charCodeAt(bounded);
  const betweenSurrogates =
    previous >= 0xd800 &&
    previous <= 0xdbff &&
    current >= 0xdc00 &&
    current <= 0xdfff;
  const safeOffset = betweenSurrogates ? bounded - 1 : bounded;
  return Array.from(content.slice(0, safeOffset)).length;
}

export function codePointToUtf16Offset(content, offset) {
  return Array.from(content).slice(0, Math.max(0, offset)).join("").length;
}

export function toggleInlineFormat(content, formats, selectionStart, selectionEnd, mark) {
  if (!MARKS.has(mark)) {
    throw new TypeError("Unsupported inline format mark.");
  }
  const current = normalizeInlineFormats(content, formats);
  const start = utf16ToCodePointOffset(content, selectionStart);
  const end = utf16ToCodePointOffset(content, selectionEnd);
  if (start >= end) {
    return current;
  }

  const markRanges = current.filter((range) => range.mark === mark);
  let coveredUntil = start;
  for (const range of markRanges) {
    if (range.end <= coveredUntil) {
      continue;
    }
    if (range.start > coveredUntil) {
      break;
    }
    coveredUntil = Math.max(coveredUntil, range.end);
    if (coveredUntil >= end) {
      break;
    }
  }
  const fullyMarked = coveredUntil >= end;
  const updated = current.filter((range) => range.mark !== mark);
  if (fullyMarked) {
    for (const range of markRanges) {
      if (range.start < start) {
        updated.push({
          start: range.start,
          end: Math.min(range.end, start),
          mark,
        });
      }
      if (range.end > end) {
        updated.push({
          start: Math.max(range.start, end),
          end: range.end,
          mark,
        });
      }
    }
  } else {
    updated.push({ start, end, mark });
  }
  return normalizeInlineFormats(content, updated);
}

export function getInlineFormatState(
  content,
  formats,
  selectionStart,
  selectionEnd,
  mark,
) {
  const start = utf16ToCodePointOffset(content, selectionStart);
  const end = utf16ToCodePointOffset(content, selectionEnd);
  if (start >= end) {
    return "none";
  }
  const markRanges = normalizeInlineFormats(content, formats).filter(
    (range) => range.mark === mark,
  );
  let coveredUntil = start;
  let overlaps = false;
  for (const range of markRanges) {
    if (range.end <= start || range.start >= end) {
      continue;
    }
    overlaps = true;
    if (range.start > coveredUntil) {
      return "mixed";
    }
    coveredUntil = Math.max(coveredUntil, range.end);
    if (coveredUntil >= end) {
      return "all";
    }
  }
  return overlaps ? "mixed" : "none";
}

export function getInlineFormatToolbarState({
  content = "",
  formats = [],
  selectionStart = 0,
  selectionEnd = 0,
  canEdit,
  paragraph,
  foreignLocked,
  busy = false,
}) {
  const disabled =
    !canEdit ||
    !paragraph ||
    Boolean(foreignLocked) ||
    Boolean(busy) ||
    selectionStart === selectionEnd;
  const buttons = Object.fromEntries(
    [...MARKS].map((mark) => {
      const state = getInlineFormatState(
        content,
        formats,
        selectionStart,
        selectionEnd,
        mark,
      );
      return [
        mark,
        {
          disabled,
          ariaPressed:
            state === "all" ? "true" : state === "mixed" ? "mixed" : "false",
        },
      ];
    }),
  );
  return { buttons };
}

export function transformInlineFormats(previousContent, nextContent, formats) {
  const previous = Array.from(previousContent);
  const next = Array.from(nextContent);
  const current = normalizeInlineFormats(previousContent, formats);
  let prefix = 0;
  while (
    prefix < previous.length &&
    prefix < next.length &&
    previous[prefix] === next[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < previous.length - prefix &&
    suffix < next.length - prefix &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oldEnd = previous.length - suffix;
  const newEnd = next.length - suffix;
  const delta = next.length - previous.length;
  const transformed = [];

  for (const range of current) {
    const leftEnd = Math.min(range.end, prefix);
    if (range.start < leftEnd) {
      transformed.push({ ...range, end: leftEnd });
    }
    const rightStart = Math.max(range.start, oldEnd);
    if (rightStart < range.end) {
      transformed.push({
        ...range,
        start: rightStart + delta,
        end: range.end + delta,
      });
    }
    const replacesMarkedSelection =
      newEnd > prefix &&
      range.start <= prefix &&
      range.end >= oldEnd &&
      oldEnd > prefix;
    const insertsInsideMark =
      newEnd > prefix &&
      oldEnd === prefix &&
      range.start < prefix &&
      range.end > prefix;
    if (replacesMarkedSelection || insertsInsideMark) {
      transformed.push({
        start: prefix,
        end: newEnd,
        mark: range.mark,
      });
    }
  }
  return normalizeInlineFormats(nextContent, transformed);
}

export function splitInlineFormats(
  content,
  formats,
  selectionStart,
  selectionEnd = selectionStart,
) {
  const split = splitParagraphAt(content, selectionStart, selectionEnd);
  const splitAt = utf16ToCodePointOffset(content, selectionStart);
  const removedEnd = utf16ToCodePointOffset(content, selectionEnd);
  const before = [];
  const after = [];
  for (const range of normalizeInlineFormats(content, formats)) {
    const leftEnd = Math.min(range.end, splitAt);
    if (range.start < leftEnd) {
      before.push({ ...range, end: leftEnd });
    }
    const rightStart = Math.max(range.start, removedEnd);
    if (rightStart < range.end) {
      after.push({
        ...range,
        start: rightStart - removedEnd,
        end: range.end - removedEnd,
      });
    }
  }
  return {
    before: split.before,
    after: split.after,
    beforeInlineFormats: normalizeInlineFormats(split.before, before),
    afterInlineFormats: normalizeInlineFormats(split.after, after),
  };
}

export function getInlineRuns(content, formats) {
  const characters = Array.from(content);
  const ranges = normalizeInlineFormats(content, formats);
  const events = new Map();
  for (const range of ranges) {
    const start = events.get(range.start) ?? [];
    start.push([range.mark, 1]);
    events.set(range.start, start);
    const end = events.get(range.end) ?? [];
    end.push([range.mark, -1]);
    events.set(range.end, end);
  }

  const active = new Map([
    ["bold", 0],
    ["italic", 0],
  ]);
  const runs = [];
  for (let index = 0; index < characters.length; index += 1) {
    for (const [mark, delta] of events.get(index) ?? []) {
      active.set(mark, active.get(mark) + delta);
    }
    const state = {
      bold: active.get("bold") > 0,
      italic: active.get("italic") > 0,
    };
    const previous = runs.at(-1);
    if (previous && previous.bold === state.bold && previous.italic === state.italic) {
      previous.text += characters[index];
    } else {
      runs.push({ text: characters[index], ...state });
    }
  }
  return runs;
}

// p.s. File was created by Copilot and reviewed by Olha Bidochka