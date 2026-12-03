"""``DocumentService``: сценарії роботи з документами й абзацами.

Сервіс не знає ні про HTTP, ні про конкретне сховище: він працює
через порти ``DocumentRepository`` і ``ParagraphRepository`` та
перевіряє права через IAM перед КОЖНОЮ операцією (інтерфейс I-11).
Права перевіряються ДО пошуку документа: сторонній отримає 403 і для
чужого, і для неіснуючого id, тож не дізнається, які документи існують.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timedelta
from collections.abc import Iterator
from uuid import UUID

from src.documents.errors import (
    DocumentLockedError,
    DocumentNotFoundError,
    DocumentNotInTrashError,
    DocumentVersionNotFoundError,
    IdempotencyConflictError,
    InlineFormatsRequiredError,
    ParagraphLockedError,
    ParagraphNotFoundError,
)
from src.documents.inline_formats import (
    InlineFormatRange,
    normalize_inline_formats,
)
from src.documents.models import (
    CreateOutcome,
    Document,
    DocumentVersion,
    Page,
    Paragraph,
    ParagraphFormat,
    VersionParagraph,
)
from src.documents.ports import (
    DocumentEvents,
    DocumentRepository,
    ParagraphLocks,
    ParagraphRepository,
    VersionRepository,
)
from src.iam import AccessService, Action
from src.iam.ports import Clock

DEFAULT_TITLE = "Без назви"  # FR-010
TRASH_RETENTION = timedelta(days=30)  # FR-023
VERSION_INTERVAL = timedelta(minutes=5)  # FR-030
logger = logging.getLogger(__name__)


class DocumentService:
    """Документи, кошик і абзаци від імені конкретного користувача."""

    def __init__(
        self,
        *,
        documents: DocumentRepository,
        paragraphs: ParagraphRepository,
        versions: VersionRepository,
        access: AccessService,
        clock: Clock,
        locks: ParagraphLocks | None = None,
        events: DocumentEvents | None = None,
    ) -> None:
        self._documents = documents
        self._paragraphs = paragraphs
        self._versions = versions
        self._access = access
        self._clock = clock
        self._locks = locks
        self._events = events

    #
    # Документи
    #

    def create(
        self, user_id: UUID, idempotency_key: str, title: str | None
    ) -> CreateOutcome:
        """Створює документ або повертає вже створений з тим самим ключем.

        Без назви документ називається «Без назви» (FR-010), режим
        доступу — «Обмежений» (FR-009), автор стає власником (FR-008).

        Raises:
            IdempotencyConflictError: Ключ уже використаний з іншою
                назвою (FR-013).
        """
        now = self._clock.now()
        effective_title = title or DEFAULT_TITLE
        outcome = self._documents.create(
            user_id, idempotency_key, effective_title, now
        )
        if not outcome.created and _is_expired(outcome.document, now):
            # Ключ належить документу, який пролежав у кошику 30 днів, але
            # планувальник ще не встиг його видалити. Такий документ уже
            # вважається видаленим, тож повтор має створити новий. Робимо
            # те саме, що зробив би планувальник, і пробуємо ще раз. Це
            # рідкісний випадок (повтор ключа через місяць), тому звичайне
            # створення документа очищення кошика не запускає.
            self._documents.purge_trashed_before(now - TRASH_RETENTION)
            outcome = self._documents.create(
                user_id, idempotency_key, effective_title, now
            )
        if not outcome.created and outcome.requested_title != effective_title:
            raise IdempotencyConflictError()
        # Повтор надає роль ще раз: якщо після створення документа запис
        # ролі не встиг відбутися, повтор запиту це виправить.
        self._access.grant_owner(outcome.document.id, user_id)
        return outcome

    def list_active(
        self, user_id: UUID, limit: int, offset: int
    ) -> Page[Document]:
        """Сторінка активних документів, доступних користувачеві."""
        visible = self._access.accessible_document_ids(user_id)
        return self._documents.list_active(visible, limit, offset)

    def list_trash(
        self, user_id: UUID, limit: int, offset: int
    ) -> Page[Document]:
        """Сторінка кошика: документи, які користувач може відновити.

        Прострочені документи (30 днів і більше) не показуються, навіть
        якщо планувальник їх ще не видалив (FR-023).
        """
        restorable = {
            document_id
            for document_id in self._access.accessible_document_ids(user_id)
            if self._access.has_permission(user_id, document_id, Action.TRASH)
        }
        return self._documents.list_trashed(
            restorable,
            limit,
            offset,
            deleted_after=self._clock.now() - TRASH_RETENTION,
        )

    def get(self, user_id: UUID, document_id: int) -> Document:
        """Активний документ.

        Raises:
            AccessDeniedError: Немає права на перегляд.
            DocumentNotFoundError: Документа немає або він у кошику.
        """
        self._access.check(user_id, document_id, Action.VIEW)
        return self._require_active(document_id)

    def list_versions(
        self, user_id: UUID, document_id: int, limit: int, offset: int
    ) -> Page[DocumentVersion]:
        """Історія версій активного документа (FR-031)."""
        self._access.check(user_id, document_id, Action.VIEW)
        self._require_active(document_id)
        return self._versions.list(document_id, limit, offset)

    def get_version(
        self, user_id: UUID, document_id: int, version_id: int
    ) -> DocumentVersion:
        """Вміст версії активного документа для попереднього перегляду."""
        self._access.check(user_id, document_id, Action.VIEW)
        self._require_active(document_id)
        version = self._versions.get(document_id, version_id)
        if version is None:
            raise DocumentVersionNotFoundError(document_id, version_id)
        return version

    def restore_version(
        self, user_id: UUID, document_id: int, version_id: int
    ) -> DocumentVersion:
        """Атомарно відновлює знімок для редактора активного документа."""
        self._access.check(user_id, document_id, Action.EDIT)
        self._require_active(document_id)
        if self._locks is not None and not self._locks.begin_restore(
            document_id
        ):
            raise DocumentLockedError()
        try:
            restored = self._versions.restore(
                document_id, version_id, user_id, self._clock.now()
            )
            self._notify_changed(document_id, "paragraphs", user_id)
            return restored
        finally:
            if self._locks is not None:
                self._locks.end_restore(document_id)

    def rename(self, user_id: UUID, document_id: int, title: str) -> Document:
        """Змінює назву активного документа (FR-014)."""
        self._access.check(user_id, document_id, Action.EDIT)
        now = self._clock.now()
        document = self._change_active(
            document_id, lambda d: replace(d, title=title, updated_at=now)
        )
        self._notify_changed(document_id, "title", user_id)
        return document

    def move_to_trash(self, user_id: UUID, document_id: int) -> Document:
        """М'яко видаляє документ: він переходить у кошик (FR-019)."""
        self._access.check(user_id, document_id, Action.TRASH)
        now = self._clock.now()
        document = self._change_active(
            document_id, lambda d: replace(d, deleted_at=now, updated_at=now)
        )
        self._notify_changed(document_id, "trashed", user_id)
        return document

    def restore(self, user_id: UUID, document_id: int) -> Document:
        """Повертає документ із кошика без зміни назви й вмісту (FR-020).

        Raises:
            AccessDeniedError: Не власник (FR-022).
            DocumentNotInTrashError: Документа немає в кошику або він
                пролежав там 30 днів і чекає на остаточне видалення.
        """
        self._access.check(user_id, document_id, Action.TRASH)
        now = self._clock.now()

        def restored(document: Document) -> Document:
            # Прострочений документ уже вважається видаленим, навіть
            # якщо планувальник ще не дійшов до нього (FR-023).
            if not document.is_trashed or _is_expired(document, now):
                raise DocumentNotInTrashError(document_id)
            return replace(document, deleted_at=None, updated_at=now)

        result = self._documents.update(document_id, restored)
        if result is None:
            raise DocumentNotInTrashError(document_id)
        return result

    #
    # Абзаци
    #

    def list_paragraphs(
        self, user_id: UUID, document_id: int
    ) -> list[Paragraph]:
        """Абзаци активного документа в порядку позицій."""
        self._access.check(user_id, document_id, Action.VIEW)
        self._require_active(document_id)
        return self._paragraphs.list_for_document(document_id)

    def get_paragraph(
        self, user_id: UUID, document_id: int, paragraph_id: int
    ) -> Paragraph:
        """Один абзац активного документа."""
        self._access.check(user_id, document_id, Action.VIEW)
        self._require_active(document_id)
        paragraph = self._paragraphs.get(document_id, paragraph_id)
        if paragraph is None:
            raise ParagraphNotFoundError(document_id, paragraph_id)
        return paragraph

    def add_paragraph(
        self,
        user_id: UUID,
        document_id: int,
        content: str,
        position: int | None,
        format_type: ParagraphFormat = ParagraphFormat.NORMAL,
        inline_formats: tuple[InlineFormatRange, ...] = (),
    ) -> Paragraph:
        """Вставляє абзац; ``None`` — у кінець документа.

        Raises:
            InsertPositionError: Позиція більша за кількість абзаців.
        """
        self._access.check(user_id, document_id, Action.EDIT)
        self._require_active(document_id)
        with self._paragraph_change(document_id):
            paragraph = self._paragraphs.insert(
                document_id, position, content, format_type
            )
            self._touch(document_id)
            self._snapshot_version(document_id, user_id)
            self._notify_changed(document_id, "paragraphs", user_id)
            return paragraph
        normalized_inline_formats = normalize_inline_formats(
            content, list(inline_formats)
        )
        paragraph = self._paragraphs.insert(
            document_id,
            position,
            content,
            format_type,
            normalized_inline_formats,
        )
        self._touch(document_id)
        self._snapshot_version(document_id, user_id)
        self._notify_changed(document_id, "paragraphs", user_id)
        return paragraph

    def update_paragraph(
        self,
        user_id: UUID,
        document_id: int,
        paragraph_id: int,
        content: str | None,
        position: int | None,
        format_type: ParagraphFormat | None = None,
        inline_formats: tuple[InlineFormatRange, ...] | None = None,
    ) -> Paragraph:
        """Змінює текст і/або позицію абзацу.

        Raises:
            ParagraphNotFoundError: Абзацу немає в документі.
            MovePositionError: Нова позиція поза документом.
        """
        self._access.check(user_id, document_id, Action.EDIT)
        self._require_active(document_id)
        with self._paragraph_change(document_id):
            current = self._paragraphs.get(document_id, paragraph_id)
            if current is None:
                raise ParagraphNotFoundError(document_id, paragraph_id)
            self._ensure_paragraph_unlocked(user_id, document_id, paragraph_id)
            paragraph = self._paragraphs.update(
                document_id, paragraph_id, content, position, format_type
            )
            if paragraph is None:
                raise ParagraphNotFoundError(document_id, paragraph_id)
            self._touch(document_id)
            self._snapshot_version(document_id, user_id)
            if (position is not None and position != current.position) or (
                format_type is not None and format_type != current.format_type
            ):
                self._notify_changed(document_id, "paragraphs", user_id)
            return paragraph
        current = self._paragraphs.get(document_id, paragraph_id)
        if current is None:
            raise ParagraphNotFoundError(document_id, paragraph_id)
        self._ensure_paragraph_unlocked(user_id, document_id, paragraph_id)
        new_content = current.content if content is None else content
        if (
            content is not None
            and content != current.content
            and inline_formats is None
            and current.inline_formats
        ):
            raise InlineFormatsRequiredError()
        normalized_inline_formats = (
            None
            if inline_formats is None
            else normalize_inline_formats(new_content, list(inline_formats))
        )
        paragraph = self._paragraphs.update(
            document_id,
            paragraph_id,
            content,
            position,
            format_type,
            normalized_inline_formats,
        )
        if paragraph is None:
            raise ParagraphNotFoundError(document_id, paragraph_id)
        self._touch(document_id)
        self._snapshot_version(document_id, user_id)
        if (position is not None and position != current.position) or (
            format_type is not None and format_type != current.format_type
        ):
            self._notify_changed(document_id, "paragraphs", user_id)
        return paragraph

    def delete_paragraph(
        self, user_id: UUID, document_id: int, paragraph_id: int
    ) -> None:
        """Видаляє абзац; наступні зсуваються на одну позицію вгору."""
        self._access.check(user_id, document_id, Action.EDIT)
        self._require_active(document_id)
        with self._paragraph_change(document_id):
            if self._paragraphs.get(document_id, paragraph_id) is None:
                raise ParagraphNotFoundError(document_id, paragraph_id)
            self._ensure_paragraph_unlocked(user_id, document_id, paragraph_id)
            if not self._paragraphs.delete(document_id, paragraph_id):
                raise ParagraphNotFoundError(document_id, paragraph_id)
            if self._locks is not None:
                self._locks.release(document_id, paragraph_id, user_id)
            self._touch(document_id)
            self._snapshot_version(document_id, user_id)
            self._notify_changed(document_id, "paragraphs", user_id)

    #
    # Допоміжне
    #

    def _require_active(self, document_id: int) -> Document:
        document = self._documents.get(document_id)
        if document is None or document.is_trashed:
            raise DocumentNotFoundError(document_id)
        return document

    def _change_active(
        self, document_id: int, change: Callable[[Document], Document]
    ) -> Document:
        def guarded(document: Document) -> Document:
            if document.is_trashed:
                raise DocumentNotFoundError(document_id)
            return change(document)

        result = self._documents.update(document_id, guarded)
        if result is None:
            raise DocumentNotFoundError(document_id)
        return result

    def _touch(self, document_id: int) -> None:
        """Будь-яка зміна абзаців оновлює ``updated_at`` документа."""
        now = self._clock.now()
        self._documents.update(
            document_id, lambda d: replace(d, updated_at=now)
        )

    def _snapshot_version(self, document_id: int, author_id: UUID) -> None:
        now = self._clock.now()
        latest = self._versions.latest(document_id)
        if (
            latest is not None
            and latest.author_id == author_id
            and now - latest.created_at < VERSION_INTERVAL
        ):
            return
        paragraphs = tuple(
            VersionParagraph(
                position=paragraph.position,
                content=paragraph.content,
                format_type=paragraph.format_type,
                inline_formats=paragraph.inline_formats,
            )
            for paragraph in self._paragraphs.list_for_document(document_id)
        )
        self._versions.add(
            DocumentVersion(
                id=0,
                document_id=document_id,
                author_id=author_id,
                created_at=now,
                paragraphs=paragraphs,
            )
        )

    def _notify_changed(
        self, document_id: int, kind: str, author_id: UUID
    ) -> None:
        if self._events is None:
            return
        try:
            self._events.changed(document_id, kind, author_id)
        except Exception:
            logger.exception(
                "document_event_failed document_id=%s kind=%s author_id=%s",
                document_id,
                kind,
                author_id,
            )

    def _ensure_paragraph_unlocked(
        self, user_id: UUID, document_id: int, paragraph_id: int
    ) -> None:
        if self._locks is None:
            return
        holder = self._locks.holder(document_id, paragraph_id)
        if holder is not None and holder != user_id:
            raise ParagraphLockedError()

    @contextmanager
    def _paragraph_change(self, document_id: int) -> Iterator[None]:
        if self._locks is not None and not self._locks.begin_change(
            document_id
        ):
            raise DocumentLockedError()
        try:
            yield
        finally:
            if self._locks is not None:
                self._locks.end_change(document_id)


def _is_expired(document: Document, now: datetime) -> bool:
    """Чи пролежав документ у кошику 30 днів або більше (FR-023).

    Межа та сама, що в ``purge_trashed_before``: документ, видалений
    рівно 30 днів тому, вже прострочений.
    """
    return (
        document.deleted_at is not None
        and document.deleted_at <= now - TRASH_RETENTION
    )


# File was created by Claude. Reviewed by Kozynska Anastasia
