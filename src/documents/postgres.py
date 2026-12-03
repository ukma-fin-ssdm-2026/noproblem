"""PostgreSQL-сховища документів і абзаців (ADR-002, інтерфейс I-14).

Реалізують ті самі порти, що й сховища в пам'яті (``adapters.py``), і
мають поводитися так само — це перевіряють спільні тести
``tests/documents/test_repositories.py``. Схема таблиць —
``src/db/migrations/002_documents.sql``.

Пул з'єднань має повертати рядки словниками (так налаштовує
``src.db.create_pool``). Значення в SQL передаються лише параметрами
``%s``, ніколи не вклеюються в текст запиту.
"""

from __future__ import annotations

from collections.abc import Callable, Collection
from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg
from psycopg_pool import ConnectionPool
from psycopg.types.json import Jsonb

from src.documents.errors import (
    DocumentNotFoundError,
    DocumentVersionNotFoundError,
    InsertPositionError,
    MovePositionError,
)
from src.documents.inline_formats import (
    InlineFormatRange,
    normalize_inline_formats,
    serialize_inline_formats,
)
from src.documents.models import (
    AccessMode,
    CreateOutcome,
    Document,
    DocumentVersion,
    Page,
    Paragraph,
    ParagraphFormat,
    VersionParagraph,
)


class PostgresDocumentRepository:
    """Реалізує ``DocumentRepository`` поверх таблиць documents і
    idempotency_keys."""

    def __init__(self, pool: ConnectionPool) -> None:
        self._pool = pool

    def create(
        self,
        owner_id: UUID,
        idempotency_key: str,
        title: str,
        now: datetime,
    ) -> CreateOutcome:
        with self._pool.connection() as conn:
            existing = _find_by_key(conn, owner_id, idempotency_key)
            if existing is not None:
                return existing
            with conn.transaction():
                row = conn.execute(
                    "INSERT INTO documents (title, created_at, updated_at) "
                    "VALUES (%s, %s, %s) RETURNING id, title, access_mode, "
                    "created_at, updated_at, deleted_at",
                    (title, now, now),
                ).fetchone()
                claimed = conn.execute(
                    "INSERT INTO idempotency_keys "
                    "(user_id, key, requested_title, document_id) "
                    "VALUES (%s, %s, %s, %s) "
                    "ON CONFLICT (user_id, key) DO NOTHING RETURNING key",
                    (owner_id, idempotency_key, title, row["id"]),
                ).fetchone()
                if claimed is not None:
                    return CreateOutcome(
                        document=_to_document(row),
                        created=True,
                        requested_title=title,
                    )
                # Паралельний запит з тим самим ключем встиг першим:
                # скасовуємо свій документ і віддаємо його результат.
                raise psycopg.Rollback()
            winner = _find_by_key(conn, owner_id, idempotency_key)
            assert winner is not None  # nosec B101 — ключ щойно зайнято
            return winner

    def get(self, document_id: int) -> Document | None:
        with self._pool.connection() as conn:
            row = conn.execute(
                "SELECT id, title, access_mode, created_at, updated_at, "
                "deleted_at FROM documents WHERE id = %s",
                (document_id,),
            ).fetchone()
        return None if row is None else _to_document(row)

    def list_active(
        self, document_ids: Collection[int], limit: int, offset: int
    ) -> Page[Document]:
        ids = list(document_ids)
        if not ids:
            return Page(items=[], total=0)
        with self._pool.connection() as conn:
            total = conn.execute(
                "SELECT count(*) AS total FROM documents "
                "WHERE id = ANY(%s) AND deleted_at IS NULL",
                (ids,),
            ).fetchone()["total"]
            rows = conn.execute(
                "SELECT id, title, access_mode, created_at, updated_at, "
                "deleted_at FROM documents "
                "WHERE id = ANY(%s) AND deleted_at IS NULL "
                "ORDER BY id LIMIT %s OFFSET %s",
                (ids, limit, offset),
            ).fetchall()
        return Page(items=[_to_document(row) for row in rows], total=total)

    def list_trashed(
        self,
        document_ids: Collection[int],
        limit: int,
        offset: int,
        *,
        deleted_after: datetime | None = None,
    ) -> Page[Document]:
        ids = list(document_ids)
        if not ids:
            return Page(items=[], total=0)
        # NULL у параметрі вимикає фільтр за часом видалення. Запити
        # записані повністю (без склеювання рядків через +), щоб було
        # видно, що всі значення йдуть лише через параметри %s.
        filters = (ids, deleted_after, deleted_after)
        with self._pool.connection() as conn:
            total = conn.execute(
                "SELECT count(*) AS total FROM documents "
                "WHERE id = ANY(%s) AND deleted_at IS NOT NULL "
                "AND (%s::timestamptz IS NULL OR deleted_at > %s)",
                filters,
            ).fetchone()["total"]
            # За однакового часу видалення — порядок id, як у пам'яті.
            rows = conn.execute(
                "SELECT id, title, access_mode, created_at, updated_at, "
                "deleted_at FROM documents "
                "WHERE id = ANY(%s) AND deleted_at IS NOT NULL "
                "AND (%s::timestamptz IS NULL OR deleted_at > %s) "
                "ORDER BY deleted_at DESC, id LIMIT %s OFFSET %s",
                (*filters, limit, offset),
            ).fetchall()
        return Page(items=[_to_document(row) for row in rows], total=total)

    def update(
        self, document_id: int, change: Callable[[Document], Document]
    ) -> Document | None:
        with self._pool.connection() as conn, conn.transaction():
            row = conn.execute(
                "SELECT id, title, access_mode, created_at, updated_at, "
                "deleted_at FROM documents WHERE id = %s FOR UPDATE",
                (document_id,),
            ).fetchone()
            if row is None:
                return None
            current = _to_document(row)
            updated = change(current)  # виняток тут → транзакція відкочена
            if updated.id != current.id:
                raise ValueError("update не може змінювати id документа.")
            conn.execute(
                "UPDATE documents SET title = %s, access_mode = %s, "
                "created_at = %s, updated_at = %s, deleted_at = %s "
                "WHERE id = %s",
                (
                    updated.title,
                    updated.access_mode.value,
                    updated.created_at,
                    updated.updated_at,
                    updated.deleted_at,
                    document_id,
                ),
            )
            return updated

    def purge_trashed_before(self, cutoff: datetime) -> list[int]:
        # Абзаци й ключі ідемпотентності видаляє ON DELETE CASCADE.
        with self._pool.connection() as conn:
            rows = conn.execute(
                "DELETE FROM documents "
                "WHERE deleted_at IS NOT NULL AND deleted_at <= %s "
                "RETURNING id",
                (cutoff,),
            ).fetchall()
        return sorted(row["id"] for row in rows)


class PostgresParagraphRepository:
    """Реалізує ``ParagraphRepository`` поверх таблиці paragraphs.

    Кожна зміна блокує рядок документа (``FOR UPDATE``), тож зміни
    абзаців одного документа виконуються по черзі й не рахують позиції
    з застарілих даних. Унікальність позицій перевіряється в кінці
    транзакції (DEFERRABLE), тому проміжні зсуви дозволені.
    """

    def __init__(self, pool: ConnectionPool) -> None:
        self._pool = pool

    def list_for_document(self, document_id: int) -> list[Paragraph]:
        with self._pool.connection() as conn:
            rows = conn.execute(
                "SELECT id, document_id, position, content, format_type, "
                "inline_formats "
                "FROM paragraphs "
                "WHERE document_id = %s ORDER BY position",
                (document_id,),
            ).fetchall()
        return [_to_paragraph(row) for row in rows]

    def get(self, document_id: int, paragraph_id: int) -> Paragraph | None:
        with self._pool.connection() as conn:
            row = conn.execute(
                "SELECT id, document_id, position, content, format_type, "
                "inline_formats "
                "FROM paragraphs "
                "WHERE id = %s AND document_id = %s",
                (paragraph_id, document_id),
            ).fetchone()
        return None if row is None else _to_paragraph(row)

    def insert(
        self,
        document_id: int,
        position: int | None,
        content: str,
        format_type: ParagraphFormat = ParagraphFormat.NORMAL,
        inline_formats: tuple[InlineFormatRange, ...] = (),
    ) -> Paragraph:
        with self._pool.connection() as conn, conn.transaction():
            count = _lock_and_count(conn, document_id)
            target = count if position is None else position
            if target > count:
                raise InsertPositionError()
            conn.execute(
                "UPDATE paragraphs SET position = position + 1 "
                "WHERE document_id = %s AND position >= %s",
                (document_id, target),
            )
            row = conn.execute(
                "INSERT INTO paragraphs "
                "(document_id, position, content, format_type, "
                "inline_formats) "
                "VALUES (%s, %s, %s, %s, %s) "
                "RETURNING id, document_id, position, content, "
                "format_type, inline_formats",
                (
                    document_id,
                    target,
                    content,
                    format_type.value,
                    Jsonb(serialize_inline_formats(inline_formats)),
                ),
            ).fetchone()
            return _to_paragraph(row)

    def update(
        self,
        document_id: int,
        paragraph_id: int,
        content: str | None,
        position: int | None,
        format_type: ParagraphFormat | None = None,
        inline_formats: tuple[InlineFormatRange, ...] | None = None,
    ) -> Paragraph | None:
        with self._pool.connection() as conn, conn.transaction():
            count = _lock_and_count(conn, document_id)
            row = conn.execute(
                "SELECT position FROM paragraphs "
                "WHERE id = %s AND document_id = %s",
                (paragraph_id, document_id),
            ).fetchone()
            if row is None:
                return None
            old = row["position"]
            target = old if position is None else position
            if target >= count:
                raise MovePositionError()
            if target > old:  # униз: ті, що між, піднімаються на 1
                conn.execute(
                    "UPDATE paragraphs SET position = position - 1 "
                    "WHERE document_id = %s "
                    "AND position > %s AND position <= %s",
                    (document_id, old, target),
                )
            elif target < old:  # угору: ті, що між, опускаються на 1
                conn.execute(
                    "UPDATE paragraphs SET position = position + 1 "
                    "WHERE document_id = %s "
                    "AND position >= %s AND position < %s",
                    (document_id, target, old),
                )
            updated = conn.execute(
                "UPDATE paragraphs "
                "SET position = %s, "
                "content = COALESCE(%s, content), "
                "format_type = COALESCE(%s, format_type), "
                "inline_formats = COALESCE(%s::jsonb, inline_formats) "
                "WHERE id = %s "
                "RETURNING id, document_id, position, content, "
                "format_type, inline_formats",
                (
                    target,
                    content,
                    None if format_type is None else format_type.value,
                    (
                        None
                        if inline_formats is None
                        else Jsonb(serialize_inline_formats(inline_formats))
                    ),
                    paragraph_id,
                ),
            ).fetchone()
            return _to_paragraph(updated)

    def delete(self, document_id: int, paragraph_id: int) -> bool:
        with self._pool.connection() as conn, conn.transaction():
            _lock_and_count(conn, document_id)
            row = conn.execute(
                "DELETE FROM paragraphs WHERE id = %s AND document_id = %s "
                "RETURNING position",
                (paragraph_id, document_id),
            ).fetchone()
            if row is None:
                return False
            conn.execute(
                "UPDATE paragraphs SET position = position - 1 "
                "WHERE document_id = %s AND position > %s",
                (document_id, row["position"]),
            )
            return True


class PostgresVersionRepository:
    """Реалізує ``VersionRepository`` поверх document_versions."""

    def __init__(self, pool: ConnectionPool) -> None:
        self._pool = pool

    def get(self, document_id: int, version_id: int) -> DocumentVersion | None:
        with self._pool.connection() as conn:
            row = conn.execute(
                "SELECT id, document_id, author_id, created_at, paragraphs "
                "FROM document_versions "
                "WHERE document_id = %s AND id = %s",
                (document_id, version_id),
            ).fetchone()
        return None if row is None else _to_document_version(row)

    def restore(
        self,
        document_id: int,
        version_id: int,
        author_id: UUID,
        now: datetime,
    ) -> DocumentVersion:
        with self._pool.connection() as conn, conn.transaction():
            document = conn.execute(
                "SELECT deleted_at FROM documents WHERE id = %s FOR UPDATE",
                (document_id,),
            ).fetchone()
            if document is None or document["deleted_at"] is not None:
                raise DocumentNotFoundError(document_id)

            row = conn.execute(
                "SELECT id, document_id, author_id, created_at, paragraphs "
                "FROM document_versions "
                "WHERE document_id = %s AND id = %s",
                (document_id, version_id),
            ).fetchone()
            if row is None:
                raise DocumentVersionNotFoundError(document_id, version_id)
            target = _to_document_version(row)

            current_rows = conn.execute(
                "SELECT position, content, format_type, inline_formats "
                "FROM paragraphs "
                "WHERE document_id = %s ORDER BY position",
                (document_id,),
            ).fetchall()
            current = tuple(
                VersionParagraph(
                    position=paragraph["position"],
                    content=paragraph["content"],
                    format_type=ParagraphFormat(paragraph["format_type"]),
                    inline_formats=normalize_inline_formats(
                        paragraph["content"], paragraph["inline_formats"]
                    ),
                )
                for paragraph in current_rows
            )

            def save_version(
                paragraphs: tuple[VersionParagraph, ...],
            ) -> DocumentVersion:
                payload = [
                    {
                        "position": paragraph.position,
                        "content": paragraph.content,
                        "format_type": paragraph.format_type.value,
                        "inline_formats": serialize_inline_formats(
                            paragraph.inline_formats
                        ),
                    }
                    for paragraph in paragraphs
                ]
                saved = conn.execute(
                    "INSERT INTO document_versions "
                    "(document_id, author_id, created_at, paragraphs) "
                    "VALUES (%s, %s, %s, %s) "
                    "RETURNING id, document_id, author_id, created_at, "
                    "paragraphs",
                    (document_id, author_id, now, Jsonb(payload)),
                ).fetchone()
                return _to_document_version(saved)

            save_version(current)
            conn.execute(
                "DELETE FROM paragraphs WHERE document_id = %s",
                (document_id,),
            )
            for paragraph in target.paragraphs:
                conn.execute(
                    "INSERT INTO paragraphs "
                    "(document_id, position, content, format_type, "
                    "inline_formats) VALUES (%s, %s, %s, %s, %s)",
                    (
                        document_id,
                        paragraph.position,
                        paragraph.content,
                        paragraph.format_type.value,
                        Jsonb(
                            serialize_inline_formats(paragraph.inline_formats)
                        ),
                    ),
                )
            conn.execute(
                "UPDATE documents SET updated_at = %s WHERE id = %s",
                (now, document_id),
            )
            return save_version(target.paragraphs)

    def add(self, version: DocumentVersion) -> DocumentVersion:
        paragraphs = [
            {
                "position": paragraph.position,
                "content": paragraph.content,
                "format_type": paragraph.format_type.value,
                "inline_formats": serialize_inline_formats(
                    paragraph.inline_formats
                ),
            }
            for paragraph in version.paragraphs
        ]
        with self._pool.connection() as conn, conn.transaction():
            document = conn.execute(
                "SELECT id FROM documents WHERE id = %s FOR UPDATE",
                (version.document_id,),
            ).fetchone()
            if document is None:
                raise DocumentNotFoundError(version.document_id)
            row = conn.execute(
                "INSERT INTO document_versions "
                "(document_id, author_id, created_at, paragraphs) "
                "VALUES (%s, %s, %s, %s) "
                "RETURNING id, document_id, author_id, created_at, "
                "paragraphs",
                (
                    version.document_id,
                    version.author_id,
                    version.created_at,
                    Jsonb(paragraphs),
                ),
            ).fetchone()
        return _to_document_version(row)

    def latest(self, document_id: int) -> DocumentVersion | None:
        with self._pool.connection() as conn:
            row = conn.execute(
                "SELECT id, document_id, author_id, created_at, "
                "paragraphs FROM document_versions "
                "WHERE document_id = %s ORDER BY created_at DESC, id DESC "
                "LIMIT 1",
                (document_id,),
            ).fetchone()
        return None if row is None else _to_document_version(row)

    def list(
        self, document_id: int, limit: int, offset: int
    ) -> Page[DocumentVersion]:
        with self._pool.connection() as conn:
            total = conn.execute(
                "SELECT count(*) AS total FROM document_versions "
                "WHERE document_id = %s",
                (document_id,),
            ).fetchone()["total"]
            rows = conn.execute(
                "SELECT id, document_id, author_id, created_at, paragraphs "
                "FROM document_versions WHERE document_id = %s "
                "ORDER BY created_at DESC, id DESC LIMIT %s OFFSET %s",
                (document_id, limit, offset),
            ).fetchall()
        return Page(
            items=[_to_document_version(row) for row in rows], total=total
        )


def _find_by_key(
    conn: psycopg.Connection[Any], owner_id: UUID, idempotency_key: str
) -> CreateOutcome | None:
    row = conn.execute(
        "SELECT k.requested_title, d.id, d.title, d.access_mode, "
        "d.created_at, d.updated_at, d.deleted_at "
        "FROM idempotency_keys AS k "
        "JOIN documents AS d ON d.id = k.document_id "
        "WHERE k.user_id = %s AND k.key = %s",
        (owner_id, idempotency_key),
    ).fetchone()
    if row is None:
        return None
    return CreateOutcome(
        document=_to_document(row),
        created=False,
        requested_title=row["requested_title"],
    )


def _lock_and_count(conn: psycopg.Connection[Any], document_id: int) -> int:
    """Блокує документ до кінця транзакції й рахує його абзаци."""
    conn.execute(
        "SELECT id FROM documents WHERE id = %s FOR UPDATE", (document_id,)
    )
    return conn.execute(
        "SELECT count(*) AS total FROM paragraphs WHERE document_id = %s",
        (document_id,),
    ).fetchone()["total"]


def _to_document(row: dict[str, Any]) -> Document:
    return Document(
        id=row["id"],
        title=row["title"],
        access_mode=AccessMode(row["access_mode"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        deleted_at=row["deleted_at"],
    )


def _to_paragraph(row: dict[str, Any]) -> Paragraph:
    return Paragraph(
        id=row["id"],
        document_id=row["document_id"],
        position=row["position"],
        content=row["content"],
        format_type=ParagraphFormat(row["format_type"]),
        inline_formats=normalize_inline_formats(
            row["content"], row.get("inline_formats", [])
        ),
    )


def _to_document_version(row: dict[str, Any]) -> DocumentVersion:
    return DocumentVersion(
        id=row["id"],
        document_id=row["document_id"],
        author_id=row["author_id"],
        created_at=row["created_at"],
        paragraphs=tuple(
            VersionParagraph(
                position=paragraph["position"],
                content=paragraph["content"],
                format_type=ParagraphFormat(
                    paragraph.get("format_type", "normal")
                ),
                inline_formats=normalize_inline_formats(
                    paragraph["content"],
                    paragraph.get("inline_formats", []),
                ),
            )
            for paragraph in row["paragraphs"]
        ),
    )


# File was created by Claude. Reviewed by Kozynska Anastasia
