const FORMAT_CLASS_BY_TYPE = Object.freeze({
  normal: "document-paragraph--normal",
  h1: "document-paragraph--h1",
  bullet: "document-paragraph--bullet",
  ordered: "document-paragraph--ordered",
  quote: "document-paragraph--quote",
});

const FORMAT_LABEL_BY_TYPE = Object.freeze({
  normal: "Звичайний текст",
  h1: "Заголовок H1",
  bullet: "Маркований список",
  ordered: "Нумерований список",
  quote: "Цитата",
});

const LIST_FORMAT_TYPES = new Set(["bullet", "ordered"]);

export const MAX_PARAGRAPH_LENGTH = 10_000;

export const PARAGRAPH_FORMAT_TYPES = Object.freeze(
  Object.keys(FORMAT_CLASS_BY_TYPE),
);
export const PARAGRAPH_FORMAT_CLASS_NAMES = Object.freeze(
  Object.values(FORMAT_CLASS_BY_TYPE),
);

export function isParagraphFormat(formatType) {
  return Object.hasOwn(FORMAT_CLASS_BY_TYPE, formatType);
}

export function normalizeParagraphFormat(formatType) {
  return isParagraphFormat(formatType) ? formatType : "normal";
}

export function paragraphFormatClassName(formatType) {
  return FORMAT_CLASS_BY_TYPE[normalizeParagraphFormat(formatType)];
}

export function paragraphFormatLabel(formatType) {
  return FORMAT_LABEL_BY_TYPE[normalizeParagraphFormat(formatType)];
}

export function toggleParagraphFormat(currentFormat, requestedFormat) {
  const current = normalizeParagraphFormat(currentFormat);
  const requested = normalizeParagraphFormat(requestedFormat);
  return current === requested ? "normal" : requested;
}

export function getOrderedParagraphNumber(paragraphs, paragraphId) {
  let orderedNumber = 0;
  for (const paragraph of paragraphs ?? []) {
    if (paragraph.format_type === "ordered") {
      orderedNumber += 1;
    } else {
      orderedNumber = 0;
    }
    if (paragraph.id === paragraphId) {
      return orderedNumber;
    }
  }
  return 1;
}

export function getEnterAction(formatType, content, caret) {
  if (!LIST_FORMAT_TYPES.has(formatType) || typeof content !== "string") {
    return { kind: "native" };
  }
  if (content.trim() === "") {
    return { kind: "exit-list" };
  }

  const position = Number.isSafeInteger(caret)
    ? Math.min(Math.max(caret, 0), content.length)
    : content.length;
  return { kind: "continue-list", caret: position };
}

export function splitParagraphAt(content, selectionStart, selectionEnd = selectionStart) {
  if (typeof content !== "string") {
    throw new TypeError("Paragraph content must be a string.");
  }
  if (Array.from(content).length > MAX_PARAGRAPH_LENGTH) {
    throw new RangeError("Paragraph content exceeds the maximum length.");
  }
  if (
    !Number.isSafeInteger(selectionStart) ||
    !Number.isSafeInteger(selectionEnd) ||
    selectionStart < 0 ||
    selectionEnd < selectionStart ||
    selectionEnd > content.length
  ) {
    throw new RangeError("Selection is outside the paragraph content.");
  }

  const start = snapBeforeSurrogatePair(content, selectionStart);
  const end = snapBeforeSurrogatePair(content, selectionEnd);
  return {
    before: content.slice(0, start),
    after: content.slice(end),
  };
}

export function shouldPreserveParagraphContent({
  isFocused,
  hasLocalLock,
  hasPendingSave,
}) {
  return Boolean(hasPendingSave || (isFocused && hasLocalLock));
}

export function rollbackRejectedParagraphFormat(
  currentFormat,
  rejectedFormat,
  previousFormat,
) {
  return currentFormat === rejectedFormat
    ? normalizeParagraphFormat(previousFormat)
    : normalizeParagraphFormat(currentFormat);
}

function snapBeforeSurrogatePair(content, offset) {
  const previous = content.charCodeAt(offset - 1);
  const current = content.charCodeAt(offset);
  const betweenSurrogates =
    previous >= 0xd800 &&
    previous <= 0xdbff &&
    current >= 0xdc00 &&
    current <= 0xdfff;
  return betweenSurrogates ? offset - 1 : offset;
}

export function getActiveParagraph(paragraphs, paragraphId) {
  if (!Number.isSafeInteger(paragraphId)) {
    return null;
  }
  return (
    paragraphs?.find((paragraph) => paragraph.id === paragraphId) ?? null
  );
}

export function getFormatToolbarState({
  formatType,
  paragraph,
  canEdit,
  foreignLocked,
  busy = false,
}) {
  const activeFormat = normalizeParagraphFormat(
    paragraph?.format_type ?? formatType,
  );
  const disabled =
    !canEdit || !paragraph || Boolean(foreignLocked) || Boolean(busy);
  const buttons = Object.fromEntries(
    PARAGRAPH_FORMAT_TYPES.map((type) => [
      type,
      {
        disabled,
        ariaPressed: String(type === activeFormat),
      },
    ]),
  );
  return { formatType: activeFormat, buttons };
}
//p.s. File was created with Copilot assistance and reviewed by Olha Bidochka
