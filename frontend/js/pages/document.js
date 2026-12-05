import {
  approveAccessRequest,
  changeAccessMode,
  createDocument,
  createParagraph,
  deleteParagraph,
  getDocument,
  getDocumentMembers,
  getVersion,
  listAccessRequests,
  listMyAccessRequests,
  listParagraphs,
  listVersions,
  moveDocumentToTrash,
  renameDocument,
  rejectAccessRequest,
  requestAccess,
  requestEditorRole,
  revokeAccess,
  restoreVersion,
  shareDocument,
  updateParagraph,
} from "../api/documents.js";
import { ApiError } from "../api/client.js";
import { DocumentSaveQueue } from "../core/document-save-queue.js";
import {
  codePointToUtf16Offset,
  getInlineFormatToolbarState,
  getInlineRuns,
  normalizeInlineFormats,
  splitInlineFormats,
  toggleInlineFormat,
  transformInlineFormats,
  utf16ToCodePointOffset,
} from "../core/inline-formats.mjs";
import {
  MAX_PARAGRAPH_LENGTH,
  PARAGRAPH_FORMAT_CLASS_NAMES,
  getActiveParagraph,
  getEnterAction,
  getFormatToolbarState,
  getOrderedParagraphNumber,
  isParagraphFormat,
  normalizeParagraphFormat,
  paragraphFormatClassName,
  paragraphFormatLabel,
  rollbackRejectedParagraphFormat,
  shouldPreserveParagraphContent,
  toggleParagraphFormat,
} from "../core/paragraph-format.mjs";
import { ParagraphLocks } from "../core/paragraph-locks.js";
import { CollabCursors } from "../core/collab-cursors.js";
import {
  mountAppProfile,
  mountAppSidebar,
  setProfile,
  setupLogout,
  showToast,
} from "../core/app-shell.js";

mountAppSidebar("documents");
mountAppProfile();
import { requireAuthenticatedUser } from "../core/guard.js";
import { CollabClient } from "../core/collab-client.js";
import { clearSession } from "../core/session.js";
import { buildLoginUrl } from "../core/return-url.js";

const MAX_TITLE_LENGTH = 100;
const documentId = parseDocumentId();

const elements = {
  createDocument: document.querySelector("#create-document"),
  searchForm: document.querySelector("#workspace-search-form"),
  searchInput: document.querySelector("#workspace-search"),
  toolbarTitle: document.querySelector("#toolbar-title"),
  toolbarSubtitle: document.querySelector("#toolbar-subtitle"),
  presence: document.querySelector("#document-presence"),
  documentTitle: document.querySelector("#document-title"),
  titleError: document.querySelector("#title-error"),
  paragraphList: document.querySelector("#paragraph-list"),
  paragraphsEmpty: document.querySelector("#paragraphs-empty"),
  addParagraph: document.querySelector("#add-paragraph"),
  editorView: document.querySelector("#document-view"),
  formatToolbar: document.querySelector(".format-toolbar"),
  formatToolbarStyle: document.querySelector("#format-toolbar-style"),
  loading: document.querySelector("#document-loading"),
  error: document.querySelector("#document-error"),
  errorMessage: document.querySelector("#document-error-message"),
  loadRetry: document.querySelector("#load-retry"),
  noAccessView: document.querySelector("#document-no-access"),
  noAccessTitle: document.querySelector("#no-access-title"),
  noAccessDescription: document.querySelector("#no-access-description"),
  noAccessStatus: document.querySelector("#no-access-status"),
  noAccessError: document.querySelector("#no-access-error"),
  accessPendingStatus: document.querySelector("#access-pending-status"),
  requestAccessButton: document.querySelector("#request-access-button"),
  retryAccessRequest: document.querySelector("#retry-access-request"),
  retryAccessState: document.querySelector("#retry-access-state"),
  openAccessDocument: document.querySelector("#open-access-document"),
  returnToDocuments: document.querySelector("#return-to-documents"),
  readonlyBanner: document.querySelector("#readonly-banner"),
  readonlyMessage: document.querySelector("#readonly-message"),
  requestRole: document.querySelector("#request-role"),
  accessDetails: document.querySelector("#document-access-details"),
  saveStatus: document.querySelector("#save-status"),
  saveStatusText: document.querySelector("#save-status-text"),
  retrySave: document.querySelector("#retry-save"),
  collabStatus: document.querySelector("#collab-status"),
  collabStatusText: document.querySelector("#collab-status-text"),
  actions: document.querySelector("#document-actions"),
  trashDocument: document.querySelector("#trash-document"),
  trashDialog: document.querySelector("#trash-dialog"),
  trashDescription: document.querySelector("#trash-description"),
  trashConfirm: document.querySelector("#trash-confirm"),
  deleteDialog: document.querySelector("#delete-paragraph-dialog"),
  deleteParagraphConfirm: document.querySelector("#delete-paragraph-confirm"),
  shareButton: document.querySelector("#share-button"),
  shareDialog: document.querySelector("#share-dialog"),
  historyButton: document.querySelector("#history-button"),
  historyDialog: document.querySelector("#history-dialog"),
  historyListLoading: document.querySelector("#history-list-loading"),
  historyListError: document.querySelector("#history-list-error"),
  historyListErrorMessage: document.querySelector("#history-list-error-message"),
  historyListRetry: document.querySelector("#history-list-retry"),
  historyListEmpty: document.querySelector("#history-list-empty"),
  historyVersionsList: document.querySelector("#history-versions-list"),
  historyLoadMore: document.querySelector("#history-load-more"),
  historyPreview: document.querySelector("#history-preview"),
  historyPreviewBack: document.querySelector("#history-preview-back"),
  historyPreviewTitle: document.querySelector("#history-preview-title"),
  historyPreviewParagraphs: document.querySelector("#history-preview-paragraphs"),
  historyRestoreError: document.querySelector("#history-restore-error"),
  historyRestore: document.querySelector("#history-restore"),
  shareAddForm: document.querySelector("#share-add-form"),
  shareEmail: document.querySelector("#share-email"),
  shareEmailError: document.querySelector("#share-email-error"),
  shareRole: document.querySelector("#share-role"),
  shareAddButton: document.querySelector("#share-add-button"),
  shareAddError: document.querySelector("#share-add-error"),
  shareAddErrorMessage: document.querySelector("#share-add-error-message"),
  retryShareAdd: document.querySelector("#retry-share-add"),
  shareMembersCount: document.querySelector("#share-members-count"),
  shareMembers: document.querySelector("#share-members"),
  revokeDialog: document.querySelector("#revoke-access-dialog"),
  revokeDescription: document.querySelector("#revoke-access-description"),
  revokeError: document.querySelector("#revoke-access-error"),
  revokeErrorMessage: document.querySelector("#revoke-access-error-message"),
  revokeConfirm: document.querySelector("#revoke-access-confirm"),
  shareAccessMode: document.querySelector("#share-access-mode"),
  shareAccessTitle: document.querySelector("#share-access-title"),
  shareAccessDescription: document.querySelector("#share-access-description"),
  shareAccessLink: document.querySelector("#share-access-link"),
  copyShareLink: document.querySelector("#copy-share-link"),
  shareTabs: document.querySelector(".share-tabs"),
  shareMembersTab: document.querySelector("#share-members-tab"),
  shareRequestsTab: document.querySelector("#share-requests-tab"),
  shareMembersPanel: document.querySelector("#share-members-panel"),
  shareRequestsPanel: document.querySelector("#share-requests-panel"),
  sharePendingCount: document.querySelector("#share-pending-count"),
  shareRequestsLoading: document.querySelector("#share-requests-loading"),
  shareRequestsError: document.querySelector("#share-requests-error"),
  shareRequestsErrorMessage: document.querySelector("#share-requests-error-message"),
  retryShareRequests: document.querySelector("#retry-share-requests"),
  shareRequestsEmpty: document.querySelector("#share-requests-empty"),
  shareRequestsList: document.querySelector("#share-requests-list"),
};

let historyOffset = 0;
let historyHasMore = false;
let historyPreviewVersionId = null;
let currentDocument = null;
let currentOwnerName = null;
let accessModePending = false;
let currentRole = null;
let currentUserEmail = null;
let currentMembers = null;
let currentAccessRequests = [];
let currentUser = null;
let pendingRevokeUserId = null;
let revocationPending = false;
let shareAddPending = false;
let openMemberRoleMenuId = null;
const memberRoleActions = new Map();
let accessRequestsLoading = false;
let accessRequestsLoadFailed = false;
let accessRequestActionId = null;
let noAccessStatus = "requestable";
let canEdit = false;
let activeParagraphId = null;
let inlineSelection = null;
let inlinePointerSelection = null;
let selectedParagraph = null;
let retryLoad = loadDocument;
let collabClient = null;
const pendingParagraphSplits = new Set();
const pendingParagraphFormatSaves = new Set();
const paragraphFormatRequestVersions = new Map();
const collabPresence = new Map();
const saveQueue = new DocumentSaveQueue({
  onState: (state, error) => {
    showSaveState(state, error);
    if (state === "saved") {
      paragraphLocks.releasePendingAfterSave();
    }
  },
});
const paragraphLocks = new ParagraphLocks({
  root: elements.paragraphList,
  getCanEdit: () => canEdit,
  getClient: () => collabClient,
  getPresenceName: (userId) => collabPresence.get(userId)?.name,
  getIsBusy: (paragraphId) => pendingParagraphSplits.has(paragraphId),
});
const collabCursors = new CollabCursors({
  root: elements.paragraphList,
  getCanEdit: () => canEdit,
  getClient: () => collabClient,
  getPresenceName: (userId) => collabPresence.get(userId)?.name,
});
const paragraphEditTimers = new Map();
const paragraphEditLastSentAt = new Map();
const composingParagraphIds = new Set();
const LIVE_EDIT_INTERVAL_MS = 200;

const DOCUMENT_REFRESH_INTERVAL_MS = 300;
const pendingDocumentChanges = new Set();
let documentRefreshTimer = null;
let paragraphReloadQueue = Promise.resolve();
let documentRefreshInFlight = false;
let lastDocumentRefreshAt = 0;
let lastDocumentChangeAt = 0;

elements.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = elements.searchInput.value.trim();
  const search = new URLSearchParams();
  if (query) {
    search.set("q", query);
  }
  location.assign(`workspace.html${search.size ? `?${search}` : ""}`);
});

elements.createDocument.addEventListener("click", createNewDocument);
elements.documentTitle.addEventListener("input", onTitleInput);
elements.documentTitle.addEventListener("blur", () => {
  if (!saveQueue.entries.has("title") && currentDocument) {
    elements.documentTitle.value = currentDocument.title;
    elements.toolbarTitle.textContent = currentDocument.title;
    document.title = `${currentDocument.title} — NoteLy`;
  }
  void saveQueue.flush("title");
});
elements.paragraphList.addEventListener("input", onParagraphInput);
elements.paragraphList.addEventListener("scroll", onParagraphScroll, true);
elements.paragraphList.addEventListener("pointerdown", onInlineOverlayPointerDown);
elements.paragraphList.addEventListener("pointermove", onInlineOverlayPointerMove);
elements.paragraphList.addEventListener("pointerup", onInlineOverlayPointerEnd);
elements.paragraphList.addEventListener("pointercancel", onInlineOverlayPointerEnd);
elements.paragraphList.addEventListener("select", updateInlineToolbarFromSelection);
elements.paragraphList.addEventListener("keyup", updateInlineToolbarFromSelection);
elements.paragraphList.addEventListener("mouseup", updateInlineToolbarFromSelection);
elements.paragraphList.addEventListener("focusin", (event) => {
  paragraphLocks.focusIn(event);
  updateFormatToolbarFromFocusedParagraph(event);
  updateInlineToolbarFromSelection(event);
});
elements.paragraphList.addEventListener("focusout", onParagraphFocusOut);
elements.paragraphList.addEventListener("compositionstart", onParagraphCompositionStart);
elements.paragraphList.addEventListener("compositionend", onParagraphCompositionEnd);
elements.paragraphList.addEventListener("keydown", onParagraphKeyDown);
elements.formatToolbar?.addEventListener("mousedown", (event) => {
  if (event.target.closest("button[data-format], button[data-inline-format]")) {
    event.preventDefault();
  }
});
elements.formatToolbar?.addEventListener("click", onFormatToolbarClick);
document.addEventListener("selectionchange", updateInlineToolbarState);
elements.paragraphList.addEventListener("click", onParagraphAction);
elements.addParagraph.addEventListener("click", addParagraph);
elements.loadRetry.addEventListener("click", () => retryLoad());
elements.retrySave.addEventListener("click", () => saveQueue.retry());
elements.trashDocument.addEventListener("click", openTrashDialog);
elements.trashConfirm.addEventListener("click", confirmMoveToTrash);
elements.deleteParagraphConfirm.addEventListener("click", confirmDeleteParagraph);
elements.historyButton.addEventListener("click", openHistoryDialog);
elements.historyListRetry.addEventListener("click", () => loadHistoryPage(true));
elements.historyLoadMore.addEventListener("click", () => loadHistoryPage(false));
elements.historyVersionsList.addEventListener("click", onHistoryVersionClick);
elements.historyPreviewBack.addEventListener("click", showHistoryList);
elements.historyRestore.addEventListener("click", confirmRestoreVersion);
elements.requestAccessButton.addEventListener("click", sendAccessRequest);
elements.requestRole.addEventListener("click", sendEditorRoleRequest);
elements.retryAccessRequest.addEventListener("click", sendAccessRequest);
elements.retryAccessState.addEventListener("click", refreshMyAccessState);
elements.openAccessDocument.addEventListener("click", () => {
  if (currentUser) {
    void loadDocument(currentUser);
  }
});
elements.shareTabs.addEventListener("click", switchShareTab);
elements.shareRequestsList.addEventListener("click", handleShareRequestAction);
elements.retryShareRequests.addEventListener("click", () => {
  void loadShareRequests();
});
elements.shareButton.addEventListener("click", openShareDialog);
elements.shareAddForm.addEventListener("submit", addMember);
elements.retryShareAdd.addEventListener("click", () => {
  void submitMemberShare();
});
elements.shareEmail.addEventListener("input", () => {
  clearShareAddErrors();
  updateShareEmailState();
});
elements.shareRole.addEventListener("change", () => {
  clearShareAddErrors();
  updateShareEmailState();
});
elements.shareMembers.addEventListener("click", (event) => {
  const roleMenuTrigger = event.target.closest("[data-member-role-menu]");
  if (roleMenuTrigger) {
    toggleMemberRoleMenu(roleMenuTrigger);
    return;
  }
  const roleChoice = event.target.closest("[data-member-role-choice]");
  if (roleChoice) {
    void chooseMemberRole(roleChoice.dataset.memberRoleChoice, roleChoice.dataset.role);
    return;
  }
  if (event.target.closest("[data-revoke-member]")) {
    openRevokeDialog(event);
    return;
  }
  retryMemberRole(event);
});
elements.shareMembers.addEventListener("keydown", handleMemberRoleMenuKeydown);
document.addEventListener("click", (event) => {
  if (!event.target.closest("[data-member-role-menu], [data-member-role-choice]")) {
    const menu = openMemberRoleMenuId === null
      ? null
      : [...elements.shareMembers.querySelectorAll("[data-member-role-menu-container]")]
        .find((item) => item.dataset.memberRoleMenuContainer === openMemberRoleMenuId);
    closeMemberRoleMenu(Boolean(menu?.contains(document.activeElement)));
  }
});
elements.revokeConfirm.addEventListener("click", confirmRevokeAccess);
elements.revokeDialog.addEventListener("click", (event) => {
  if (event.target === elements.revokeDialog && !revocationPending) {
    elements.revokeDialog.close();
  }
});
elements.revokeDialog.addEventListener("cancel", (event) => {
  if (revocationPending) {
    event.preventDefault();
  }
});
elements.revokeDialog.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !revocationPending) {
    event.preventDefault();
    elements.revokeDialog.close();
  }
});
elements.revokeDialog.addEventListener("close", () => {
  if (!revocationPending) {
    pendingRevokeUserId = null;
    elements.revokeError.hidden = true;
    elements.revokeConfirm.textContent = "Відкликати доступ";
  }
});
elements.copyShareLink.addEventListener("click", copyDocumentLink);
elements.shareAccessMode.addEventListener("change", onAccessModeChange);
elements.shareDialog.addEventListener("click", (event) => {
  if (event.target === elements.shareDialog) {
    elements.shareDialog.close();
  }
});
document.querySelectorAll("[data-dialog-close]").forEach((button) => {
  button.addEventListener("click", () => {
    document.getElementById(button.dataset.dialogClose).close();
  });
});
window.addEventListener("beforeunload", warnAboutUnsavedChanges);
window.addEventListener("pagehide", () => {
  collabClient?.close();
  collabClient = null;
});

void initialize();

async function initialize() {
  try {
    const user = await requireAuthenticatedUser();
    if (!user) {
      return;
    }
    currentUser = user;
    currentUserEmail = user.email;
    setProfile(user);
    setupLogout((message) => showToast(message, true));
    if (documentId === null) {
      throw new ApiError({
        code: "INVALID_DOCUMENT_ID",
        message: "Посилання на документ недійсне.",
      });
    }
    await loadDocument(user);
  } catch (error) {
    showLoadError(errorMessage(error, "Не вдалося завантажити документ."));
  }
}

async function loadDocument(user) {
  retryLoad = () => loadDocument(user);
  setLoading(true);
  hideLoadError();
  elements.noAccessView.hidden = true;
  try {
    const documentInfo = await getDocument(documentId);
    const [paragraphResponse, access] = await Promise.all([
      listParagraphs(documentId),
      loadAccess(documentInfo),
    ]);
    currentDocument = documentInfo;
    currentRole = access.role;
    canEdit = currentRole === "owner" || currentRole === "editor";
    renderDocument(documentInfo, paragraphResponse.paragraphs, access.members);
    if (currentRole === "guest") {
      setReadOnly("Ви переглядаєте документ як гість: редагування вимкнене.");
      void loadEditorRoleState();
    } else if (!canEdit) {
      setReadOnly(
        "Режим читання: роль поточного користувача недоступна через API. Редагування вимкнене.",
      );
    } else {
      setFormatToolbarEnabled();
      showSaveState("saved");
    }
    elements.editorView.hidden = false;
    startCollabClient();
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      await loadMyAccessState();
    } else {
      showLoadError(errorMessage(error, "Не вдалося завантажити документ."));
    }
  } finally {
    setLoading(false);
  }
}

async function loadAccess(documentInfo) {
  const role = documentInfo.my_role?.toLocaleLowerCase("uk-UA") ?? null;
  if (role !== "owner") {
    return { role, members: null };
  }

  try {
    const response = await getDocumentMembers(documentId);
    return {
      role,
      members: response.members,
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return { role, members: null };
    }
    throw error;
  }
}

async function loadMyAccessState() {
  try {
    const response = await listMyAccessRequests(documentId);
    const ownAccessRequests = response.requests.filter(
      (request) => request.request_type === "access",
    );
    const latestRequest = ownAccessRequests.reduce(
      (latest, request) =>
        !latest || request.created_at > latest.created_at ? request : latest,
      null,
    );
    if (!latestRequest) {
      renderNoAccessState("requestable");
    } else if (latestRequest.status === "pending") {
      renderNoAccessState("pending");
    } else if (latestRequest.status === "rejected") {
      renderNoAccessState("rejected");
    } else if (latestRequest.status === "approved") {
      renderNoAccessState("granted");
    } else {
      renderNoAccessState("status-error");
    }
    return noAccessStatus;
  } catch (error) {
    renderNoAccessState("status-error");
    showNoAccessError(noAccessStateErrorMessage(error));
    return noAccessStatus;
  }
}

function renderNoAccessState(state) {
  noAccessStatus = state;
  elements.loading.hidden = true;
  elements.editorView.hidden = true;
  elements.error.hidden = true;
  elements.noAccessView.hidden = false;
  elements.noAccessStatus.hidden = true;
  elements.noAccessError.hidden = true;
  elements.accessPendingStatus.hidden = true;
  elements.requestAccessButton.hidden = true;
  elements.retryAccessRequest.hidden = true;
  elements.retryAccessState.hidden = true;
  elements.openAccessDocument.hidden = true;
  elements.returnToDocuments.hidden = true;

  const states = {
    requestable: {
      title: "Немає доступу до документа",
      description: "Цей документ доступний лише користувачам із відповідним дозволом. Надішліть власнику запит на доступ.",
      action: elements.requestAccessButton,
    },
    pending: {
      title: "Запит очікує рішення",
      description: "Власник розгляне ваш запит на доступ до документа.",
      status: "Запит надіслано. Очікуємо рішення власника.",
      pending: true,
    },
    rejected: {
      title: "Запит відхилено",
      description: "Власник відхилив запит на доступ до документа. Зверніться до власника, щоб уточнити причину.",
      action: elements.returnToDocuments,
    },
    "send-error": {
      title: "Не вдалося надіслати запит",
      description: "Запит на доступ не надіслано. Спробуйте ще раз.",
      action: elements.retryAccessRequest,
    },
    "status-error": {
      title: "Не вдалося перевірити стан запиту",
      description: "Стан запиту тимчасово недоступний. Спробуйте ще раз.",
      action: elements.retryAccessState,
    },
    granted: {
      title: "Доступ уже надано",
      description: "Спробуйте відкрити документ ще раз.",
      action: elements.openAccessDocument,
    },
  };
  const viewState = states[state] ?? states["status-error"];
  elements.noAccessTitle.textContent = viewState.title;
  elements.noAccessDescription.textContent = viewState.description;
  if (viewState.status) {
    elements.noAccessStatus.textContent = viewState.status;
    elements.noAccessStatus.hidden = false;
  }
  if (viewState.pending) {
    elements.accessPendingStatus.hidden = false;
  }
  if (viewState.action) {
    viewState.action.hidden = false;
  }
}

async function refreshMyAccessState() {
  elements.retryAccessState.disabled = true;
  elements.retryAccessState.classList.add("button--loading");
  elements.noAccessView.setAttribute("aria-busy", "true");
  try {
    await loadMyAccessState();
  } finally {
    elements.noAccessView.removeAttribute("aria-busy");
    elements.retryAccessState.disabled = false;
    elements.retryAccessState.classList.remove("button--loading");
  }
}

async function sendAccessRequest() {
  if (!currentUser) {
    return;
  }
  const buttons = [elements.requestAccessButton, elements.retryAccessRequest];
  buttons.forEach((button) => {
    button.disabled = true;
    button.classList.add("button--loading");
  });
  elements.noAccessView.setAttribute("aria-busy", "true");
  elements.noAccessError.hidden = true;
  try {
    await requestAccess(documentId);
    renderNoAccessState("pending");
    showToast("Запит успішно надіслано. Очікуємо рішення власника.");
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const state = await loadMyAccessState();
      if (state === "requestable" || state === "rejected") {
        renderNoAccessState("granted");
      }
      showNoAccessError("Запит уже очікує розгляду або доступ уже є");
    } else {
      renderNoAccessState("send-error");
      showNoAccessError(
        error instanceof ApiError && error.status === 403
          ? "Немає прав на надсилання запиту. Перевірте доступ до документа."
          : "Не вдалося надіслати запит. Спробуйте ще раз.",
      );
    }
  } finally {
    elements.noAccessView.removeAttribute("aria-busy");
    buttons.forEach((button) => {
      button.disabled = false;
      button.classList.remove("button--loading");
    });
  }
}

const EDITOR_ROLE_STATES = {
  requestable: {
    message: "Ви переглядаєте документ як гість: редагування вимкнене.",
    button: "Запросити роль редактора",
    disabled: false,
  },
  pending: {
    message: "Запит на роль редактора надіслано. Після схвалення власником оновіть сторінку.",
    button: "Запит очікує рішення",
    disabled: true,
  },
  rejected: {
    message: "Власник відхилив запит на роль редактора. Документ лишається доступним лише для читання.",
    button: "Запросити ще раз",
    disabled: false,
  },
};

function renderEditorRoleState(state) {
  const viewState = EDITOR_ROLE_STATES[state] ?? EDITOR_ROLE_STATES.requestable;
  elements.readonlyMessage.textContent = viewState.message;
  elements.requestRole.textContent = viewState.button;
  elements.requestRole.disabled = viewState.disabled;
  elements.requestRole.hidden = currentRole !== "guest";
}

async function loadEditorRoleState() {
  renderEditorRoleState("requestable");
  try {
    const response = await listMyAccessRequests(documentId);
    const latest = response.requests
      .filter((request) => request.request_type === "role")
      .reduce(
        (found, request) =>
          !found || request.created_at > found.created_at ? request : found,
        null,
      );
    if (latest?.status === "pending" || latest?.status === "rejected") {
      renderEditorRoleState(latest.status);
    }
  } catch {
    // Стан запиту не критичний: кнопка лишається доступною, сервер не дасть дубль.
  }
}

async function sendEditorRoleRequest() {
  if (currentRole !== "guest" || elements.requestRole.disabled) {
    return;
  }
  elements.requestRole.disabled = true;
  elements.requestRole.classList.add("button--loading");
  try {
    await requestEditorRole(documentId);
    renderEditorRoleState("pending");
    showToast("Запит на роль редактора надіслано власнику.");
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      await loadEditorRoleState();
      showToast("Запит уже очікує розгляду або роль уже змінено. Оновіть сторінку.", true);
    } else {
      elements.requestRole.disabled = false;
      showToast(errorMessage(error, "Не вдалося надіслати запит на роль редактора."), true);
    }
  } finally {
    elements.requestRole.classList.remove("button--loading");
  }
}

function showNoAccessError(message) {
  elements.noAccessError.textContent = message;
  elements.noAccessError.hidden = false;
}

function noAccessStateErrorMessage(error) {
  if (error instanceof ApiError && error.status === 404) {
    return "Документ не знайдено.";
  }
  return "Не вдалося перевірити стан запиту. Спробуйте ще раз.";
}

function renderDocument(documentInfo, paragraphs, members) {
  currentDocument.paragraphs = paragraphs;
  currentMembers = members ? [...members] : [];
  const owner = documentInfo.owner ?? members?.find((member) => member.role === "owner");
  elements.toolbarTitle.textContent = documentInfo.title;
  document.title = `${documentInfo.title} — NoteLy`;
  elements.documentTitle.value = documentInfo.title;
  elements.documentTitle.readOnly = !canEdit;
  elements.toolbarSubtitle.textContent = currentRole ? roleLabel(currentRole) : "Лише читання";
  currentOwnerName = owner?.name ?? null;
  renderAccessDetails(documentInfo.access_mode);
  elements.actions.hidden = currentRole !== "owner";
  elements.trashDocument.disabled = currentRole !== "owner";
  elements.shareButton.disabled = currentRole !== "owner";
  renderParagraphs(paragraphs);
}

function startCollabClient() {
  collabClient?.close();
  collabPresence.clear();
  collabClient = new CollabClient(documentId);

  collabClient.on("welcome", () => {
    collabPresence.clear();
    collabCursors.welcome();
    for (const user of collabClient.users) {
      if (typeof user?.user_id === "string") {
        collabPresence.set(user.user_id, {
          userId: user.user_id,
          name: typeof user.name === "string" && user.name.trim()
            ? user.name
            : "інший користувач",
        });
      }
    }
    renderCollabPresence();
    paragraphLocks.welcome(collabClient.locks);
    updateFormatToolbarState();
  });

  collabClient.on("presence", (presence) => {
    if (typeof presence?.user_id !== "string") {
      return;
    }
    if (presence.status === "joined") {
      collabPresence.set(presence.user_id, {
        userId: presence.user_id,
        name: typeof presence.name === "string" && presence.name.trim()
          ? presence.name
          : "інший користувач",
      });
    } else if (presence.status === "left") {
      collabPresence.delete(presence.user_id);
      collabCursors.presenceLeft(presence.user_id);
    }
    renderCollabPresence();
  });

  collabClient.on("state", (state) => {
    paragraphLocks.setOnline(state === "online");
    renderCollabState(state);
    updateFormatToolbarState();
  });

  collabClient.on("lock.changed", (message) => {
    paragraphLocks.lockChanged(message);
    updateFormatToolbarState();
  });
  collabClient.on("lock.granted", (message) => {
    paragraphLocks.lockGranted(message);
    updateFormatToolbarState();
  });
  collabClient.on("lock.denied", (message) => {
    paragraphLocks.lockDenied(message);
    updateFormatToolbarState();
  });
  collabClient.on("cursor", (message) => {
    collabCursors.cursor(message);
  });
  collabClient.on("document.changed", (message) => {
    if (["paragraphs", "title"].includes(message?.kind)) {
      queueDocumentRefresh(message.kind);
    }
  });
  collabClient.on("paragraph.updated", (message) => {
    if (
      !Number.isSafeInteger(message?.paragraph_id) ||
      typeof message.content !== "string"
    ) {
      return;
    }
    const paragraph = currentDocument?.paragraphs?.find(
      (item) => item.id === message.paragraph_id,
    );
    if (!paragraph) {
      return;
    }
    if (!Array.isArray(message.inline_formats)) {
      if (
        (paragraph.inline_formats ?? []).length > 0 &&
        message.content !== paragraph.content
      ) {
        showToast(
          "Абзац змінено клієнтом зі застарілим форматом. Оновіть сторінку.",
          true,
        );
        return;
      }
    }
    const inlineFormats = normalizeInlineFormats(
      message.content,
      message.inline_formats ?? paragraph.inline_formats ?? [],
    );
    const textarea = elements.paragraphList.querySelector(
      `textarea[data-paragraph-id="${message.paragraph_id}"]`,
    );
    collabCursors.paragraphUpdated(message.paragraph_id);
    if (
      shouldPreserveParagraphContent({
        isFocused: textarea === document.activeElement,
        hasLocalLock: paragraphLocks.isLocallyGranted(message.paragraph_id),
        hasPendingSave: saveQueue.entries.has(
          paragraphKey(message.paragraph_id),
        ),
      })
    ) {
      return;
    }
    paragraph.content = message.content;
    paragraph.inline_formats = inlineFormats;
    if (textarea) {
      textarea.value = message.content;
      renderInlineText(
        textarea.parentElement.querySelector(
          ".document-paragraph__formatted-text",
        ),
        message.content,
        inlineFormats,
      );
    }
    updateInlineToolbarState();
  });
  collabClient.on("error", (message) => {
    console.warn("Помилка протоколу Collab.", message?.code, message?.message);
    if (message?.code === "lock_required") {
      const textarea = elements.paragraphList.querySelector(
        "textarea[data-paragraph-id]:focus",
      );
      if (textarea) {
        paragraphLocks.retryAcquire(Number(textarea.dataset.paragraphId));
      }
    }
  });

  collabClient.on("close", ({ code }) => {
    if (code === 4401) {
      clearSession();
      location.replace(buildLoginUrl());
    } else if (code === 4403) {
      renderNoAccessState("requestable");
    } else if (code === 4404) {
      showToast("Документ переміщено в кошик");
      window.setTimeout(() => location.assign("workspace.html"), 1500);
    }
  });

  renderCollabState(collabClient.state);
}

function renderCollabPresence() {
  const fragment = document.createDocumentFragment();
  for (const user of collabPresence.values()) {
    const isSelf = user.userId === collabClient?.userId;
    const label = `${user.name}${isSelf ? " (ви)" : ""}`;
    const avatar = document.createElement("span");
    avatar.className = "document-presence__avatar";
    avatar.textContent = initials(user.name);
    avatar.title = label;
    avatar.setAttribute("role", "img");
    avatar.setAttribute("aria-label", label);
    fragment.append(avatar);
  }
  elements.presence.replaceChildren(fragment);
}

function renderCollabState(state) {
  const labels = {
    connecting: "Підключення…",
    online: "Онлайн",
    reconnecting: "Перепідключення…",
    offline: "Немає з'єднання",
  };
  elements.collabStatus.dataset.state = state;
  elements.collabStatusText.textContent = labels[state] ?? labels.offline;
}

function renderParagraphs(paragraphs) {
  renderParagraphList(paragraphs, false);
}

function renderParagraphList(paragraphs, preserveExisting) {
  const existingArticles = new Map(
    [...elements.paragraphList.querySelectorAll(".document-paragraph[data-paragraph-id]")]
      .map((article) => [Number(article.dataset.paragraphId), article]),
  );
  const focusedTextarea = elements.paragraphList.querySelector(
    "textarea[data-paragraph-id]:focus",
  );
  const focusState = focusedTextarea
    ? {
        textarea: focusedTextarea,
        start: focusedTextarea.selectionStart,
        end: focusedTextarea.selectionEnd,
        direction: focusedTextarea.selectionDirection,
        scrollTop: focusedTextarea.scrollTop,
        scrollLeft: focusedTextarea.scrollLeft,
      }
    : null;
  
  const fragment = document.createDocumentFragment();
  let orderedNumber = 0;
  paragraphs.forEach((paragraph, index) => {
    if (paragraph.format_type === "ordered") {
      orderedNumber += 1;
    } else {
      orderedNumber = 0;
    }
    const existingArticle = existingArticles.get(paragraph.id);
    const article = preserveExisting
      ? existingArticle ??
        createParagraphElement(
          paragraph,
          index,
          paragraphs.length,
          orderedNumber,
        )
      : createParagraphElement(
          paragraph,
          index,
          paragraphs.length,
          orderedNumber,
        );
    if (preserveExisting && existingArticle) {
      updateParagraphElement(article, paragraph, index, paragraphs.length);
      const textarea = article.querySelector(
        "textarea[data-paragraph-id]",
      );
      const formatType = paragraph.format_type ?? "normal";
      const renderedNumber =
        formatType === "ordered" ? String(orderedNumber) : "";
      if (
        article.dataset.formatType !== formatType ||
        article.dataset.formatOrderedNumber !== renderedNumber
      ) {
        applyParagraphFormat(article, textarea, formatType, orderedNumber);
      }
    }
    fragment.append(article);
  });
  elements.paragraphList.replaceChildren(fragment);
  if (focusState) {
    if (focusState.textarea !== document.activeElement) {
      focusState.textarea.focus({ preventScroll: true });
    }
    focusState.textarea.setSelectionRange(
      focusState.start,
      focusState.end,
      focusState.direction,
    );
    focusState.textarea.scrollTop = focusState.scrollTop;
    focusState.textarea.scrollLeft = focusState.scrollLeft;
  }
  paragraphLocks.applyAll();
  updateFormatToolbarState();
  collabCursors.renderAll();
  elements.paragraphsEmpty.hidden = paragraphs.length !== 0;
  const emptyDescription = elements.paragraphsEmpty.querySelector(".empty-state__description");
  emptyDescription.textContent = canEdit
    ? "Додайте перший абзац, щоб почати записувати думки."
    : "У цього документа поки немає абзаців.";
  elements.addParagraph.disabled = !canEdit;
}

function renderInlineText(container, content, inlineFormats) {
  const formattedContent = container.querySelector(
    ".document-paragraph__formatted-content",
  );
  const textarea = container.parentElement?.querySelector(
    "textarea[data-paragraph-id]",
  );
  const selectionStart =
    textarea === document.activeElement ? textarea.selectionStart : null;
  const selectionEnd =
    textarea === document.activeElement ? textarea.selectionEnd : null;
  const selectedStart =
    selectionStart !== null
      ? utf16ToCodePointOffset(content, selectionStart)
      : -1;
  const selectedEnd =
    selectionEnd !== null
      ? utf16ToCodePointOffset(content, selectionEnd)
      : -1;
  const fragment = document.createDocumentFragment();
  let position = 0;
  for (const run of getInlineRuns(content, inlineFormats)) {
    const characters = Array.from(run.text);
    for (let index = 0; index < characters.length; ) {
      const selected =
        position >= selectedStart && position < selectedEnd;
      let end = index + 1;
      while (
        end < characters.length &&
        selected ===
          (position + end - index >= selectedStart &&
            position + end - index < selectedEnd)
      ) {
        end += 1;
      }
      let node = document.createTextNode(characters.slice(index, end).join(""));
      if (run.italic) {
        const emphasis = document.createElement("em");
        emphasis.append(node);
        node = emphasis;
      }
      if (run.bold) {
        const strong = document.createElement("strong");
        strong.append(node);
        node = strong;
      }
      if (selected) {
        const highlight = document.createElement("span");
        highlight.className = "document-paragraph__selection";
        highlight.append(node);
        node = highlight;
      }
      fragment.append(node);
      position += end - index;
      index = end;
    }
  }
  formattedContent.replaceChildren(fragment);
  syncParagraphOverlayScroll(textarea);
}

function renderInlineCaret(formattedText, formattedContent, textarea) {
  formattedText.querySelector(".document-paragraph__caret")?.remove();
  if (
    textarea !== document.activeElement ||
    textarea.selectionStart !== textarea.selectionEnd
  ) {
    return;
  }

  const caret = document.createElement("span");
  caret.className = "document-paragraph__caret";
  caret.setAttribute("aria-hidden", "true");
  formattedText.append(caret);

  const targetOffset = textarea.selectionStart;
  const walker = document.createTreeWalker(
    formattedContent,
    NodeFilter.SHOW_TEXT,
  );
  let node = walker.nextNode();
  let consumed = 0;
  let targetNode = formattedContent;
  let targetNodeOffset = 0;
  while (node) {
    const length = node.textContent.length;
    if (targetOffset <= consumed + length) {
      targetNode = node;
      targetNodeOffset = targetOffset - consumed;
      break;
    }
    consumed += length;
    node = walker.nextNode();
  }
  if (!node) {
    targetNode = formattedContent;
    targetNodeOffset = formattedContent.childNodes.length;
  }

  const range = document.createRange();
  range.setStart(targetNode, targetNodeOffset);
  range.collapse(true);
  let caretRect = range.getBoundingClientRect();
  let caretLeft = caretRect.left;
  if (!caretRect.height && targetOffset > 0) {
    const previousOffset = targetOffset - 1;
    const previousRange = document.createRange();
    const previousWalker = document.createTreeWalker(
      formattedContent,
      NodeFilter.SHOW_TEXT,
    );
    let previousNode = previousWalker.nextNode();
    let previousConsumed = 0;
    while (previousNode) {
      const length = previousNode.textContent.length;
      if (previousOffset < previousConsumed + length) {
        previousRange.setStart(previousNode, previousOffset - previousConsumed);
        previousRange.setEnd(previousNode, previousOffset - previousConsumed + 1);
        break;
      }
      previousConsumed += length;
      previousNode = previousWalker.nextNode();
    }
    if (previousNode) {
      caretRect = previousRange.getBoundingClientRect();
      caretLeft = caretRect.right;
    }
  }

  const overlayRect = formattedText.getBoundingClientRect();
  const styles = getComputedStyle(textarea);
  const lineHeight =
    Number.parseFloat(styles.lineHeight) || Number.parseFloat(styles.fontSize);
  if (!caretRect.height) {
    const contentRect = formattedContent.getBoundingClientRect();
    caretRect = {
      top: contentRect.top,
      height: lineHeight,
    };
    caretLeft = targetOffset === 0 ? contentRect.left : contentRect.right;
  }
  caret.style.left = `${caretLeft - overlayRect.left}px`;
  caret.style.top = `${caretRect.top - overlayRect.top}px`;
  caret.style.height = `${caretRect.height || lineHeight}px`;
}

function syncParagraphOverlayScroll(textarea) {
  if (!textarea) {
    return;
  }
  const formattedText = textarea.parentElement.querySelector(
    ".document-paragraph__formatted-text",
  );
  const formattedContent = formattedText.querySelector(
    ".document-paragraph__formatted-content",
  );
  formattedContent.style.transform =
    `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  renderInlineCaret(formattedText, formattedContent, textarea);
}

function getInlineCaretOffsetAtPoint(
  formattedContent,
  content,
  clientX,
  clientY,
) {
  const caretPosition = document.caretPositionFromPoint?.(clientX, clientY);
  const legacyRange = caretPosition
    ? null
    : document.caretRangeFromPoint?.(clientX, clientY);
  const node = caretPosition?.offsetNode ?? legacyRange?.startContainer;
  const offset = caretPosition?.offset ?? legacyRange?.startOffset;
  if (!node || !formattedContent.contains(node)) {
    const rect = formattedContent.getBoundingClientRect();
    return clientX < rect.left || clientY < rect.top ? 0 : content.length;
  }
  const range = document.createRange();
  range.selectNodeContents(formattedContent);
  range.setEnd(node, offset);
  const utf16Offset = range.toString().length;
  return codePointToUtf16Offset(
    content,
    utf16ToCodePointOffset(content, utf16Offset),
  );
}

function getInlineWordSelection(content, offset) {
  const characters = Array.from(content);
  if (!characters.length) {
    return { start: offset, end: offset };
  }
  const isWordCharacter = (character) => /[\p{L}\p{N}_]/u.test(character);
  let wordIndex = utf16ToCodePointOffset(content, offset);
  if (
    wordIndex >= characters.length ||
    !isWordCharacter(characters[wordIndex])
  ) {
    wordIndex = Math.max(0, wordIndex - 1);
  }
  if (!isWordCharacter(characters[wordIndex])) {
    const start = codePointToUtf16Offset(content, wordIndex);
    return { start, end: codePointToUtf16Offset(content, wordIndex + 1) };
  }
  let start = wordIndex;
  let end = wordIndex + 1;
  while (start > 0 && isWordCharacter(characters[start - 1])) {
    start -= 1;
  }
  while (end < characters.length && isWordCharacter(characters[end])) {
    end += 1;
  }
  return {
    start: codePointToUtf16Offset(content, start),
    end: codePointToUtf16Offset(content, end),
  };
}

function onInlineOverlayPointerDown(event) {
  const formattedText = event.target.closest?.(
    ".document-paragraph__formatted-text",
  );
  if (!formattedText || !event.isPrimary || event.button !== 0) {
    return;
  }
  const textarea = formattedText.parentElement.querySelector(
    "textarea[data-paragraph-id]",
  );
  if (!textarea || textarea.readOnly) {
    formattedText.style.pointerEvents = "none";
    return;
  }
  const formattedContent = formattedText.querySelector(
    ".document-paragraph__formatted-content",
  );
  const offset = getInlineCaretOffsetAtPoint(
    formattedContent,
    textarea.value,
    event.clientX,
    event.clientY,
  );
  event.preventDefault();
  const wordSelection =
    event.detail >= 2
      ? getInlineWordSelection(textarea.value, offset)
      : null;
  const shiftAnchor =
    event.shiftKey && textarea === document.activeElement
      ? textarea.selectionDirection === "backward"
        ? textarea.selectionEnd
        : textarea.selectionStart
      : offset;
  const anchor = wordSelection ? offset : shiftAnchor;
  const start = wordSelection?.start ?? Math.min(anchor, offset);
  const end = wordSelection?.end ?? Math.max(anchor, offset);
  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(
    start,
    end,
    offset < anchor ? "backward" : "forward",
  );
  if (!wordSelection) {
    inlinePointerSelection = {
      pointerId: event.pointerId,
      anchor,
      textarea,
      formattedText,
      formattedContent,
    };
    formattedText.setPointerCapture(event.pointerId);
  }
  updateInlineToolbarFromSelection({ target: textarea });
}

function onInlineOverlayPointerMove(event) {
  if (
    !inlinePointerSelection ||
    event.pointerId !== inlinePointerSelection.pointerId
  ) {
    return;
  }
  const selection = inlinePointerSelection;
  const focus = getInlineCaretOffsetAtPoint(
    selection.formattedContent,
    selection.textarea.value,
    event.clientX,
    event.clientY,
  );
  const start = Math.min(selection.anchor, focus);
  const end = Math.max(selection.anchor, focus);
  selection.textarea.setSelectionRange(
    start,
    end,
    focus < selection.anchor ? "backward" : "forward",
  );
  updateInlineToolbarFromSelection({ target: selection.textarea });
}

function onInlineOverlayPointerEnd(event) {
  if (
    !inlinePointerSelection ||
    event.pointerId !== inlinePointerSelection.pointerId
  ) {
    return;
  }
  const { formattedText, pointerId } = inlinePointerSelection;
  inlinePointerSelection = null;
  if (formattedText.hasPointerCapture(pointerId)) {
    formattedText.releasePointerCapture(pointerId);
  }
}

function onParagraphScroll(event) {
  const textarea = event.target.closest?.("textarea[data-paragraph-id]");
  if (!textarea) {
    return;
  }
  syncParagraphOverlayScroll(textarea);
  collabCursors.renderAll();
}

function sameInlineFormats(content, left, right) {
  return (
    JSON.stringify(normalizeInlineFormats(content, left ?? [])) ===
    JSON.stringify(normalizeInlineFormats(content, right ?? []))
  );
}

function createParagraphElement(paragraph, index, count, orderedNumber = null) {
  const article = document.createElement("article");
  article.className = "document-paragraph";
  article.dataset.paragraphId = String(paragraph.id);

  const label = document.createElement("label");
  label.className = "visually-hidden";
  label.htmlFor = `paragraph-${paragraph.id}`;
  label.textContent = `Абзац ${index + 1}`;
  const textarea = document.createElement("textarea");
  textarea.className = "document-paragraph__textarea";
  textarea.id = `paragraph-${paragraph.id}`;
  textarea.dataset.paragraphId = String(paragraph.id);
  textarea.value = paragraph.content;
  textarea.readOnly = !canEdit;
  textarea.setAttribute("aria-label", `Абзац ${index + 1}`);
  textarea.setAttribute("aria-describedby", "format-help");
  const editor = document.createElement("div");
  editor.className = "document-paragraph__editor";
  const formattedText = document.createElement("div");
  formattedText.className = "document-paragraph__formatted-text";
  formattedText.setAttribute("aria-hidden", "true");
  const formattedContent = document.createElement("div");
  formattedContent.className = "document-paragraph__formatted-content";
  formattedText.append(formattedContent);
  renderInlineText(
    formattedText,
    paragraph.content,
    paragraph.inline_formats ?? [],
  );
  const cursors = document.createElement("div");
  cursors.className = "document-paragraph__cursors";
  cursors.setAttribute("aria-hidden", "true");
  editor.append(textarea, formattedText, cursors);

  const lockStatus = document.createElement("span");
  lockStatus.className = "document-paragraph__lock-status";
  lockStatus.hidden = true;
  lockStatus.setAttribute("role", "status");
  lockStatus.setAttribute("aria-live", "polite");
  article.append(label, editor, lockStatus);
  applyParagraphFormat(article, textarea, paragraph.format_type, orderedNumber);

  if (canEdit) {
    const controls = document.createElement("div");
    controls.className = "document-paragraph__controls";

    const moveUp = createParagraphAction(
      "↑",
      `Перемістити абзац ${index + 1} вище`,
      "move-up",
      paragraph.id,
    );
    moveUp.disabled = index === 0;
    moveUp.dataset.baseDisabled = String(moveUp.disabled);
    const moveDown = createParagraphAction(
      "↓",
      `Перемістити абзац ${index + 1} нижче`,
      "move-down",
      paragraph.id,
    );
    moveDown.disabled = index === count - 1;
    moveDown.dataset.baseDisabled = String(moveDown.disabled);
    const remove = createParagraphAction(
      "Видалити",
      `Видалити абзац ${index + 1}`,
      "delete",
      paragraph.id,
      "button button--quiet button--small",
    );
    remove.dataset.baseDisabled = String(remove.disabled);
    controls.append(moveUp, moveDown, remove);
    article.append(controls);
  }
  return article;
}

function updateParagraphElement(article, paragraph, index, count) {
  const label = article.querySelector(".visually-hidden");
  if (label) {
    label.textContent = `Абзац ${index + 1}`;
  }
  const textarea = article.querySelector("textarea[data-paragraph-id]");
  if (textarea) {
    textarea.setAttribute("aria-label", `Абзац ${index + 1}`);
    const pending = saveQueue.entries.get(paragraphKey(paragraph.id));
    const dirty = Boolean(pending);
    const protectedFromRefresh = shouldPreserveParagraphContent({
      isFocused: textarea === document.activeElement,
      hasLocalLock: paragraphLocks.isLocallyGranted(paragraph.id),
      hasPendingSave: dirty,
    });
    if (!protectedFromRefresh && textarea.value !== paragraph.content) {
      textarea.value = paragraph.content;
    }
    const inlineFormats = protectedFromRefresh
      ? pending?.value?.inlineFormats ?? paragraph.inline_formats ?? []
      : paragraph.inline_formats ?? [];
    renderInlineText(
      article.querySelector(".document-paragraph__formatted-text"),
      protectedFromRefresh ? textarea.value : paragraph.content,
      inlineFormats,
    );
  }
  const actions = article.querySelectorAll(".document-paragraph__controls button[data-action]");
  for (const button of actions) {
    const action = button.dataset.action;
    const isBoundary =
      (action === "move-up" && index === 0) ||
      (action === "move-down" && index === count - 1);
    button.disabled = isBoundary;
    button.dataset.baseDisabled = String(isBoundary);
    button.setAttribute(
      "aria-label",
      action === "move-up"
        ? `Перемістити абзац ${index + 1} вище`
        : action === "move-down"
          ? `Перемістити абзац ${index + 1} нижче`
          : `Видалити абзац ${index + 1}`,
    );
  }
}

function createParagraphAction(text, label, action, paragraphId, className = "button button--secondary button--small") {
  const button = document.createElement("button");
  button.className = className;
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-label", label);
  button.dataset.action = action;
  button.dataset.paragraphId = String(paragraphId);
  return button;
}

function onTitleInput() {
  if (!canEdit) {
    return;
  }
  const value = elements.documentTitle.value;
  const normalized = value.trim();
  const length = Array.from(normalized).length;
  const key = "title";
  const save = async (title) => {
    try {
      const updated = await renameDocument(documentId, String(title).trim());
      currentDocument = {
        ...updated,
        paragraphs: currentDocument.paragraphs ?? [],
      };
      elements.toolbarTitle.textContent = updated.title;
      document.title = `${updated.title} — NoteLy`;
      if (elements.documentTitle.value.trim() === String(title).trim()) {
        elements.documentTitle.value = updated.title;
      }
    } catch (error) {
      handleWriteError(error);
      throw error;
    }
  };
  if (length < 1 || length > MAX_TITLE_LENGTH) {
    showFieldError(
      elements.documentTitle,
      elements.titleError,
      `Назва має містити від 1 до ${MAX_TITLE_LENGTH} символів.`,
    );
    saveQueue.setValidationError(key, value, save, "Некоректна назва документа.");
    return;
  }
  clearFieldError(elements.documentTitle, elements.titleError);
  saveQueue.set(key, normalized, save);
}

function onParagraphInput(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  if (!textarea || !canEdit) {
    return;
  }
  const paragraphId = Number(textarea.dataset.paragraphId);
  if (composingParagraphIds.has(paragraphId)) {
    return;
  }
  const key = paragraphKey(paragraphId);
  const paragraph = currentDocument?.paragraphs?.find(
    (item) => item.id === paragraphId,
  );
  const pendingValue = saveQueue.entries.get(key)?.value;
  const previousContent =
    pendingValue?.content ?? paragraph?.content ?? textarea.value;
  const previousFormats =
    pendingValue?.inlineFormats ?? paragraph?.inline_formats ?? [];
  const inlineFormats = transformInlineFormats(
    previousContent,
    textarea.value,
    previousFormats,
  );
  if (paragraph) {
    paragraph.inline_formats = inlineFormats;
  }
  updateInlineToolbarFromSelection(event);
  const value = {
    content: textarea.value,
    formatType: paragraph?.format_type ?? "normal",
    inlineFormats,
  };
  const save = (payload) => saveParagraphValue(paragraphId, payload);
  if (Array.from(value.content).length > MAX_PARAGRAPH_LENGTH) {
    cancelParagraphEdit(paragraphId);
    textarea.setAttribute("aria-invalid", "true");
    textarea.setAttribute("aria-describedby", "format-help paragraph-length-error");
    showParagraphLengthError(textarea);
    saveQueue.setValidationError(
      key,
      value,
      save,
      `Абзац не може перевищувати ${MAX_PARAGRAPH_LENGTH} символів.`,
    );
    return;
  }
  clearParagraphLengthError(textarea);
  saveQueue.set(key, value, save);
  scheduleParagraphEdit(paragraphId, value.content, value.inlineFormats);
}

async function saveParagraphValue(paragraphId, payload) {
  try {
    await updateParagraph(documentId, paragraphId, {
      content: String(payload.content),
      format_type: payload.formatType,
      inline_formats: payload.inlineFormats,
    });
    const paragraph = currentDocument.paragraphs?.find(
      (item) => item.id === paragraphId,
    );
    if (paragraph) {
      paragraph.content = String(payload.content);
      paragraph.format_type = payload.formatType;
      paragraph.inline_formats = payload.inlineFormats;
    }
  } catch (error) {
    handleWriteError(error, paragraphId);
    throw error;
  }
}

function onParagraphCompositionStart(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  if (textarea) {
    composingParagraphIds.add(Number(textarea.dataset.paragraphId));
    updateInlineToolbarState();
  }
}

function onParagraphCompositionEnd(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  if (!textarea) {
    return;
  }
  composingParagraphIds.delete(Number(textarea.dataset.paragraphId));
  onParagraphInput(event);
}

async function onParagraphKeyDown(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  if (!textarea) {
    return;
  }
  const paragraphId = Number(textarea.dataset.paragraphId);
  if (
    !event.isComposing &&
    !composingParagraphIds.has(paragraphId) &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    ["b", "i"].includes(event.key.toLowerCase())
  ) {
    event.preventDefault();
    void applyInlineFormatFromToolbar(
      paragraphId,
      event.key.toLowerCase() === "b" ? "bold" : "italic",
      textarea.selectionStart,
      textarea.selectionEnd,
    );
    return;
  }
  if (event.key !== "Enter" || event.shiftKey) {
    return;
  }
  if (event.isComposing || composingParagraphIds.has(paragraphId)) {
    return;
  }

  const paragraph = currentDocument?.paragraphs?.find(
    (item) => item.id === paragraphId,
  );
  if (
    !paragraph ||
    (paragraph.format_type !== "bullet" &&
      paragraph.format_type !== "ordered")
  ) {
    return;
  }

  const action = getEnterAction(
    paragraph.format_type,
    textarea.value,
    textarea.selectionStart,
  );
  if (action.kind === "native") {
    return;
  }
  event.preventDefault();
  if (action.kind === "exit-list") {
    await applyParagraphFormatFromToolbar(paragraphId, "normal");
    textarea.focus();
    return;
  }

  if (pendingParagraphSplits.size > 0) {
    return;
  }
  if (!paragraphLocks.isLocallyGranted(paragraphId)) {
    showToast("Спочатку встановіть блокування абзацу.", true);
    return;
  }
  const formatType = paragraph.format_type;
  const pendingValue = saveQueue.entries.get(paragraphKey(paragraphId))?.value;
  const originalInlineFormats =
    pendingValue?.inlineFormats ?? paragraph.inline_formats ?? [];

  let split;
  try {
    split = splitInlineFormats(
      textarea.value,
      originalInlineFormats,
      textarea.selectionStart,
      textarea.selectionEnd,
    );
  } catch (error) {
    showToast(errorMessage(error, "Не вдалося поділити абзац."), true);
    return;
  }

  pendingParagraphSplits.add(paragraphId);
  setStructuralActionsBusy(true);
  paragraphLocks.applyParagraph(paragraphId);
  let createdParagraph = null;
  let splitCommitted = false;
  let retainCreatedLock = false;
  try {
    if (!(await saveQueue.flushAll())) {
      showToast("Спершу збережіть текст абзацу.", true);
      return;
    }
    await flushParagraphEdit(paragraphId);
    if (!paragraphLocks.isLocallyGranted(paragraphId)) {
      showToast("Блокування абзацу втрачено. Список не поділено.", true);
      return;
    }

    const index =
      (currentDocument.paragraphs ?? []).findIndex(
        (item) => item.id === paragraphId,
      ) + 1;
    if (index < 1) {
      showToast("Не вдалося знайти абзац у документі.", true);
      return;
    }
    createdParagraph = await createParagraph(
      documentId,
      split.after,
      index,
      formatType,
      split.afterInlineFormats,
    );

    const newLockGranted = await waitForParagraphLock(createdParagraph.id);
    if (!newLockGranted) {
      const rollback = await reconcileFailedParagraphSplit(
        paragraphId,
        createdParagraph.id,
        textarea.value,
        originalInlineFormats,
        split,
      );
      showToast(
        rollback.kind === "rolled-back"
          ? "Не вдалося заблокувати новий абзац; створення скасовано."
          : "Не вдалося заблокувати новий абзац. Початковий текст збережено; перевірте, чи не лишився дубль.",
        true,
      );
      return;
    }

    try {
      await updateParagraph(documentId, paragraphId, {
        content: split.before,
        inline_formats: split.beforeInlineFormats,
      });
      splitCommitted = true;
    } catch (error) {
      const rollback = await reconcileFailedParagraphSplit(
        paragraphId,
        createdParagraph.id,
        textarea.value,
        originalInlineFormats,
        split,
      );
      if (
        rollback.kind === "committed" &&
        !(error instanceof ApiError && error.status === 409)
      ) {
        splitCommitted = true;
      } else {
        handleWriteError(error, paragraphId);
        showToast(
          rollback.kind === "rolled-back"
            ? errorMessage(error, "Не вдалося поділити абзац; зміни скасовано.")
            : "Не вдалося підтвердити поділ. Початковий текст залишено у полі; перевірте документ перед продовженням.",
          true,
        );
        return;
      }
    }

    const savedParagraph = currentDocument.paragraphs?.find(
      (item) => item.id === paragraphId,
    );
    if (savedParagraph) {
      savedParagraph.content = split.before;
      savedParagraph.inline_formats = split.beforeInlineFormats;
    }
    textarea.value = split.before;
    renderInlineText(
      textarea.parentElement.querySelector(
        ".document-paragraph__formatted-text",
      ),
      split.before,
      split.beforeInlineFormats,
    );
    scheduleParagraphEdit(
      paragraphId,
      split.before,
      split.beforeInlineFormats,
    );
    await flushParagraphEdit(paragraphId);

    try {
      await reloadParagraphs();
    } catch (error) {
      showToast(
        errorMessage(
          error,
          "Поділ збережено, але не вдалося оновити список абзаців.",
        ),
        true,
      );
      return;
    }

    const newTextarea = elements.paragraphList.querySelector(
      `textarea[data-paragraph-id="${createdParagraph.id}"]`,
    );
    if (!newTextarea) {
      showToast("Поділ збережено, але новий абзац не вдалося відкрити.", true);
      return;
    }
    newTextarea.focus();
    newTextarea.setSelectionRange(0, 0);
    retainCreatedLock = true;
  } catch (error) {
    handleWriteError(error, paragraphId);
    if (createdParagraph && !splitCommitted) {
      const rollback = await reconcileFailedParagraphSplit(
        paragraphId,
        createdParagraph.id,
        textarea.value,
        originalInlineFormats,
        split,
      );
      showToast(
        rollback.kind === "rolled-back"
          ? errorMessage(error, "Не вдалося продовжити список; зміни скасовано.")
          : "Не вдалося завершити поділ. Початковий текст лишився у полі; перевірте документ.",
        true,
      );
    } else {
      showToast(
        errorMessage(error, "Не вдалося продовжити список."),
        true,
      );
    }
  } finally {
    pendingParagraphSplits.delete(paragraphId);
    if (createdParagraph && !retainCreatedLock) {
      paragraphLocks.release(createdParagraph.id);
    }
    if (document.activeElement === textarea) {
      paragraphLocks.applyParagraph(paragraphId);
    }
    setStructuralActionsBusy(false);
    paragraphLocks.applyAll();
  }
}

async function waitForParagraphLock(paragraphId) {
  paragraphLocks.acquire(paragraphId);
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline) {
    if (paragraphLocks.isLocallyGranted(paragraphId)) {
      return true;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 25));
  }
  return paragraphLocks.isLocallyGranted(paragraphId);
}

async function reconcileFailedParagraphSplit(
  paragraphId,
  createdParagraphId,
  originalContent,
  originalInlineFormats,
  split,
) {
  let paragraphs;
  try {
    paragraphs = (await listParagraphs(documentId)).paragraphs;
  } catch (error) {
    return { kind: "failed", error };
  }

  const source = paragraphs.find((item) => item.id === paragraphId);
  const tail = paragraphs.find((item) => item.id === createdParagraphId);
  if (!source) {
    return { kind: "unresolved" };
  }
  if (
    source.content === split.before &&
    sameInlineFormats(
      split.before,
      source.inline_formats,
      split.beforeInlineFormats,
    ) &&
    tail?.content === split.after &&
    sameInlineFormats(
      split.after,
      tail.inline_formats,
      split.afterInlineFormats,
    )
  ) {
    return { kind: "committed" };
  }
  if (source.content === originalContent) {
    if (!tail) {
      return { kind: "rolled-back" };
    }
    if (tail.content !== split.after) {
      return { kind: "unresolved" };
    }
    if (
      !sameInlineFormats(
        split.after,
        tail.inline_formats,
        split.afterInlineFormats,
      )
    ) {
      return { kind: "unresolved" };
    }
    try {
      await deleteParagraph(documentId, createdParagraphId);
      await reloadParagraphs();
      return { kind: "rolled-back" };
    } catch (error) {
      return { kind: "failed", error };
    }
  }
  if (
    source.content !== split.before ||
    !paragraphLocks.isLocallyGranted(paragraphId)
  ) {
    return { kind: "unresolved" };
  }

  try {
    await updateParagraph(documentId, paragraphId, {
      content: originalContent,
      inline_formats: originalInlineFormats,
    });
    const currentParagraph = currentDocument.paragraphs?.find(
      (item) => item.id === paragraphId,
    );
    if (currentParagraph) {
      currentParagraph.content = originalContent;
      currentParagraph.inline_formats = originalInlineFormats;
    }
    const restoredTextarea = elements.paragraphList.querySelector(
      `textarea[data-paragraph-id="${paragraphId}"]`,
    );
    if (restoredTextarea) {
      renderInlineText(
        restoredTextarea.parentElement.querySelector(
          ".document-paragraph__formatted-text",
        ),
        originalContent,
        originalInlineFormats,
      );
    }
    scheduleParagraphEdit(
      paragraphId,
      originalContent,
      originalInlineFormats,
    );
    await flushParagraphEdit(paragraphId);
    if (tail?.content === split.after) {
      await deleteParagraph(documentId, createdParagraphId);
      await reloadParagraphs();
      return { kind: "rolled-back" };
    }
    await reloadParagraphs();
    return tail ? { kind: "unresolved" } : { kind: "rolled-back" };
  } catch (error) {
    return { kind: "failed", error };
  }
}

function onFormatToolbarClick(event) {
  const inlineButton = event.target.closest("[data-inline-format]");
  if (inlineButton) {
    const mark = inlineButton.dataset.inlineFormat;
    if (mark !== "bold" && mark !== "italic") {
      return;
    }
    const paragraph = getActiveParagraph(
      currentDocument?.paragraphs,
      activeParagraphId,
    );
    if (paragraph) {
      const selection = inlineSelection?.paragraphId === paragraph.id
        ? inlineSelection
        : null;
      void applyInlineFormatFromToolbar(
        paragraph.id,
        mark,
        selection?.start,
        selection?.end,
      );
    }
    return;
  }
  const button = event.target.closest("[data-format]");
  if (!button || !canEdit) {
    return;
  }
  const formatType = button.dataset.format;
  if (!isParagraphFormat(formatType)) {
    return;
  }
  const paragraph = getActiveParagraph(
    currentDocument?.paragraphs,
    activeParagraphId,
  );
  if (!paragraph) {
    showToast("Спочатку встановіть курсор в абзаці.", true);
    return;
  }
  const paragraphId = paragraph.id;
  if (
    composingParagraphIds.has(paragraphId) ||
    pendingParagraphSplits.has(paragraphId) ||
    pendingParagraphFormatSaves.has(paragraphId)
  ) {
    return;
  }
  void applyParagraphFormatFromToolbar(paragraphId, formatType);
}

async function applyInlineFormatFromToolbar(
  paragraphId,
  mark,
  selectionStart,
  selectionEnd,
) {
  if (
    !canEdit ||
    (mark !== "bold" && mark !== "italic") ||
    composingParagraphIds.has(paragraphId) ||
    pendingParagraphSplits.has(paragraphId) ||
    pendingParagraphFormatSaves.has(paragraphId)
  ) {
    return;
  }
  const paragraph = currentDocument?.paragraphs?.find(
    (item) => item.id === paragraphId,
  );
  const article = elements.paragraphList.querySelector(
    `.document-paragraph[data-paragraph-id="${paragraphId}"]`,
  );
  const textarea = article?.querySelector("textarea[data-paragraph-id]");
  if (!paragraph || !article || !textarea) {
    return;
  }

  const rememberedSelection =
    inlineSelection?.paragraphId === paragraphId ? inlineSelection : null;
  const start = selectionStart ?? rememberedSelection?.start;
  const end = selectionEnd ?? rememberedSelection?.end;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
    return;
  }
  const content = textarea.value;
  if (rememberedSelection && rememberedSelection.content !== content) {
    updateInlineToolbarState();
    return;
  }
  if (!paragraphLocks.isLocallyGranted(paragraphId)) {
    const acquired = await new Promise((resolve) => {
      paragraphLocks.acquire(paragraphId);
      window.setTimeout(() => {
        resolve(paragraphLocks.isLocallyGranted(paragraphId));
      }, 300);
    });
    if (!acquired) {
      showToast("Абзац редагує інший користувач.", true);
      return;
    }
  }
  if (textarea.value !== content || composingParagraphIds.has(paragraphId)) {
    return;
  }

  textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(start, end);
  const key = paragraphKey(paragraphId);
  const pendingValue = saveQueue.entries.get(key)?.value;
  const currentFormats = normalizeInlineFormats(
    content,
    pendingValue?.inlineFormats ?? paragraph.inline_formats ?? [],
  );
  const updatedFormats = toggleInlineFormat(
    content,
    currentFormats,
    start,
    end,
    mark,
  );
  if (sameInlineFormats(content, currentFormats, updatedFormats)) {
    return;
  }

  const previousFormats = currentFormats;
  paragraph.inline_formats = updatedFormats;
  renderInlineText(
    article.querySelector(".document-paragraph__formatted-text"),
    content,
    updatedFormats,
  );
  inlineSelection = {
    paragraphId,
    start,
    end,
    content,
  };
  updateInlineToolbarState();

  const value = {
    content,
    formatType: paragraph.format_type ?? "normal",
    inlineFormats: updatedFormats,
  };
  const save = async (payload) => {
    try {
      await saveParagraphValue(paragraphId, payload);
    } catch (error) {
      const currentParagraph = currentDocument?.paragraphs?.find(
        (item) => item.id === paragraphId,
      );
      if (
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        textarea.value === payload.content &&
        currentParagraph &&
        sameInlineFormats(
          payload.content,
          currentParagraph.inline_formats,
          payload.inlineFormats,
        )
      ) {
        currentParagraph.inline_formats = previousFormats;
        renderInlineText(
          article.querySelector(".document-paragraph__formatted-text"),
          textarea.value,
          previousFormats,
        );
        scheduleParagraphEdit(
          paragraphId,
          textarea.value,
          previousFormats,
        );
        saveQueue.set(
          key,
          {
            content: textarea.value,
            formatType: currentParagraph.format_type,
            inlineFormats: previousFormats,
          },
          saveParagraphValue.bind(null, paragraphId),
        );
        updateInlineToolbarState();
      }
      throw error;
    }
  };
  saveQueue.set(key, value, save);
  scheduleParagraphEdit(paragraphId, content, updatedFormats);
  await saveQueue.flush(key);
}

async function applyParagraphFormatFromToolbar(paragraphId, formatType) {
  if (pendingParagraphFormatSaves.has(paragraphId)) {
    return;
  }
  pendingParagraphFormatSaves.add(paragraphId);
  updateFormatToolbarState();
  try {
    if (!paragraphLocks.isLocallyGranted(paragraphId)) {
      const acquired = await new Promise((resolve) => {
        paragraphLocks.acquire(paragraphId);
        window.setTimeout(() => {
          resolve(paragraphLocks.isLocallyGranted(paragraphId));
        }, 300);
      });
      if (!acquired) {
        showToast("Абзац редагує інший користувач.", true);
        return;
      }
    }

    const paragraph = currentDocument?.paragraphs?.find(
      (item) => item.id === paragraphId,
    );
    const article = elements.paragraphList.querySelector(
      `.document-paragraph[data-paragraph-id="${paragraphId}"]`,
    );
    const textarea = article?.querySelector("textarea[data-paragraph-id]");
    if (!paragraph || !article || !textarea) {
      return;
    }

    const previousFormat = paragraph.format_type;
    const effectiveFormat = toggleParagraphFormat(
      previousFormat,
      formatType,
    );
    const requestVersion =
      (paragraphFormatRequestVersions.get(paragraphId) ?? 0) + 1;
    paragraphFormatRequestVersions.set(paragraphId, requestVersion);
    const startedAt = performance.now();
    paragraph.format_type = effectiveFormat;
    applyParagraphFormat(
      article,
      textarea,
      effectiveFormat,
      getOrderedParagraphNumber(
        currentDocument?.paragraphs,
        paragraphId,
      ),
    );
    updateFormatToolbarState();
    const elapsed = performance.now() - startedAt;

    const key = paragraphKey(paragraphId);
    const inlineFormats =
      saveQueue.entries.get(key)?.value?.inlineFormats ??
      paragraph.inline_formats ??
      [];
    const value = {
      content: textarea.value,
      formatType: effectiveFormat,
      inlineFormats,
    };
    const save = async (payload) => {
      try {
        await updateParagraph(documentId, paragraphId, {
          content: payload.content,
          format_type: payload.formatType,
          inline_formats: payload.inlineFormats,
        });
        const savedParagraph = currentDocument.paragraphs?.find(
          (item) => item.id === paragraphId,
        );
        if (savedParagraph) {
          savedParagraph.content = payload.content;
          savedParagraph.format_type = payload.formatType;
          savedParagraph.inline_formats = payload.inlineFormats;
        }
      } catch (error) {
        const currentParagraph = currentDocument?.paragraphs?.find(
          (item) => item.id === paragraphId,
        );
        if (
          error instanceof ApiError &&
          error.status >= 400 &&
          error.status < 500 &&
          paragraphFormatRequestVersions.get(paragraphId) === requestVersion &&
          currentParagraph?.format_type === payload.formatType
        ) {
          const restoredFormat = rollbackRejectedParagraphFormat(
            currentParagraph.format_type,
            payload.formatType,
            previousFormat,
          );
          currentParagraph.format_type = restoredFormat;
          const currentArticle = elements.paragraphList.querySelector(
            `.document-paragraph[data-paragraph-id="${paragraphId}"]`,
          );
          const currentTextarea = currentArticle?.querySelector(
            "textarea[data-paragraph-id]",
          );
          if (currentArticle && currentTextarea) {
            applyParagraphFormat(
              currentArticle,
              currentTextarea,
              restoredFormat,
              getOrderedParagraphNumber(
                currentDocument?.paragraphs,
                paragraphId,
              ),
            );
          }
          saveQueue.set(
            key,
            {
              content: currentTextarea?.value ?? textarea.value,
              formatType: restoredFormat,
              inlineFormats:
                currentParagraph.inline_formats ?? inlineFormats,
            },
            save,
          );
          updateFormatToolbarState();
        }
        handleWriteError(error, paragraphId);
        throw error;
      }
    };
    saveQueue.set(key, value, save);
    scheduleParagraphEdit(
      paragraphId,
      value.content,
      value.inlineFormats,
    );
    await saveQueue.flush(key);
    window.requestAnimationFrame(() => {
      if (elapsed > 100) {
        console.info(
          "Локальна зміна формату перевищила 100 мс:",
          Math.round(elapsed),
        );
      }
    });
  } finally {
    pendingParagraphFormatSaves.delete(paragraphId);
    updateFormatToolbarState();
  }
}

function onParagraphFocusOut(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  const nextTextarea = event.relatedTarget?.closest?.(
    "textarea[data-paragraph-id]",
  );
  if (nextTextarea) {
    activeParagraphId = Number(nextTextarea.dataset.paragraphId);
  } else if (!elements.formatToolbar?.contains(event.relatedTarget)) {
    activeParagraphId = null;
    inlineSelection = null;
  }
  updateFormatToolbarState();
  if (textarea && canEdit) {
    void paragraphLocks.focusOut(
      textarea,
      flushParagraphEdit,
      (paragraphId) => saveQueue.flush(paragraphKey(paragraphId)),
    ).catch((error) => {
      console.warn("Не вдалося завершити редагування абзацу.", error);
    });
  }
}

function scheduleParagraphEdit(paragraphId, content, inlineFormats = []) {
  if (
    !paragraphLocks.isLocallyGranted(paragraphId) ||
    collabClient?.state !== "online" ||
    Array.from(content).length > MAX_PARAGRAPH_LENGTH
  ) {
    return;
  }
  let pending = paragraphEditTimers.get(paragraphId);
  if (!pending) {
    pending = {
      content,
      inlineFormats,
      timer: null,
      flushPromise: null,
      lastSentAt: paragraphEditLastSentAt.get(paragraphId) ?? 0,
    };
    paragraphEditTimers.set(paragraphId, pending);
  } else {
    pending.content = content;
    pending.inlineFormats = inlineFormats;
  }
  if (pending.timer !== null || pending.flushPromise) {
    return;
  }
  const delay = Math.max(
    0,
    LIVE_EDIT_INTERVAL_MS - (Date.now() - pending.lastSentAt),
  );
  pending.timer = window.setTimeout(() => {
    pending.timer = null;
    void flushParagraphEdit(paragraphId);
  }, delay);
}

function cancelParagraphEdit(paragraphId) {
  const pending = paragraphEditTimers.get(paragraphId);
  if (pending?.timer !== null && pending?.timer !== undefined) {
    window.clearTimeout(pending.timer);
  }
  paragraphEditTimers.delete(paragraphId);
}

function flushParagraphEdit(paragraphId) {
  const pending = paragraphEditTimers.get(paragraphId);
  if (!pending) {
    return Promise.resolve();
  }
  if (pending.flushPromise) {
    return pending.flushPromise;
  }
  if (pending.timer !== null) {
    window.clearTimeout(pending.timer);
    pending.timer = null;
  }
  pending.flushPromise = (async () => {
    const delay = Math.max(
      0,
      LIVE_EDIT_INTERVAL_MS - (Date.now() - pending.lastSentAt),
    );
    if (delay > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
    if (paragraphEditTimers.get(paragraphId) !== pending) {
      return;
    }
    if (
      paragraphLocks.isLocallyGranted(paragraphId) &&
      collabClient?.state === "online" &&
      Array.from(pending.content).length <= MAX_PARAGRAPH_LENGTH
    ) {
      if (
        collabClient.send({
          type: "paragraph.edit",
          paragraph_id: paragraphId,
          content: pending.content,
          inline_formats: pending.inlineFormats,
        })
      ) {
        const sentAt = Date.now();
        paragraphEditLastSentAt.set(paragraphId, sentAt);
      }
    }
    paragraphEditTimers.delete(paragraphId);
  })();
  return pending.flushPromise;
}

function onParagraphAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button || !canEdit) {
    return;
  }
  const paragraphId = Number(button.dataset.paragraphId);
  if (button.dataset.action === "delete") {
    selectedParagraph = paragraphId;
    elements.deleteDialog.showModal();
  } else {
    void moveParagraph(paragraphId, button.dataset.action === "move-up" ? -1 : 1);
  }
}

async function addParagraph() {
  if (!canEdit) {
    return;
  }
  if (!(await saveQueue.flushAll())) {
    showToast("Спершу виправте або збережіть незбережені зміни.", true);
    return;
  }
  setStructuralActionsBusy(true);
  try {
    const paragraph = await createParagraph(documentId, "");
    const lockGranted =
      !paragraphLocks.online ||
      (await waitForParagraphLock(paragraph.id));
    if (!lockGranted && paragraphLocks.online) {
      paragraphLocks.release(paragraph.id);
    }
    await reloadParagraphs();
    const textarea = elements.paragraphList.querySelector(
      `textarea[data-paragraph-id="${paragraph.id}"]`,
    );
    if (!textarea) {
      showToast(
        "Абзац створено, але його не вдалося відкрити. Оновіть документ.",
        true,
      );
      return;
    }
    if (!lockGranted) {
      showToast(
        "Абзац створено, але блокування не отримано. Перевірте з’єднання й натисніть на абзац ще раз.",
        true,
      );
      return;
    }
    textarea.focus();
    showToast("Абзац додано.");
  } catch (error) {
    handleWriteError(error);
    showToast(errorMessage(error, "Не вдалося додати абзац."), true);
  } finally {
    setStructuralActionsBusy(false);
  }
}

async function moveParagraph(paragraphId, direction) {
  if (!(await saveQueue.flushAll())) {
    showToast("Спершу виправте або збережіть незбережені зміни.", true);
    return;
  }
  const paragraphs = currentDocument.paragraphs ?? [];
  const currentIndex = paragraphs.findIndex((item) => item.id === paragraphId);
  const position = currentIndex + direction;
  if (currentIndex < 0 || position < 0 || position >= paragraphs.length) {
    return;
  }
  setStructuralActionsBusy(true);
  try {
    await updateParagraph(documentId, paragraphId, { position });
    await reloadParagraphs();
  } catch (error) {
    handleWriteError(error, paragraphId);
    if (!(error instanceof ApiError && error.status === 409)) {
      showToast(errorMessage(error, "Не вдалося змінити порядок абзаців."), true);
    }
  } finally {
    setStructuralActionsBusy(false);
  }
}

async function confirmDeleteParagraph() {
  if (selectedParagraph === null) {
    return;
  }
  if (!(await saveQueue.flushAll())) {
    elements.deleteDialog.close();
    showToast("Спершу виправте або збережіть незбережені зміни.", true);
    return;
  }
  setStructuralActionsBusy(true);
  try {
    await deleteParagraph(documentId, selectedParagraph);
    saveQueue.cancel(paragraphKey(selectedParagraph));
    elements.deleteDialog.close();
    selectedParagraph = null;
    await reloadParagraphs();
    showToast("Абзац видалено.");
  } catch (error) {
    handleWriteError(error, selectedParagraph);
    if (!(error instanceof ApiError && error.status === 409)) {
      showToast(errorMessage(error, "Не вдалося видалити абзац."), true);
    }
  } finally {
    setStructuralActionsBusy(false);
  }
}

function reloadParagraphs() {
  const reload = paragraphReloadQueue.then(reloadParagraphsFromServer);
  // Preserve the failure for the caller while keeping later reloads runnable.
  paragraphReloadQueue = reload.then(
    () => undefined,
    () => undefined,
  );
  return reload;
}

async function reloadParagraphsFromServer() {
  const result = await listParagraphs(documentId);
  const paragraphs = result.paragraphs.map((paragraph) => {
    const textarea = elements.paragraphList.querySelector(
      `textarea[data-paragraph-id="${paragraph.id}"]`,
    );
    const dirtyEntry = saveQueue.entries.get(paragraphKey(paragraph.id));
    const isProtected =
      textarea &&
      shouldPreserveParagraphContent({
        isFocused: textarea === document.activeElement,
        hasLocalLock: paragraphLocks.isLocallyGranted(paragraph.id),
        hasPendingSave: Boolean(dirtyEntry),
      });
    return isProtected
      ? { ...paragraph, content: textarea.value }
      : paragraph;
  });
  const paragraphIds = paragraphs.map((paragraph) => paragraph.id);
  const existingIds = (currentDocument.paragraphs ?? []).map((paragraph) => paragraph.id);
  for (const paragraphId of existingIds) {
    if (!paragraphIds.includes(paragraphId)) {
      cancelParagraphEdit(paragraphId);
      saveQueue.cancel(paragraphKey(paragraphId));
    }
  }
  currentDocument.paragraphs = paragraphs;
  renderParagraphList(paragraphs, true);
  paragraphLocks.retainParagraphs(paragraphIds);
  collabCursors.reconcileParagraphs(paragraphIds);
}

function queueDocumentRefresh(kind) {
  pendingDocumentChanges.add(kind);
  lastDocumentChangeAt = Date.now();
  scheduleDocumentRefresh();
}

function scheduleDocumentRefresh() {
  if (documentRefreshTimer !== null) {
    window.clearTimeout(documentRefreshTimer);
  }
  const quietPeriod = DOCUMENT_REFRESH_INTERVAL_MS -
    (Date.now() - lastDocumentChangeAt);
  const rateLimit = DOCUMENT_REFRESH_INTERVAL_MS -
    (Date.now() - lastDocumentRefreshAt);
  const delay = Math.max(0, quietPeriod, rateLimit);
  documentRefreshTimer = window.setTimeout(() => {
    documentRefreshTimer = null;
    if (documentRefreshInFlight) {
      documentRefreshTimer = window.setTimeout(scheduleDocumentRefresh, 100);
      return;
    }
    const kinds = [...pendingDocumentChanges];
    pendingDocumentChanges.clear();
    if (kinds.length === 0) {
      return;
    }
    documentRefreshInFlight = true;
    lastDocumentRefreshAt = Date.now();
    void refreshChangedDocument(kinds).finally(() => {
      documentRefreshInFlight = false;
      if (pendingDocumentChanges.size > 0 && documentRefreshTimer === null) {
        scheduleDocumentRefresh();
      }
    });
  }, delay);
}

async function refreshChangedDocument(kinds) {
  if (kinds.includes("paragraphs")) {
    try {
      await reloadParagraphs();
    } catch (error) {
      showToast(errorMessage(error, "Не вдалося оновити абзаци документа."), true);
    }
  }
  if (kinds.includes("title")) {
    try {
      const updated = await getDocument(documentId);
      currentDocument = {
        ...currentDocument,
        ...updated,
        paragraphs: currentDocument.paragraphs ?? [],
      };
      if (
        document.activeElement !== elements.documentTitle &&
        !saveQueue.entries.has("title")
      ) {
        elements.documentTitle.value = updated.title;
        elements.toolbarTitle.textContent = updated.title;
        document.title = `${updated.title} — NoteLy`;
      }
    } catch (error) {
      showToast(errorMessage(error, "Не вдалося оновити назву документа."), true);
    }
  }
}

function updateFormatToolbarState() {
  const paragraph = getActiveParagraph(
    currentDocument?.paragraphs,
    activeParagraphId,
  );
  if (!paragraph) {
    activeParagraphId = null;
  }
  const state = getFormatToolbarState({
    paragraph,
    canEdit,
    busy: paragraph
      ? pendingParagraphFormatSaves.has(paragraph.id)
      : false,
    foreignLocked: paragraph
      ? paragraphLocks.isLockedByOther(paragraph.id)
      : false,
  });
  if (elements.formatToolbarStyle) {
    elements.formatToolbarStyle.textContent =
      paragraphFormatLabel(state.formatType);
  }
  elements.formatToolbar
    ?.querySelectorAll("[data-format]")
    .forEach((button) => {
      const buttonState = state.buttons[button.dataset.format];
      button.disabled = buttonState?.disabled ?? true;
      button.setAttribute("aria-pressed", buttonState?.ariaPressed ?? "false");
    });
  updateInlineToolbarState();
}

function updateInlineToolbarFromSelection(event) {
  const textarea =
    event?.target?.closest?.("textarea[data-paragraph-id]") ??
    document.activeElement?.closest?.("textarea[data-paragraph-id]");
  if (textarea) {
    const paragraphId = Number(textarea.dataset.paragraphId);
    activeParagraphId = paragraphId;
    inlineSelection = {
      paragraphId,
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      content: textarea.value,
    };
    const paragraph = currentDocument?.paragraphs?.find(
      (item) => item.id === paragraphId,
    );
    if (paragraph) {
      renderInlineText(
        textarea.parentElement.querySelector(
          ".document-paragraph__formatted-text",
        ),
        textarea.value,
        paragraph.inline_formats ?? [],
      );
    }
  } else if (!elements.formatToolbar?.contains(document.activeElement)) {
    inlineSelection = null;
  }
  updateInlineToolbarState();
}

function updateInlineToolbarState() {
  const focusedTextarea = elements.paragraphList.querySelector(
    "textarea[data-paragraph-id]:focus",
  );
  const toolbarHasFocus = elements.formatToolbar?.contains(
    document.activeElement,
  );
  const selection =
    focusedTextarea &&
    inlineSelection?.paragraphId ===
      Number(focusedTextarea.dataset.paragraphId)
      ? {
          ...inlineSelection,
          start: focusedTextarea.selectionStart,
          end: focusedTextarea.selectionEnd,
          content: focusedTextarea.value,
        }
      : toolbarHasFocus
        ? inlineSelection
        : null;
  const paragraph = selection
    ? getActiveParagraph(currentDocument?.paragraphs, selection.paragraphId)
    : null;
  const pendingValue = paragraph
    ? saveQueue.entries.get(paragraphKey(paragraph.id))?.value
    : null;
  const state = getInlineFormatToolbarState({
    content: selection?.content ?? "",
    formats:
      focusedTextarea && paragraph
        ? paragraph.inline_formats ?? []
        : pendingValue?.inlineFormats ?? paragraph?.inline_formats ?? [],
    selectionStart: selection?.start ?? 0,
    selectionEnd: selection?.end ?? 0,
    canEdit,
    paragraph,
    foreignLocked: paragraph
      ? paragraphLocks.isLockedByOther(paragraph.id)
      : false,
    busy: paragraph
      ? composingParagraphIds.has(paragraph.id) ||
        pendingParagraphSplits.has(paragraph.id) ||
        pendingParagraphFormatSaves.has(paragraph.id)
      : false,
  });
  elements.formatToolbar
    ?.querySelectorAll("[data-inline-format]")
    .forEach((button) => {
      const buttonState = state.buttons[button.dataset.inlineFormat];
      button.disabled = buttonState?.disabled ?? true;
      button.setAttribute("aria-pressed", buttonState?.ariaPressed ?? "false");
    });
}

function updateFormatToolbarFromFocusedParagraph(event) {
  const textarea = event.target.closest("textarea[data-paragraph-id]");
  const paragraph = textarea
    ? getActiveParagraph(
        currentDocument?.paragraphs,
        Number(textarea.dataset.paragraphId),
      )
    : null;
  activeParagraphId = paragraph?.id ?? null;
  updateFormatToolbarState();
}

function applyParagraphFormat(article, textarea, formatType, orderedNumber) {
  const format = normalizeParagraphFormat(formatType);
  article.dataset.formatType = format;
  article.dataset.formatOrderedNumber =
    format === "ordered" ? String(orderedNumber ?? 1) : "";
  article
    .querySelectorAll(".document-paragraph__format-marker")
    .forEach((marker) => marker.remove());

  const marker = document.createElement("span");
  marker.className = "document-paragraph__format-marker";
  marker.setAttribute("aria-hidden", "true");

  if (format === "h1") {
    marker.textContent = "";
  } else if (format === "bullet") {
    marker.textContent = "•";
  } else if (format === "ordered") {
    marker.textContent = `${orderedNumber ?? 1}.`;
  } else if (format === "quote") {
    marker.textContent = "";
  }

  for (const className of PARAGRAPH_FORMAT_CLASS_NAMES) {
    article.classList.remove(className);
  }
  article.classList.add(paragraphFormatClassName(format));

  if (format === "bullet" || format === "ordered") {
    article.insertBefore(marker, textarea.parentElement);
  }
}

function openHistoryDialog() {
  showHistoryList();
  elements.historyDialog.showModal();
  void loadHistoryPage(true);
}

async function loadHistoryPage(reset) {
  elements.historyListError.hidden = true;
  elements.historyListLoading.hidden = false;
  if (reset) {
    historyOffset = 0;
    elements.historyVersionsList.replaceChildren();
  }
  try {
    const page = await listVersions(documentId, { offset: historyOffset });
    historyOffset = page.pagination.offset + page.versions.length;
    historyHasMore = page.pagination.has_more;
    renderHistoryVersions(page.versions, !reset);
    elements.historyListEmpty.hidden = page.pagination.total !== 0;
    elements.historyLoadMore.hidden = !historyHasMore;
  } catch (error) {
    elements.historyListErrorMessage.textContent =
      error instanceof ApiError ? error.message : "Не вдалося завантажити історію.";
    elements.historyListError.hidden = false;
  } finally {
    elements.historyListLoading.hidden = true;
  }
}

function renderHistoryVersions(versions, append) {
  const fragment = document.createDocumentFragment();
  for (const version of versions) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "history-version-row";
    row.dataset.versionId = String(version.id);
    const date = document.createElement("span");
    date.textContent = new Intl.DateTimeFormat("uk-UA", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(version.created_at));
    const author = document.createElement("span");
    author.textContent = version.author?.name ?? "Невідомий автор";
    row.append(date, author);
    fragment.append(row);
  }
  if (append) {
    elements.historyVersionsList.append(fragment);
  } else {
    elements.historyVersionsList.replaceChildren(fragment);
  }
}

async function onHistoryVersionClick(event) {
  const row = event.target.closest("[data-version-id]");
  if (!row) {
    return;
  }
  const versionId = Number(row.dataset.versionId);
  historyPreviewVersionId = versionId;
  try {
    const version = await getVersion(documentId, versionId);
    elements.historyPreviewTitle.textContent = `Версія від ${new Intl.DateTimeFormat("uk-UA", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(version.created_at))}`;
    const fragment = document.createDocumentFragment();
    for (const paragraph of version.paragraphs) {
      const p = document.createElement("p");
      p.className = `history-preview__paragraph ${paragraphFormatClassName(normalizeParagraphFormat(paragraph.format_type))}`;
      p.textContent = paragraph.content;
      fragment.append(p);
    }
    elements.historyPreviewParagraphs.replaceChildren(fragment);
    elements.historyRestore.disabled = !canEdit;
    elements.historyRestoreError.hidden = true;
    elements.historyVersionsList.hidden = true;
    elements.historyLoadMore.hidden = true;
    elements.historyPreview.hidden = false;
  } catch (error) {
    showToast(errorMessage(error, "Не вдалося завантажити версію."), true);
  }
}

function showHistoryList() {
  elements.historyPreview.hidden = true;
  elements.historyVersionsList.hidden = false;
  elements.historyLoadMore.hidden = !historyHasMore;
  historyPreviewVersionId = null;
}

async function confirmRestoreVersion() {
  if (!canEdit || historyPreviewVersionId === null) {
    return;
  }
  elements.historyRestore.disabled = true;
  elements.historyRestore.classList.add("button--loading");
  elements.historyRestoreError.hidden = true;
  try {
    await restoreVersion(documentId, historyPreviewVersionId);
    elements.historyDialog.close();
    await reloadParagraphs();
    showToast("Документ відновлено до вибраної версії.");
  } catch (error) {
    elements.historyRestoreError.textContent =
      error instanceof ApiError && error.status === 409
        ? "Хтось зараз редагує документ. Спробуйте, коли блокування знято."
        : errorMessage(error, "Не вдалося відновити версію.");
    elements.historyRestoreError.hidden = false;
  } finally {
    elements.historyRestore.disabled = false;
    elements.historyRestore.classList.remove("button--loading");
  }
}

function openShareDialog() {
  if (currentRole !== "owner") {
    return;
  }
  elements.shareEmail.value = "";
  elements.shareRole.value = "editor";
  clearShareAddErrors();
  updateShareEmailState();
  renderShareMembers(currentMembers);
  activateShareTab("members");
  renderShareAccessMode(currentDocument.access_mode);
  elements.shareAccessLink.textContent = location.href;
  elements.shareDialog.showModal();
  elements.shareEmail.focus();
  void loadShareRequests();
}

function switchShareTab(event) {
  const tab = event.target.closest("[data-share-tab]");
  if (!tab) {
    return;
  }
  activateShareTab(tab.dataset.shareTab);
}

function activateShareTab(selectedTab) {
  const isMembersSelected = selectedTab === "members";
  elements.shareMembersTab.setAttribute("aria-selected", String(isMembersSelected));
  elements.shareRequestsTab.setAttribute("aria-selected", String(!isMembersSelected));
  elements.shareMembersPanel.hidden = !isMembersSelected;
  elements.shareRequestsPanel.hidden = isMembersSelected;
}

async function loadShareRequests() {
  accessRequestsLoading = true;
  accessRequestsLoadFailed = false;
  elements.sharePendingCount.textContent = "…";
  elements.shareRequestsLoading.hidden = false;
  elements.shareRequestsLoading.setAttribute("aria-busy", "true");
  elements.shareRequestsError.hidden = true;
  try {
    await refreshShareRequests();
  } catch (error) {
    accessRequestsLoadFailed = true;
    elements.sharePendingCount.textContent = "—";
    showShareRequestsError(accessRequestsErrorMessage(error));
  } finally {
    accessRequestsLoading = false;
    elements.shareRequestsLoading.hidden = true;
    elements.shareRequestsLoading.setAttribute("aria-busy", "false");
    renderShareRequests(currentAccessRequests);
  }
}

async function refreshShareRequests() {
  const response = await listAccessRequests(documentId);
  currentAccessRequests = response.requests;
  accessRequestsLoadFailed = false;
  elements.shareRequestsError.hidden = true;
  renderShareRequests(currentAccessRequests);
}

function renderShareRequests(requests) {
  const pendingCount = requests.filter((request) => request.status === "pending").length;
  elements.sharePendingCount.textContent = accessRequestsLoadFailed ? "—" : String(pendingCount);
  elements.shareRequestsEmpty.hidden =
    requests.length !== 0 || accessRequestsLoadFailed || accessRequestsLoading;
  const fragment = document.createDocumentFragment();
  for (const request of requests) {
    fragment.append(createShareRequestElement(request));
  }
  elements.shareRequestsList.replaceChildren(fragment);
}

function createShareRequestElement(request) {
  const article = document.createElement("article");
  article.className = "share-request";
  article.setAttribute("aria-busy", String(accessRequestActionId === request.id));

  const content = document.createElement("div");
  content.className = "share-request__content";
  const title = document.createElement("h4");
  title.className = "share-request__title";
  title.textContent =
    request.request_type === "role"
      ? `Запит на роль ${roleLabel(request.requested_role)}`
      : "Запит на доступ до документа";
  const requester = document.createElement("p");
  requester.className = "share-request__requester";
  requester.textContent =
    `Від: ${request.requester_name} (${request.requester_email})`;
  const created = document.createElement("p");
  created.className = "share-request__date";
  created.textContent = `Надіслано: ${formatAccessRequestDate(request.created_at)}`;
  content.append(title, requester, created);

  const actions = document.createElement("div");
  actions.className = "share-request__actions";
  if (request.status === "pending") {
    actions.append(
      createAccessRequestAction(request.id, "approve", "Підтвердити", "button button--primary button--small"),
      createAccessRequestAction(request.id, "reject", "Відхилити", "button button--secondary button--small"),
    );
  } else {
    const status = document.createElement("span");
    status.className = "badge";
    status.textContent = requestStatusLabel(request.status);
    actions.append(status);
  }
  article.append(content, actions);
  return article;
}

function createAccessRequestAction(requestId, action, label, className) {
  const button = document.createElement("button");
  button.className = className;
  button.type = "button";
  button.dataset.shareRequestAction = action;
  button.dataset.requestId = requestId;
  button.textContent = label;
  button.disabled = accessRequestsLoading || accessRequestActionId !== null;
  if (accessRequestActionId === requestId) {
    button.classList.add("button--loading");
  }
  return button;
}

async function handleShareRequestAction(event) {
  const button = event.target.closest("[data-share-request-action]");
  if (!button || accessRequestActionId !== null) {
    return;
  }
  const { requestId, shareRequestAction: action } = button.dataset;
  const accessRequest = currentAccessRequests.find((request) => request.id === requestId);
  accessRequestActionId = requestId;
  elements.shareRequestsError.hidden = true;
  renderShareRequests(currentAccessRequests);
  try {
    if (action === "approve") {
      await approveAccessRequest(documentId, requestId);
      const [requestsResponse, membersResponse] = await Promise.all([
        listAccessRequests(documentId),
        getDocumentMembers(documentId),
      ]);
      currentAccessRequests = requestsResponse.requests;
      currentMembers = [...membersResponse.members];
      renderShareMembers(currentMembers);
      renderShareRequests(currentAccessRequests);
      showToast(
        accessRequest?.request_type === "role"
          ? "Запит підтверджено. Роль редактора надано."
          : "Запит підтверджено. Доступ надано.",
      );
    } else {
      await rejectAccessRequest(documentId, requestId);
      await refreshShareRequests();
      showToast("Запит відхилено.");
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      try {
        await refreshShareRequests();
      } catch (refreshError) {
        showShareRequestsError(accessRequestsErrorMessage(refreshError));
        return;
      }
    }
    showShareRequestsError(accessRequestActionErrorMessage(error, action));
  } finally {
    accessRequestActionId = null;
    renderShareRequests(currentAccessRequests);
  }
}

function accessRequestsErrorMessage(error) {
  if (error instanceof ApiError && error.status === 403) {
    return "Керувати запитами може лише власник";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "Документ або запити не знайдено.";
  }
  return "Не вдалося завантажити запити. Спробуйте ще раз.";
}

function accessRequestActionErrorMessage(error, action) {
  if (error instanceof ApiError && error.status === 403) {
    return "Керувати запитами може лише власник";
  }
  if (error instanceof ApiError && error.status === 409) {
    return "Запит уже розглянуто";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "Запит не знайдено.";
  }
  return action === "approve"
    ? "Не вдалося підтвердити запит. Спробуйте ще раз."
    : "Не вдалося відхилити запит. Спробуйте ще раз.";
}

function showShareRequestsError(message) {
  elements.shareRequestsErrorMessage.textContent = message;
  elements.shareRequestsError.hidden = false;
}

function formatAccessRequestDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Дата невідома";
  }
  return new Intl.DateTimeFormat("uk-UA", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function requestStatusLabel(status) {
  const labels = new Map([
    ["pending", "Очікує рішення"],
    ["approved", "Підтверджено"],
    ["rejected", "Відхилено"],
  ]);
  return labels.get(status) ?? "Невідомий стан";
}

function updateShareEmailState() {
  const email = elements.shareEmail.value.trim();
  const valid = email.length > 0 && elements.shareEmail.checkValidity();
  elements.shareAddButton.disabled = !valid || shareAddPending;
  elements.shareEmail.setAttribute("aria-invalid", String(email.length > 0 && !valid));
  if (!valid && email.length > 0) {
    elements.shareEmailError.textContent = "Некоректна електронна пошта.";
    elements.shareEmailError.hidden = false;
  } else {
    elements.shareEmailError.hidden = true;
    elements.shareEmailError.textContent = "";
  }
}

async function addMember(event) {
  event.preventDefault();
  await submitMemberShare();
}

async function submitMemberShare() {
  const email = elements.shareEmail.value.trim();
  if (shareAddPending) {
    return;
  }
  if (!email || !elements.shareEmail.checkValidity()) {
    updateShareEmailState();
    elements.shareEmail.focus();
    return;
  }
  shareAddPending = true;
  clearShareAddErrors();
  elements.shareAddForm.setAttribute("aria-busy", "true");
  elements.shareEmail.disabled = true;
  elements.shareRole.disabled = true;
  elements.shareAddButton.disabled = true;
  elements.shareAddButton.classList.add("button--loading");
  try {
    const member = await shareDocument(documentId, email, elements.shareRole.value);
    const index = currentMembers.findIndex((item) => item.user_id === member.user_id);
    if (index === -1) {
      currentMembers.push(member);
    } else {
      currentMembers[index] = member;
    }
    renderShareMembers(currentMembers);
    elements.shareEmail.value = "";
    clearShareAddErrors();
  } catch (error) {
    showShareEmailError(error);
  } finally {
    shareAddPending = false;
    elements.shareAddForm.removeAttribute("aria-busy");
    elements.shareEmail.disabled = false;
    elements.shareRole.disabled = false;
    elements.shareAddButton.classList.remove("button--loading");
    updateShareEmailState();
  }
}

function toggleMemberRoleMenu(trigger) {
  const memberId = trigger.dataset.memberRoleMenu;
  if (openMemberRoleMenuId === memberId) {
    closeMemberRoleMenu();
    return;
  }
  openMemberRoleMenu(memberId);
}

function openMemberRoleMenu(memberId, direction = 0) {
  const member = currentMembers.find((item) => item.user_id === memberId);
  const action = memberRoleActions.get(memberId);
  if (!member || action?.status === "loading") {
    return;
  }
  closeMemberRoleMenu();
  const trigger = [...elements.shareMembers.querySelectorAll("[data-member-role-menu]")]
    .find((item) => item.dataset.memberRoleMenu === memberId);
  const menu = [...elements.shareMembers.querySelectorAll("[data-member-role-menu-container]")]
    .find((item) => item.dataset.memberRoleMenuContainer === memberId);
  if (!trigger || !menu) {
    return;
  }
  openMemberRoleMenuId = memberId;
  trigger.setAttribute("aria-expanded", "true");
  menu.hidden = false;
  const options = [...menu.querySelectorAll("[data-member-role-choice]")];
  const currentIndex = options.findIndex((option) => option.dataset.role === member.role);
  const focusIndex = direction === 0
    ? Math.max(currentIndex, 0)
    : (Math.max(currentIndex, 0) + direction + options.length) % options.length;
  options[focusIndex]?.focus();
}

function closeMemberRoleMenu(restoreFocus = false) {
  if (openMemberRoleMenuId === null) {
    return;
  }
  const memberId = openMemberRoleMenuId;
  const trigger = [...elements.shareMembers.querySelectorAll("[data-member-role-menu]")]
    .find((item) => item.dataset.memberRoleMenu === memberId);
  const menu = [...elements.shareMembers.querySelectorAll("[data-member-role-menu-container]")]
    .find((item) => item.dataset.memberRoleMenuContainer === memberId);
  openMemberRoleMenuId = null;
  trigger?.setAttribute("aria-expanded", "false");
  if (menu) {
    menu.hidden = true;
  }
  if (restoreFocus && trigger && !trigger.disabled) {
    trigger.focus();
  }
}

function handleMemberRoleMenuKeydown(event) {
  const trigger = event.target.closest("[data-member-role-menu]");
  if (trigger) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openMemberRoleMenu(
        trigger.dataset.memberRoleMenu,
        event.key === "ArrowDown" ? 1 : -1,
      );
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openMemberRoleMenu(trigger.dataset.memberRoleMenu);
    }
    return;
  }

  const option = event.target.closest("[data-member-role-choice]");
  if (!option) {
    return;
  }
  const memberId = option.dataset.memberRoleChoice;
  if (event.key === "Escape") {
    event.preventDefault();
    closeMemberRoleMenu(true);
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const options = [...option.parentElement.querySelectorAll("[data-member-role-choice]")];
    const currentIndex = options.indexOf(option);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    options[(currentIndex + direction + options.length) % options.length]?.focus();
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const options = [...option.parentElement.querySelectorAll("[data-member-role-choice]")];
    options[event.key === "Home" ? 0 : options.length - 1]?.focus();
  } else if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    void chooseMemberRole(memberId, option.dataset.role);
  } else if (event.key === "Tab") {
    event.preventDefault();
    const row = option.closest(".share-member");
    const nextFocus = event.shiftKey
      ? row?.querySelector("[data-member-role-menu]")
      : row?.querySelector("[data-revoke-member]");
    closeMemberRoleMenu();
    nextFocus?.focus();
  }
}

async function chooseMemberRole(memberId, role) {
  closeMemberRoleMenu();
  const member = currentMembers.find((item) => item.user_id === memberId);
  if (member && member.role !== role) {
    await updateMemberRole(memberId, role);
  }
  const trigger = [...elements.shareMembers.querySelectorAll("[data-member-role-menu]")]
    .find((item) => item.dataset.memberRoleMenu === memberId);
  trigger?.focus();
}

async function updateMemberRole(memberId, role) {
  if (currentRole !== "owner" || memberRoleActions.get(memberId)?.status === "loading") {
    return;
  }
  const member = currentMembers.find((item) => item.user_id === memberId);
  if (!member) {
    return;
  }
  memberRoleActions.set(memberId, { role, status: "loading" });
  renderShareMembers(currentMembers);
  try {
    const updated = await shareDocument(documentId, member.email, role);
    const index = currentMembers.findIndex((item) => item.user_id === memberId);
    if (index !== -1) {
      currentMembers[index] = updated;
    }
    memberRoleActions.delete(memberId);
    renderShareMembers(currentMembers);
    showToast("Роль учасника змінено.");
  } catch (error) {
    memberRoleActions.set(memberId, {
      role,
      status: "error",
      message: memberRoleErrorMessage(error),
    });
    renderShareMembers(currentMembers);
  }
}

function retryMemberRole(event) {
  const button = event.target.closest("[data-retry-member-role]");
  if (!button) {
    return;
  }
  void chooseMemberRole(button.dataset.retryMemberRole, button.dataset.role);
}

function openRevokeDialog(event) {
  const button = event.target.closest("[data-revoke-member]");
  if (!button || currentRole !== "owner") {
    return;
  }
  const memberId = button.dataset.revokeMember;
  const member = currentMembers.find((item) => item.user_id === memberId);
  if (!member || member.role === "owner") {
    return;
  }
  pendingRevokeUserId = memberId;
  elements.revokeDescription.textContent =
    `Доступ до документа для «${member.name}» буде відкликано.`;
  elements.revokeError.hidden = true;
  elements.revokeErrorMessage.textContent = "";
  elements.revokeConfirm.textContent = "Відкликати доступ";
  elements.revokeConfirm.disabled = false;
  elements.revokeDialog.showModal();
  elements.revokeDialog
    .querySelector("[data-dialog-close='revoke-access-dialog']")
    .focus();
}

async function confirmRevokeAccess() {
  const memberId = pendingRevokeUserId;
  if (!memberId || currentRole !== "owner" || revocationPending) {
    return;
  }
  revocationPending = true;
  elements.revokeDialog.setAttribute("aria-busy", "true");
  elements.revokeError.hidden = true;
  elements.revokeConfirm.disabled = true;
  elements.revokeConfirm.classList.add("button--loading");
  elements.revokeConfirm.textContent = "Відкликаємо…";
  elements.revokeDialog
    .querySelector("[data-dialog-close='revoke-access-dialog']")
    .disabled = true;
  try {
    await revokeAccess(documentId, memberId);
    currentMembers = currentMembers.filter(
      (item) => item.user_id !== memberId,
    );
    memberRoleActions.delete(memberId);
    renderShareMembers(currentMembers);
    pendingRevokeUserId = null;
    elements.revokeDialog.close();
    showToast("Доступ учасника відкликано.");
  } catch (error) {
    elements.revokeErrorMessage.textContent = revokeErrorMessage(error);
    elements.revokeError.hidden = false;
    elements.revokeConfirm.textContent = "Повторити";
  } finally {
    revocationPending = false;
    elements.revokeDialog.removeAttribute("aria-busy");
    elements.revokeConfirm.disabled = false;
    elements.revokeConfirm.classList.remove("button--loading");
    elements.revokeDialog
      .querySelector("[data-dialog-close='revoke-access-dialog']")
      .disabled = false;
  }
}

function renderAccessDetails(mode) {
  elements.accessDetails.textContent = currentRole
    ? `Власник: ${currentOwnerName ?? "невідомий"} · ${accessModeLabel(mode)}.`
    : "Роль поточного користувача не повертається API.";
}

function renderShareAccessMode(mode) {
  const restricted = mode !== "link";
  elements.shareAccessMode.value = restricted ? "restricted" : "link";
  elements.shareAccessTitle.textContent = restricted ? "Обмежений" : "За посиланням";
  elements.shareAccessDescription.textContent = restricted
    ? "Документ бачать лише додані учасники. Посилання саме по собі не надає доступу."
    : "За посиланням потрібна автентифікація. Після входу користувач отримує роль «Гість» — лише читання.";
}

async function onAccessModeChange() {
  if (currentRole !== "owner" || accessModePending) {
    return;
  }
  const previousMode = currentDocument.access_mode === "link" ? "link" : "restricted";
  const nextMode = elements.shareAccessMode.value;
  if (nextMode === previousMode) {
    return;
  }
  accessModePending = true;
  elements.shareAccessMode.disabled = true;
  try {
    const response = await changeAccessMode(documentId, nextMode);
    currentDocument = { ...currentDocument, access_mode: response.mode };
    renderShareAccessMode(response.mode);
    renderAccessDetails(response.mode);
    showToast(
      response.mode === "link"
        ? "Тепер документ доступний за посиланням."
        : "Тепер документ бачать лише додані учасники.",
    );
  } catch (error) {
    renderShareAccessMode(previousMode);
    if (error instanceof ApiError && error.status === 403) {
      showToast("Змінювати режим доступу може лише власник.", true);
    } else {
      showToast(errorMessage(error, "Не вдалося змінити режим доступу."), true);
    }
  } finally {
    accessModePending = false;
    elements.shareAccessMode.disabled = false;
  }
}

async function copyDocumentLink() {
  try {
    await navigator.clipboard.writeText(location.href);
    showToast("Посилання скопійовано.");
  } catch {
    showToast("Не вдалося скопіювати посилання.", true);
  }
}

function renderShareMembers(members) {
  closeMemberRoleMenu();
  elements.shareMembersCount.textContent = String(members?.length ?? 0);
  const fragment = document.createDocumentFragment();
  for (const member of members ?? []) {
    const row = document.createElement("div");
    row.className = "share-member";

    const avatar = document.createElement("span");
    const role = ["owner", "editor", "guest"].includes(member.role)
      ? member.role
      : "unknown";
    avatar.className = `avatar${role === "unknown" ? "" : ` avatar--${role}`}`;
    avatar.textContent = initials(member.name);
    avatar.setAttribute("aria-hidden", "true");

    const details = document.createElement("div");
    details.className = "share-member__details";
    const nameRow = document.createElement("div");
    nameRow.className = "share-member__name-row";
    const name = document.createElement("span");
    name.className = "share-member__name";
    name.textContent = member.name;
    nameRow.append(name);
    const isCurrentUser =
      member.email.toLocaleLowerCase("uk-UA") ===
      currentUserEmail?.toLocaleLowerCase("uk-UA");
    if (member.role === "owner") {
      const badge = document.createElement("span");
      badge.className = "badge badge--owner";
      badge.textContent = "Власник";
      nameRow.append(badge);
      if (isCurrentUser) {
        const you = document.createElement("span");
        you.className = "share-member__you";
        you.textContent = "· ви";
        nameRow.append(you);
      }
    }
    const email = document.createElement("span");
    email.className = "share-member__email";
    email.textContent = member.email;
    details.append(nameRow, email);

    row.append(avatar, details);
    if (member.role !== "owner") {
      const actions = document.createElement("div");
      actions.className = "share-member__actions";
      const roleAction = memberRoleActions.get(member.user_id);
      actions.setAttribute("aria-busy", String(roleAction?.status === "loading"));
      const roleMenuId = `share-role-menu-${member.user_id}`;
      const roleControl = document.createElement("div");
      roleControl.className = "share-member__role-control";
      const trigger = document.createElement("button");
      trigger.className = "share-member__role";
      trigger.type = "button";
      trigger.dataset.memberRoleMenu = member.user_id;
      trigger.setAttribute("aria-haspopup", "menu");
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-controls", roleMenuId);
      trigger.setAttribute("aria-label", `Змінити роль учасника ${member.name}`);
      trigger.disabled = roleAction?.status === "loading";
      const roleLabelText = document.createElement("span");
      roleLabelText.textContent = roleLabel(member.role);
      const chevron = document.createElement("img");
      chevron.src = "assets/icon-chevron-down.svg";
      chevron.width = 16;
      chevron.height = 16;
      chevron.alt = "";
      trigger.append(roleLabelText, chevron);

      const menu = document.createElement("div");
      menu.className = "share-member__role-menu";
      menu.id = roleMenuId;
      menu.dataset.memberRoleMenuContainer = member.user_id;
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-label", `Роль учасника ${member.name}`);
      menu.hidden = true;
      for (const [value, label] of [["editor", "Редактор"], ["guest", "Гість"]]) {
        const option = document.createElement("button");
        option.className = "share-member__role-option";
        option.type = "button";
        option.setAttribute("role", "menuitemradio");
        option.setAttribute("aria-checked", String(member.role === value));
        option.dataset.memberRoleChoice = member.user_id;
        option.dataset.role = value;
        option.textContent = label;
        menu.append(option);
      }
      const revoke = document.createElement("button");
      revoke.className = "button button--quiet button--small share-member__revoke";
      revoke.type = "button";
      revoke.dataset.revokeMember = member.user_id;
      revoke.textContent = "Відкликати";
      revoke.disabled = roleAction?.status === "loading";
      roleControl.append(trigger, menu);
      actions.append(roleControl, revoke);
      if (roleAction?.status === "loading") {
        const status = document.createElement("span");
        status.className = "share-member__status";
        status.setAttribute("role", "status");
        const spinner = document.createElement("span");
        spinner.className = "spinner";
        spinner.setAttribute("aria-hidden", "true");
        status.append(spinner, document.createTextNode("Зберігаємо роль…"));
        actions.append(status);
      } else if (roleAction?.status === "error") {
        const error = document.createElement("span");
        error.className = "share-member__error";
        error.setAttribute("role", "alert");
        error.textContent = roleAction.message;
        const retry = document.createElement("button");
        retry.className = "button button--secondary button--small";
        retry.type = "button";
        retry.dataset.retryMemberRole = member.user_id;
        retry.dataset.role = roleAction.role;
        retry.textContent = "Повторити";
        actions.append(error, retry);
      }
      row.append(actions);
    }
    fragment.append(row);
  }
  elements.shareMembers.replaceChildren(fragment);
}

function showShareEmailError(error) {
  if (error instanceof ApiError && [404, 409].includes(error.status)) {
    elements.shareEmailError.textContent = accessErrorMessage(error);
    elements.shareEmailError.hidden = false;
    return;
  }
  elements.shareAddErrorMessage.textContent = accessErrorMessage(error);
  elements.shareAddError.hidden = false;
}

function clearShareAddErrors() {
  elements.shareEmailError.hidden = true;
  elements.shareEmailError.textContent = "";
  elements.shareAddError.hidden = true;
  elements.shareAddErrorMessage.textContent = "";
}

function accessErrorMessage(error) {
  if (error.status === 404) {
    return "Користувача з таким email не знайдено";
  }
  if (error.status === 409) {
    return "Роль власника змінити не можна";
  }
  if (error.status === 403) {
    return "Керувати доступом може лише власник";
  }
  return "Не вдалося виконати дію з доступом.";
}

function memberRoleErrorMessage(error) {
  if (error instanceof ApiError && error.status === 404) {
    return "Учасника не знайдено або його доступ уже змінено.";
  }
  if (error instanceof ApiError && error.status === 409) {
    return "Роль власника змінити не можна";
  }
  if (error instanceof ApiError && error.status === 403) {
    return "Керувати доступом може лише власник";
  }
  return "Не вдалося змінити роль. Спробуйте ще раз.";
}

function revokeErrorMessage(error) {
  if (error instanceof ApiError && error.status === 403) {
    return "Керувати доступом може лише власник";
  }
  if (error instanceof ApiError && error.status === 404) {
    return "Учасника не знайдено або його доступ уже відкликано.";
  }
  if (error instanceof ApiError && error.status === 409) {
    return "Відкликати доступ власника не можна";
  }
  return "Не вдалося відкликати доступ. Спробуйте ще раз.";
}

function openTrashDialog() {
  if (currentRole !== "owner") {
    return;
  }
  elements.trashDescription.textContent =
    `«${currentDocument.title}» буде переміщено до кошика. Документ можна буде відновити.`;
  elements.actions.open = false;
  elements.trashDialog.showModal();
}

async function confirmMoveToTrash() {
  if (!(await saveQueue.flushAll())) {
    elements.trashDialog.close();
    showToast("Спершу виправте або збережіть незбережені зміни.", true);
    return;
  }
  elements.trashConfirm.disabled = true;
  elements.trashConfirm.classList.add("button--loading");
  try {
    await moveDocumentToTrash(documentId);
    location.assign("trash.html");
  } catch (error) {
    handleWriteError(error);
    elements.trashDialog.close();
    showToast(errorMessage(error, "Не вдалося перемістити документ до кошика."), true);
  } finally {
    elements.trashConfirm.disabled = false;
    elements.trashConfirm.classList.remove("button--loading");
  }
}

async function createNewDocument() {
  if (!(await saveQueue.flushAll())) {
    showToast("Спершу виправте або збережіть незбережені зміни.", true);
    return;
  }
  elements.createDocument.disabled = true;
  elements.createDocument.classList.add("button--loading");
  try {
    const created = await createDocument("", crypto.randomUUID());
    location.assign(`document.html?id=${encodeURIComponent(created.id)}`);
  } catch (error) {
    showToast(errorMessage(error, "Не вдалося створити документ."), true);
  } finally {
    elements.createDocument.disabled = false;
    elements.createDocument.classList.remove("button--loading");
  }
}

function setFormatToolbarEnabled() {
  updateFormatToolbarState();
}

function setReadOnly(message) {
  canEdit = false;
  saveQueue.disable();
  elements.documentTitle.readOnly = true;
  elements.addParagraph.disabled = true;
  elements.formatToolbar
    ?.querySelectorAll("button")
    .forEach((button) => {
      button.disabled = true;
    });
  elements.trashDocument.disabled = true;
  elements.paragraphList.querySelectorAll("textarea").forEach((textarea) => {
    textarea.readOnly = true;
  });
  elements.paragraphList.querySelectorAll(".document-paragraph__controls").forEach((controls) => {
    controls.remove();
  });
  paragraphLocks.applyAll();
  updateFormatToolbarState();
  elements.readonlyMessage.textContent = message;
  elements.readonlyBanner.hidden = false;
  elements.actions.hidden = true;
  if (currentRole === "guest" || currentRole === null) {
    elements.accessDetails.textContent = "Режим читання.";
  }
}

function handleWriteError(error, paragraphId = null) {
  if (error instanceof ApiError && error.status === 403) {
    setReadOnly("Недостатньо прав для редагування. Документ відкрито лише для читання.");
  } else if (error instanceof ApiError && error.status === 409) {
    if (Number.isSafeInteger(paragraphId)) {
      paragraphLocks.markRestConflict(paragraphId);
      updateFormatToolbarState();
      showToast("Абзац зараз редагує інший користувач", true);
    }
  }
}

function showSaveState(state, error) {
  elements.saveStatus.classList.remove(
    "document-save-status--saved",
    "document-save-status--saving",
    "document-save-status--error",
  );
  elements.retrySave.hidden = true;
  elements.saveStatus.setAttribute("aria-busy", String(state === "saving" || state === "pending"));

  if (state === "saving") {
    elements.saveStatus.classList.add("document-save-status--saving");
    elements.saveStatusText.textContent = "Зберігаємо…";
  } else if (state === "pending") {
    elements.saveStatusText.textContent = "Зміни очікують збереження…";
  } else if (state === "error") {
    elements.saveStatus.classList.add("document-save-status--error");
    if (error instanceof ApiError && error.status === 409) {
      elements.saveStatusText.textContent =
        "Абзац зараз редагує інший користувач. Зміни не збережені.";
    } else {
      elements.saveStatusText.textContent = error instanceof ApiError
        ? `${error.message}. Повторимо через 5 секунд.`
        : "Помилка збереження. Повторимо через 5 секунд.";
      elements.retrySave.hidden = false;
    }
  } else if (state === "validation") {
    elements.saveStatus.classList.add("document-save-status--error");
    elements.saveStatusText.textContent = "Виправте позначене поле. Зміни не збережені.";
  } else if (state === "readonly") {
    elements.saveStatusText.textContent = "Лише читання";
  } else {
    elements.saveStatus.classList.add("document-save-status--saved");
    elements.saveStatusText.textContent = "Збережено";
  }
}

function showLoadError(message) {
  elements.loading.hidden = true;
  elements.editorView.hidden = true;
  elements.noAccessView.hidden = true;
  elements.errorMessage.textContent = message;
  elements.error.hidden = false;
}

function hideLoadError() {
  elements.error.hidden = true;
  elements.errorMessage.textContent = "";
}

function setLoading(isLoading) {
  elements.loading.hidden = !isLoading;
  elements.loading.setAttribute("aria-busy", String(isLoading));
}

function setStructuralActionsBusy(isBusy) {
  elements.addParagraph.disabled = isBusy || !canEdit;
  elements.paragraphList.querySelectorAll(".document-paragraph__controls button").forEach((button) => {
    button.disabled = isBusy || button.dataset.baseDisabled === "true";
  });
  elements.deleteParagraphConfirm.disabled = isBusy;
  if (!isBusy) {
    paragraphLocks.applyAll();
  }
}

function showFieldError(input, errorElement, message) {
  input.classList.add("document-title-input--invalid");
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "title-error");
  errorElement.textContent = message;
  errorElement.hidden = false;
}

function clearFieldError(input, errorElement) {
  input.classList.remove("document-title-input--invalid");
  input.removeAttribute("aria-invalid");
  input.removeAttribute("aria-describedby");
  errorElement.textContent = "";
  errorElement.hidden = true;
}

function showParagraphLengthError(textarea) {
  let error = textarea.parentElement.querySelector(".document-paragraph__error");
  if (!error) {
    error = document.createElement("span");
    error.id = `paragraph-length-error-${textarea.dataset.paragraphId}`;
    error.className = "document-field-error document-paragraph__error";
  }
  textarea.setAttribute("aria-describedby", `format-help ${error.id}`);
  error.textContent = `Максимум ${MAX_PARAGRAPH_LENGTH} символів.`;
  textarea.after(error);
}

function clearParagraphLengthError(textarea) {
  textarea.removeAttribute("aria-invalid");
  textarea.setAttribute("aria-describedby", "format-help");
  const error = textarea.parentElement.querySelector(".document-paragraph__error");
  error?.remove();
}

function warnAboutUnsavedChanges(event) {
  if (!saveQueue.hasPendingChanges) {
    return;
  }
  event.preventDefault();
  event.returnValue = "";
}

function parseDocumentId() {
  const value = new URLSearchParams(location.search).get("id");
  if (!value || !/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function paragraphKey(id) {
  return `paragraph:${id}`;
}

function roleLabel(role) {
  const labels = new Map([
    ["owner", "Власник"],
    ["editor", "Редактор"],
    ["guest", "Гість"],
  ]);
  return labels.get(role) ?? "Невідома роль";
}

function accessModeLabel(mode) {
  const labels = new Map([
    ["restricted", "Доступ лише для запрошених учасників"],
    ["link", "Доступ за посиланням"],
  ]);
  return labels.get(mode) ?? "Режим доступу недоступний";
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toLocaleUpperCase("uk-UA");
}

function errorMessage(error, fallback) {
  return error instanceof ApiError ? error.message : fallback;
}

/*p.s. File was created by Copilot and reviewed by Olha Bidochka*/
