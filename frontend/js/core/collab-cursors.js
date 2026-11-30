const CURSOR_COLORS = [
  "var(--color-action-primary)",
  "var(--color-role-editor)",
  "var(--color-role-owner)",
  "var(--color-presence-pink)",
  "var(--color-warning)",
];
const CURSOR_INTERVAL_MS = 100;
const MAX_CURSOR_OFFSET = 10_000;
const MIRROR_PROPERTIES = [
  "boxSizing",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textAlign",
  "textIndent",
  "textTransform",
  "direction",
  "writingMode",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "tabSize",
];

export class CollabCursors {
  constructor({ root, getCanEdit, getClient, getPresenceName }) {
    this.root = root;
    this.getCanEdit = getCanEdit;
    this.getClient = getClient;
    this.getPresenceName = getPresenceName;
    this.cursors = new Map();
    this.pendingCursor = null;
    this.sendTimer = null;
    this.lastSentAt = 0;

    this.onSelectionChange = () => this.updateFromSelection();
    this.onWindowResize = () => this.renderAll();
    document.addEventListener("selectionchange", this.onSelectionChange);
    window.addEventListener("resize", this.onWindowResize);
    root.addEventListener("focusin", (event) => {
      if (this.getTextarea(event.target)) {
        this.updateFromSelection();
      }
    });
    root.addEventListener("focusout", () => {
      window.setTimeout(() => {
        if (!this.getTextarea(document.activeElement)) {
          this.queueCursor(null, 0);
        } else {
          this.updateFromSelection();
        }
      }, 0);
    });
    root.addEventListener("input", (event) => this.onTextareaChange(event));
    root.addEventListener("click", (event) => this.onTextareaChange(event));
    root.addEventListener("keyup", (event) => this.onTextareaChange(event));
    root.addEventListener("scroll", (event) => {
      if (this.getTextarea(event.target)) {
        this.renderParagraph(Number(event.target.dataset.paragraphId));
      }
    }, true);
  }

  welcome() {
    this.cursors.clear();
    this.renderAll();
    if (this.getTextarea(document.activeElement)) {
      this.updateFromSelection();
    }
  }

  presenceLeft(userId) {
    this.cursors.delete(userId);
    this.renderAll();
  }

  cursor(message) {
    const userId = message?.user_id;
    if (typeof userId !== "string" || userId === this.getClient()?.userId) {
      return;
    }
    if (
      message.paragraph_id !== null &&
      (!Number.isSafeInteger(message.paragraph_id) || message.paragraph_id < 1)
    ) {
      return;
    }
    if (
      !Number.isSafeInteger(message.offset) ||
      message.offset < 0 ||
      message.offset > MAX_CURSOR_OFFSET
    ) {
      return;
    }
    if (message.paragraph_id === null) {
      this.cursors.delete(userId);
    } else {
      this.cursors.set(userId, {
        paragraphId: message.paragraph_id,
        offset: message.offset,
      });
    }
    this.renderAll();
  }

  paragraphUpdated(paragraphId) {
    for (const [userId, cursor] of this.cursors) {
      if (cursor.paragraphId === paragraphId) {
        this.cursors.delete(userId);
      }
    }
    this.renderParagraph(paragraphId);
  }

  reconcileParagraphs(paragraphIds) {
    const ids = new Set(paragraphIds);
    for (const [userId, cursor] of this.cursors) {
      if (!ids.has(cursor.paragraphId)) {
        this.cursors.delete(userId);
      }
    }
    this.renderAll();
  }

  renderAll() {
    this.root.querySelectorAll(".document-paragraph__cursors").forEach((layer) => {
      layer.replaceChildren();
    });
    const byParagraph = new Map();
    for (const [userId, cursor] of this.cursors) {
      if (!byParagraph.has(cursor.paragraphId)) {
        byParagraph.set(cursor.paragraphId, []);
      }
      byParagraph.get(cursor.paragraphId).push([userId, cursor.offset]);
    }
    for (const [paragraphId, cursors] of byParagraph) {
      this.renderParagraph(paragraphId, cursors);
    }
  }

  renderParagraph(paragraphId, cursors = null) {
    const article = this.root.querySelector(
      `.document-paragraph[data-paragraph-id="${paragraphId}"]`,
    );
    const textarea = article?.querySelector("textarea[data-paragraph-id]");
    const layer = article?.querySelector(".document-paragraph__cursors");
    if (!textarea || !layer) {
      return;
    }
    const paragraphCursors = cursors ?? [...this.cursors]
      .filter(([, cursor]) => cursor.paragraphId === paragraphId)
      .map(([userId, cursor]) => [userId, cursor.offset]);
    layer.replaceChildren();
    if (paragraphCursors.length === 0) {
      return;
    }

    const mirror = createMirror(textarea);
    const fragment = document.createDocumentFragment();
    for (const [userId, offset] of paragraphCursors) {
      const marker = document.createElement("span");
      marker.className = "document-cursor";
      marker.style.setProperty("--collab-cursor-color", cursorColor(userId));
      const name = this.getPresenceName(userId) || "інший користувач";
      marker.setAttribute("title", name);
      marker.setAttribute("aria-label", name);

      mirror.replaceChildren(
        document.createTextNode(textarea.value.slice(0, Math.min(offset, textarea.value.length))),
      );
      const caret = document.createElement("span");
      caret.className = "document-cursor__mirror-caret";
      caret.textContent = "\u200b";
      mirror.append(caret);
      document.body.append(mirror);
      const caretRect = caret.getBoundingClientRect();
      const mirrorRect = mirror.getBoundingClientRect();
      marker.style.left = `${caretRect.left - mirrorRect.left - textarea.scrollLeft}px`;
      marker.style.top = `${caretRect.top - mirrorRect.top - textarea.scrollTop}px`;
      marker.style.height = `${caretRect.height}px`;
      const markerTop = caretRect.top - mirrorRect.top - textarea.scrollTop;
      if (markerTop < 0 || markerTop > textarea.clientHeight) {
        mirror.remove();
        continue;
      }
      fragment.append(marker);
      mirror.remove();
    }
    layer.append(fragment);
  }

  onTextareaChange(event) {
    if (this.getTextarea(event.target)) {
      this.updateFromSelection();
      this.renderParagraph(Number(event.target.dataset.paragraphId));
    }
  }

  updateFromSelection() {
    const textarea = this.getTextarea(document.activeElement);
    if (textarea && this.getCanEdit()) {
      this.queueCursor(
        Number(textarea.dataset.paragraphId),
        Math.min(textarea.selectionStart, MAX_CURSOR_OFFSET),
      );
    }
  }

  queueCursor(paragraphId, offset) {
    if (!this.getCanEdit()) {
      return;
    }
    this.pendingCursor = { paragraph_id: paragraphId, offset };
    if (this.sendTimer !== null) {
      return;
    }
    const delay = Math.max(0, CURSOR_INTERVAL_MS - (Date.now() - this.lastSentAt));
    this.sendTimer = window.setTimeout(() => {
      this.sendTimer = null;
      const client = this.getClient();
      if (!client || client.state !== "online" || !this.pendingCursor) {
        return;
      }
      const message = this.pendingCursor;
      this.pendingCursor = null;
      this.lastSentAt = Date.now();
      client.send({ type: "cursor", ...message });
    }, delay);
  }

  getTextarea(target) {
    const textarea = target?.closest?.("textarea[data-paragraph-id]");
    return textarea && this.root.contains(textarea) ? textarea : null;
  }
}

function createMirror(textarea) {
  const mirror = document.createElement("div");
  const computed = window.getComputedStyle(textarea);
  for (const property of MIRROR_PROPERTIES) {
    mirror.style[property] = computed[property];
  }
  const scrollbarWidth = textarea.offsetWidth - textarea.clientWidth
    - Number.parseFloat(computed.borderLeftWidth)
    - Number.parseFloat(computed.borderRightWidth);
  mirror.style.paddingRight = `${Number.parseFloat(computed.paddingRight) + scrollbarWidth}px`;
  mirror.style.position = "fixed";
  mirror.style.left = "-10000px";
  mirror.style.top = "0";
  mirror.style.width = `${textarea.getBoundingClientRect().width}px`;
  mirror.style.height = "auto";
  mirror.style.minHeight = "0";
  mirror.style.maxHeight = "none";
  mirror.style.overflow = "visible";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = computed.overflowWrap;
  mirror.style.wordBreak = computed.wordBreak;
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  return mirror;
}

function cursorColor(userId) {
  let hash = 0;
  for (let index = 0; index < userId.length; index += 1) {
    hash = (hash * 31 + userId.charCodeAt(index)) % 1_000_000_007;
  }
  return CURSOR_COLORS[hash % CURSOR_COLORS.length];
}

// File was created by Copilot, verified and modified by Kozynska Anastasia
