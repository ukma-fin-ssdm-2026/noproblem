"""Потокобезпечні блокування абзаців у пам'яті процесу."""

from __future__ import annotations

from threading import Lock
from uuid import UUID


class LockManager:
    """Зберігає власника кожного заблокованого абзацу."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._holders: dict[tuple[int, int], UUID] = {}
        self._restoring: set[int] = set()
        self._active_changes: dict[int, int] = {}

    def acquire(
        self, document_id: int, paragraph_id: int, user_id: UUID
    ) -> bool:
        """Заблокувати вільний абзац або повторно взяти власне блокування."""
        key = (document_id, paragraph_id)
        with self._lock:
            if document_id in self._restoring:
                return False
            holder = self._holders.get(key)
            if holder is not None and holder != user_id:
                return False
            self._holders[key] = user_id
            return True

    def begin_change(self, document_id: int) -> bool:
        """Реєструє зміну абзаців, не допускаючи гонку з restore."""
        with self._lock:
            if document_id in self._restoring:
                return False
            self._active_changes[document_id] = (
                self._active_changes.get(document_id, 0) + 1
            )
            return True

    def end_change(self, document_id: int) -> None:
        with self._lock:
            active = self._active_changes.get(document_id, 0)
            if active <= 1:
                self._active_changes.pop(document_id, None)
            else:
                self._active_changes[document_id] = active - 1

    def begin_restore(self, document_id: int) -> bool:
        """Зарезервувати документ, якщо він не має активних блокувань."""
        with self._lock:
            if (
                document_id in self._restoring
                or self._active_changes.get(document_id, 0) > 0
                or any(
                    locked_document_id == document_id
                    for locked_document_id, _paragraph_id in self._holders
                )
            ):
                return False
            self._restoring.add(document_id)
            return True

    def end_restore(self, document_id: int) -> None:
        with self._lock:
            self._restoring.discard(document_id)

    def release(
        self, document_id: int, paragraph_id: int, user_id: UUID
    ) -> bool:
        """Зняти блокування лише тоді, коли воно належить користувачу."""
        key = (document_id, paragraph_id)
        with self._lock:
            if self._holders.get(key) != user_id:
                return False
            del self._holders[key]
            return True

    def release_all(self, document_id: int, user_id: UUID) -> list[int]:
        """Зняти всі блокування користувача в одному документі."""
        with self._lock:
            released = [
                paragraph_id
                for (
                    locked_document_id,
                    paragraph_id,
                ), holder in self._holders.items()
                if locked_document_id == document_id and holder == user_id
            ]
            for paragraph_id in released:
                del self._holders[(document_id, paragraph_id)]
            return released

    def holder(self, document_id: int, paragraph_id: int) -> UUID | None:
        """Повернути власника блокування або ``None``, якщо абзац вільний."""
        with self._lock:
            return self._holders.get((document_id, paragraph_id))

    def locks(self, document_id: int) -> dict[int, UUID]:
        """Повернути копію всіх блокувань документа."""
        with self._lock:
            return {
                paragraph_id: holder
                for (
                    locked_document_id,
                    paragraph_id,
                ), holder in self._holders.items()
                if locked_document_id == document_id
            }
