export class ParagraphLocks {
  constructor({
    root,
    getCanEdit,
    getClient,
    getPresenceName,
    getIsBusy = () => false,
  }) {
    this.root = root;
    this.getCanEdit = getCanEdit;
    this.getClient = getClient;
    this.getPresenceName = getPresenceName;
    this.getIsBusy = getIsBusy;
    this.online = false;
    this.locks = new Map();
    this.localGrants = new Set();
    this.pending = new Set();
    this.pendingReleases = new Set();
    this.restConflicts = new Set();
    this.forbidden = new Set();
    this.unknownLocks = new Set();
  }

  setOnline(online) {
    this.online = online;
    if (!online) {
      this.locks.clear();
      this.localGrants.clear();
      this.pending.clear();
      this.pendingReleases.clear();
      this.restConflicts.clear();
      this.forbidden.clear();
      this.unknownLocks.clear();
    }
    this.applyAll();
  }

  welcome(locks) {
    this.locks = new Map();
    this.localGrants.clear();
    this.pending.clear();
    this.pendingReleases.clear();
    this.restConflicts.clear();
    this.forbidden.clear();
    this.unknownLocks.clear();
    for (const [rawParagraphId, userId] of Object.entries(locks ?? {})) {
      const paragraphId = Number(rawParagraphId);
      if (Number.isSafeInteger(paragraphId) && paragraphId > 0 && typeof userId === "string") {
        this.locks.set(paragraphId, userId);
      }
    }
    this.applyAll();

    const textarea = this.root.querySelector("textarea[data-paragraph-id]:focus");
    if (textarea) {
      this.acquire(Number(textarea.dataset.paragraphId));
    }
  }

  lockChanged(message) {
    const paragraphId = message?.paragraph_id;
    const userId = message?.user_id;
    if (!Number.isSafeInteger(paragraphId) || paragraphId < 1) {
      return;
    }
    if (userId === null) {
      this.locks.delete(paragraphId);
      this.restConflicts.delete(paragraphId);
      this.localGrants.delete(paragraphId);
      this.pending.delete(paragraphId);
      this.forbidden.delete(paragraphId);
      this.unknownLocks.delete(paragraphId);
    } else if (typeof userId === "string") {
      this.locks.set(paragraphId, userId);
      this.unknownLocks.delete(paragraphId);
      this.forbidden.delete(paragraphId);
      if (userId !== this.getClient()?.userId) {
        this.localGrants.delete(paragraphId);
        this.pending.delete(paragraphId);
      }
    } else {
      return;
    }
    this.applyParagraph(paragraphId);

    if (userId === null && this.isFocused(paragraphId)) {
      this.acquire(paragraphId);
    }
  }

  lockGranted(message) {
    const paragraphId = message?.paragraph_id;
    if (!Number.isSafeInteger(paragraphId) || paragraphId < 1) {
      return;
    }
    this.pending.delete(paragraphId);
    this.localGrants.add(paragraphId);
    this.applyParagraph(paragraphId);
  }

  lockDenied(message) {
    const paragraphId = message?.paragraph_id;
    if (!Number.isSafeInteger(paragraphId) || paragraphId < 1) {
      return;
    }
    this.pending.delete(paragraphId);
    this.localGrants.delete(paragraphId);
    if (message.reason === "locked" && typeof message.holder === "string") {
      this.locks.set(paragraphId, message.holder);
      this.unknownLocks.delete(paragraphId);
    } else if (message.reason === "locked") {
      this.unknownLocks.add(paragraphId);
    } else if (message.reason === "forbidden") {
      this.forbidden.add(paragraphId);
    }
    this.applyParagraph(paragraphId);
  }

  retryAcquire(paragraphId) {
    this.localGrants.delete(paragraphId);
    this.acquire(paragraphId);
  }

  markRestConflict(paragraphId) {
    this.restConflicts.add(paragraphId);
    this.applyParagraph(paragraphId);
  }

  focusIn(event) {
    const textarea = event.target.closest("textarea[data-paragraph-id]");
    if (!textarea || !this.root.contains(textarea) || !this.getCanEdit() || !this.online) {
      return;
    }
    this.acquire(Number(textarea.dataset.paragraphId));
  }

  async focusOut(textarea, flushLiveEdit, flushSave) {
    if (!textarea || !this.root.contains(textarea) || !this.getCanEdit()) {
      return;
    }
    const paragraphId = Number(textarea.dataset.paragraphId);
    await flushLiveEdit(paragraphId);
    const saved = await flushSave(paragraphId);
    if (this.root.contains(textarea) && document.activeElement === textarea) {
      return;
    }

    if (!saved) {
      this.pendingReleases.add(paragraphId);
      return;
    }
    this.release(paragraphId);
  }

  releasePendingAfterSave() {
    for (const paragraphId of this.pendingReleases) {
      this.pendingReleases.delete(paragraphId);
      if (!this.isFocused(paragraphId)) {
        this.release(paragraphId);
      }
    }
  }

  release(paragraphId) {
    this.localGrants.delete(paragraphId);
    this.pending.delete(paragraphId);
    if (this.online) {
      this.getClient()?.send({ type: "lock.release", paragraph_id: paragraphId });
    }
    this.applyParagraph(paragraphId);
  }

  isLocallyGranted(paragraphId) {
    return this.online && this.localGrants.has(paragraphId);
  }

  isLockedByOther(paragraphId) {
    if (!this.online) {
      return false;
    }
    const holder = this.locks.get(paragraphId);
    return (
      this.unknownLocks.has(paragraphId) ||
      this.restConflicts.has(paragraphId) ||
      (typeof holder === "string" && holder !== this.getClient()?.userId)
    );
  }

  applyAll() {
    this.root.querySelectorAll(".document-paragraph[data-paragraph-id]").forEach((article) => {
      this.applyParagraph(Number(article.dataset.paragraphId));
    });
  }

  retainParagraphs(paragraphIds) {
    const existingIds = new Set(paragraphIds);
    for (const paragraphId of this.localGrants) {
      if (!existingIds.has(paragraphId)) {
        this.getClient()?.send({ type: "lock.release", paragraph_id: paragraphId });
      }
    }
    for (const locks of [
      this.locks,
      this.localGrants,
      this.pending,
      this.pendingReleases,
      this.restConflicts,
      this.forbidden,
      this.unknownLocks,
    ]) {
      for (const paragraphId of [...locks.keys()]) {
        if (!existingIds.has(paragraphId)) {
          locks.delete(paragraphId);
        }
      }
    }
    this.applyAll();
  }

  applyParagraph(paragraphId) {
    const article = this.root.querySelector(
      `.document-paragraph[data-paragraph-id="${paragraphId}"]`,
    );
    if (!article) {
      return;
    }

    const client = this.getClient();
    const holder = this.locks.get(paragraphId);
    const foreignLock = this.online && (
      this.unknownLocks.has(paragraphId) ||
      (typeof holder === "string" && holder !== client?.userId)
    );
    const conflict = this.restConflicts.has(paragraphId);
    const locked = foreignLock || conflict;
    const textarea = article.querySelector("textarea[data-paragraph-id]");
    const focused = textarea === document.activeElement;
    const waitingForGrant = this.online && focused && !this.localGrants.has(paragraphId);

    article.classList.toggle("document-paragraph--locked", locked);
    const status = article.querySelector(".document-paragraph__lock-status");
    if (status) {
      status.hidden = !locked;
      status.textContent = conflict
        ? "Цей абзац зараз редагує інший користувач"
        : foreignLock
          ? `Редагує ${this.getPresenceName(holder) ?? "інший користувач"}`
          : "";
    }
    if (textarea) {
      textarea.readOnly =
        !this.getCanEdit() ||
        this.getIsBusy(paragraphId) ||
        locked ||
        this.forbidden.has(paragraphId) ||
        waitingForGrant;
      const formattedText = article.querySelector(
        ".document-paragraph__formatted-text",
      );
      if (formattedText) {
        formattedText.style.pointerEvents = textarea.readOnly ? "none" : "auto";
      }
    }
    article.querySelectorAll(".document-paragraph__controls button").forEach((button) => {
      button.disabled = locked || button.dataset.baseDisabled === "true";
    });
  }

  isFocused(paragraphId) {
    const textarea = this.root.querySelector(
      `textarea[data-paragraph-id="${paragraphId}"]`,
    );
    return textarea === document.activeElement;
  }

  acquire(paragraphId) {
    if (
      !this.getCanEdit() ||
      !this.online ||
      !Number.isSafeInteger(paragraphId) ||
      paragraphId < 1 ||
      this.localGrants.has(paragraphId)
    ) {
      return;
    }
    const client = this.getClient();
    this.pending.add(paragraphId);
    this.applyParagraph(paragraphId);
    if (!client?.send({ type: "lock.acquire", paragraph_id: paragraphId })) {
      this.pending.delete(paragraphId);
      this.localGrants.delete(paragraphId);
      this.setOnline(false);
    }
  }
}

// File was created by Copilot, verified and modified by Kozynska Anastasia
