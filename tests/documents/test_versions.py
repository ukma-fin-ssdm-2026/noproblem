"""Знімки документа: політика версій і контракти сховищ."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
from uuid import UUID

import psycopg
import pytest

from src.documents import adapters as document_adapters
from src.collab.locks import LockManager
from src.documents.adapters import (
    InMemoryDocumentRepository,
    InMemoryParagraphRepository,
    InMemoryDocumentStore,
    InMemoryVersionRepository,
)
from src.documents.bootstrap import build_documents
from src.documents.inline_formats import InlineFormatMark, InlineFormatRange
from src.documents.models import (
    DocumentVersion,
    ParagraphFormat,
    VersionParagraph,
)
from src.documents.postgres import (
    PostgresDocumentRepository,
    PostgresParagraphRepository,
    PostgresVersionRepository,
)
from src.documents.errors import (
    DocumentLockedError,
    DocumentNotFoundError,
    DocumentVersionNotFoundError,
)
from src.iam.errors import AccessDeniedError
from tests.conftest import IamTestEnv

NOW = datetime(2026, 11, 1, 12, 0, tzinfo=timezone.utc)
AUTHOR = UUID("00000000-0000-0000-0000-000000000001")
OTHER_AUTHOR = UUID("00000000-0000-0000-0000-000000000002")
THIRD_AUTHOR = UUID("00000000-0000-0000-0000-000000000003")
SNAPSHOT = (
    VersionParagraph(
        position=0,
        content="Перший",
        format_type=ParagraphFormat.BULLET,
        inline_formats=(InlineFormatRange(0, 3, InlineFormatMark.BOLD),),
    ),
)


class RecordingDocumentEvents:
    def __init__(self) -> None:
        self.calls: list[tuple[int, str, UUID]] = []

    def changed(self, document_id: int, kind: str, author_id: UUID) -> None:
        self.calls.append((document_id, kind, author_id))


@pytest.fixture(params=["memory", "postgres"])
def version_repository(request: pytest.FixtureRequest):
    if request.param == "memory":
        store = InMemoryDocumentStore()
        documents = InMemoryDocumentRepository(store)
        paragraphs = InMemoryParagraphRepository(store)
        versions = InMemoryVersionRepository(store)
    else:
        pool = request.getfixturevalue("pg_pool")
        documents = PostgresDocumentRepository(pool)
        paragraphs = PostgresParagraphRepository(pool)
        versions = PostgresVersionRepository(pool)
    document_id = documents.create(
        AUTHOR, "versions", "Версії", NOW
    ).document.id
    return document_id, documents, paragraphs, versions


def test_version_repository_adds_and_lists_newest_first(version_repository):
    document_id, _documents, _paragraphs, versions = version_repository
    first = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=SNAPSHOT,
        )
    )
    assert first.paragraphs == SNAPSHOT
    assert versions.get(document_id, first.id) == first
    assert versions.get(document_id, first.id + 1) is None
    assert versions.latest(document_id) == first

    second = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW + timedelta(minutes=4),
            paragraphs=(VersionParagraph(position=0, content="Зміна"),),
        )
    )
    third = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=OTHER_AUTHOR,
            created_at=NOW + timedelta(minutes=5),
            paragraphs=SNAPSHOT,
        )
    )

    assert versions.latest(document_id) == third
    page = versions.list(document_id, limit=1, offset=1)
    assert page.items == [second]
    assert page.total == 3


def test_purging_document_removes_its_versions(version_repository) -> None:
    document_id, documents, _paragraphs, versions = version_repository
    versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=SNAPSHOT,
        )
    )
    documents.update(
        document_id, lambda document: replace(document, deleted_at=NOW)
    )

    assert documents.purge_trashed_before(NOW) == [document_id]
    assert versions.latest(document_id) is None
    assert versions.list(document_id, limit=10, offset=0).total == 0


def test_purging_document_keeps_other_documents_versions(
    version_repository,
) -> None:
    document_id, documents, _paragraphs, versions = version_repository
    other_id = documents.create(
        OTHER_AUTHOR, "other-versions", "Інший", NOW
    ).document.id
    versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=SNAPSHOT,
        )
    )
    other_version = versions.add(
        DocumentVersion(
            id=0,
            document_id=other_id,
            author_id=OTHER_AUTHOR,
            created_at=NOW,
            paragraphs=(VersionParagraph(position=0, content="Інший"),),
        )
    )
    documents.update(
        document_id, lambda document: replace(document, deleted_at=NOW)
    )

    assert documents.purge_trashed_before(NOW) == [document_id]
    assert versions.latest(document_id) is None
    assert versions.latest(other_id) == other_version
    assert versions.list(other_id, limit=10, offset=0).total == 1


def test_version_ties_sort_by_id_descending(version_repository) -> None:
    document_id, _documents, _paragraphs, versions = version_repository
    first = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=(VersionParagraph(position=0, content="Перший"),),
        )
    )
    second = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=(VersionParagraph(position=0, content="Другий"),),
        )
    )

    assert versions.latest(document_id) == second
    assert versions.list(document_id, limit=10, offset=0).items == [
        second,
        first,
    ]


def test_list_versions_returns_empty_page_past_total(
    version_repository,
) -> None:
    document_id, _documents, _paragraphs, versions = version_repository
    versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=SNAPSHOT,
        )
    )

    page = versions.list(document_id, limit=10, offset=100)
    assert page.items == []
    assert page.total == 1


def test_version_repository_restores_paragraphs_atomically(
    version_repository,
) -> None:
    document_id, documents, paragraphs, versions = version_repository
    paragraphs.insert(document_id, None, "Поточний", ParagraphFormat.BULLET)
    target = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=(
                VersionParagraph(
                    position=0,
                    content="Перший",
                    format_type=ParagraphFormat.H1,
                ),
                VersionParagraph(
                    position=1,
                    content="Другий",
                    format_type=ParagraphFormat.QUOTE,
                ),
            ),
        )
    )
    before_restore = paragraphs.list_for_document(document_id)

    restored = versions.restore(
        document_id, target.id, OTHER_AUTHOR, NOW + timedelta(minutes=1)
    )

    current = paragraphs.list_for_document(document_id)
    assert [
        (item.position, item.content, item.format_type) for item in current
    ] == [
        (0, "Перший", ParagraphFormat.H1),
        (1, "Другий", ParagraphFormat.QUOTE),
    ]
    assert {item.id for item in current}.isdisjoint(
        {item.id for item in before_restore}
    )
    assert restored.paragraphs == target.paragraphs
    history = versions.list(document_id, limit=10, offset=0)
    assert history.total == 3
    assert history.items[0].id == restored.id
    assert [item.content for item in history.items[1].paragraphs] == [
        "Поточний"
    ]
    assert documents.get(document_id).updated_at == NOW + timedelta(minutes=1)


def test_version_repository_rejects_missing_or_foreign_version_without_changes(
    version_repository,
) -> None:
    document_id, documents, paragraphs, versions = version_repository
    other_document_id = documents.create(
        OTHER_AUTHOR, "other-restore", "Інший", NOW
    ).document.id
    paragraphs.insert(document_id, None, "Поточний", ParagraphFormat.BULLET)
    foreign_version = versions.add(
        DocumentVersion(
            id=0,
            document_id=other_document_id,
            author_id=OTHER_AUTHOR,
            created_at=NOW,
            paragraphs=SNAPSHOT,
        )
    )
    before_paragraphs = paragraphs.list_for_document(document_id)
    before_history = versions.list(document_id, limit=10, offset=0)
    before_updated_at = documents.get(document_id).updated_at

    for version_id in (foreign_version.id, foreign_version.id + 100):
        with pytest.raises(DocumentVersionNotFoundError):
            versions.restore(
                document_id, version_id, AUTHOR, NOW + timedelta(minutes=1)
            )

        assert paragraphs.list_for_document(document_id) == before_paragraphs
        assert versions.list(document_id, limit=10, offset=0) == before_history
        assert documents.get(document_id).updated_at == before_updated_at


def test_in_memory_restore_keeps_state_if_staging_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = InMemoryDocumentStore()
    documents = InMemoryDocumentRepository(store)
    paragraphs = InMemoryParagraphRepository(store)
    versions = InMemoryVersionRepository(store)
    document_id = documents.create(
        AUTHOR, "restore-failure", "Текст", NOW
    ).document.id
    paragraphs.insert(document_id, None, "Поточний", ParagraphFormat.BULLET)
    target = versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=NOW,
            paragraphs=(
                VersionParagraph(
                    position=0,
                    content="Перший",
                    format_type=ParagraphFormat.H1,
                ),
                VersionParagraph(
                    position=1,
                    content="Другий",
                    format_type=ParagraphFormat.QUOTE,
                ),
            ),
        )
    )
    before_paragraphs = paragraphs.list_for_document(document_id)
    before_history = versions.list(document_id, limit=10, offset=0)
    before_updated_at = documents.get(document_id).updated_at

    def fail_replace(*_args, **_kwargs):
        raise RuntimeError("injected staging failure")

    monkeypatch.setattr(document_adapters, "replace", fail_replace)
    with pytest.raises(RuntimeError, match="injected staging failure"):
        versions.restore(
            document_id, target.id, OTHER_AUTHOR, NOW + timedelta(minutes=1)
        )

    assert paragraphs.list_for_document(document_id) == before_paragraphs
    assert versions.list(document_id, limit=10, offset=0) == before_history
    assert documents.get(document_id).updated_at == before_updated_at


def test_document_service_snapshots_paragraph_edits(
    env: IamTestEnv,
) -> None:
    module = build_documents(env.access, clock=env.clock)
    document_id = module.service.create(AUTHOR, "service", "Текст").document.id
    paragraph = module.service.add_paragraph(
        AUTHOR,
        document_id,
        "A",
        None,
        ParagraphFormat.H1,
        (InlineFormatRange(0, 1, InlineFormatMark.BOLD),),
    )

    first = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert first.total == 1
    assert [item.content for item in first.items[0].paragraphs] == ["A"]
    assert first.items[0].paragraphs[0].format_type is ParagraphFormat.H1
    assert first.items[0].paragraphs[0].inline_formats == (
        InlineFormatRange(0, 1, InlineFormatMark.BOLD),
    )

    env.clock.advance(minutes=4, seconds=59)
    module.service.update_paragraph(
        AUTHOR,
        document_id,
        paragraph.id,
        content="B",
        position=None,
        inline_formats=(InlineFormatRange(0, 1, InlineFormatMark.BOLD),),
    )
    recent = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert recent.total == 1

    env.clock.advance(seconds=1)
    module.service.update_paragraph(
        AUTHOR,
        document_id,
        paragraph.id,
        content="C",
        position=None,
        format_type=ParagraphFormat.QUOTE,
        inline_formats=(InlineFormatRange(0, 1, InlineFormatMark.ITALIC),),
    )
    env.access.grant_owner(document_id, OTHER_AUTHOR)
    env.clock.advance(seconds=1)
    module.service.update_paragraph(
        OTHER_AUTHOR,
        document_id,
        paragraph.id,
        content="D",
        position=None,
        inline_formats=(InlineFormatRange(0, 1, InlineFormatMark.ITALIC),),
    )
    versions = module.service.list_versions(
        AUTHOR, document_id, limit=2, offset=0
    )
    assert versions.total == 3
    assert [item.content for item in versions.items[0].paragraphs] == ["D"]
    assert versions.items[0].paragraphs[0].format_type is ParagraphFormat.QUOTE
    assert versions.items[0].paragraphs[0].inline_formats == (
        InlineFormatRange(0, 1, InlineFormatMark.ITALIC),
    )
    assert [item.content for item in versions.items[1].paragraphs] == ["C"]
    assert versions.items[1].paragraphs[0].format_type is ParagraphFormat.QUOTE
    assert versions.items[1].paragraphs[0].inline_formats == (
        InlineFormatRange(0, 1, InlineFormatMark.ITALIC),
    )
    older = module.service.list_versions(
        AUTHOR, document_id, limit=2, offset=2
    )
    assert older.total == 3
    assert [item.content for item in older.items[0].paragraphs] == ["A"]
    assert older.items[0].paragraphs[0].format_type is ParagraphFormat.H1
    assert older.items[0].paragraphs[0].inline_formats == (
        InlineFormatRange(0, 1, InlineFormatMark.BOLD),
    )

    with pytest.raises(AccessDeniedError):
        module.service.list_versions(
            THIRD_AUTHOR, document_id, limit=10, offset=0
        )


@pytest.mark.parametrize("backend", ["memory", "postgres"])
def test_document_service_restores_version_and_preserves_history(
    env: IamTestEnv, request: pytest.FixtureRequest, backend: str
) -> None:
    locks = LockManager()
    events = RecordingDocumentEvents()
    if backend == "postgres":
        module = build_documents(
            env.access,
            clock=env.clock,
            pool=request.getfixturevalue("pg_pool"),
            locks=locks,
            events=events,
        )
    else:
        module = build_documents(
            env.access, clock=env.clock, locks=locks, events=events
        )
    document_id = module.service.create(AUTHOR, "restore", "Текст").document.id
    paragraph = module.service.add_paragraph(
        AUTHOR,
        document_id,
        "Початковий",
        None,
        ParagraphFormat.H1,
        (InlineFormatRange(0, 5, InlineFormatMark.BOLD),),
    )
    initial = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    ).items[0]

    env.clock.advance(minutes=1)
    module.service.update_paragraph(
        AUTHOR,
        document_id,
        paragraph.id,
        content="Поточний",
        position=None,
        format_type=ParagraphFormat.BULLET,
        inline_formats=(InlineFormatRange(0, 4, InlineFormatMark.ITALIC),),
    )
    before_restore = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert before_restore.total == 1
    events.calls.clear()

    with pytest.raises(AccessDeniedError):
        module.service.restore_version(THIRD_AUTHOR, document_id, initial.id)

    with pytest.raises(DocumentVersionNotFoundError):
        module.service.restore_version(AUTHOR, document_id, initial.id + 100)
    assert (
        module.service.list_versions(AUTHOR, document_id, limit=10, offset=0)
        == before_restore
    )
    assert [
        (item.content, item.format_type)
        for item in module.service.list_paragraphs(AUTHOR, document_id)
    ] == [("Поточний", ParagraphFormat.BULLET)]

    assert locks.acquire(document_id, paragraph.id, OTHER_AUTHOR)
    with pytest.raises(DocumentLockedError):
        module.service.restore_version(AUTHOR, document_id, initial.id)
    assert (
        module.service.list_versions(AUTHOR, document_id, limit=10, offset=0)
        == before_restore
    )
    assert [
        (item.content, item.format_type)
        for item in module.service.list_paragraphs(AUTHOR, document_id)
    ] == [("Поточний", ParagraphFormat.BULLET)]
    assert events.calls == []
    assert locks.release(document_id, paragraph.id, OTHER_AUTHOR)

    restored = module.service.restore_version(AUTHOR, document_id, initial.id)
    paragraphs = module.service.list_paragraphs(AUTHOR, document_id)
    assert [(item.content, item.format_type) for item in paragraphs] == [
        ("Початковий", ParagraphFormat.H1)
    ]
    assert paragraphs[0].inline_formats == (
        InlineFormatRange(0, 5, InlineFormatMark.BOLD),
    )
    assert restored.paragraphs == initial.paragraphs

    history = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert history.total == 3
    assert history.items[0].id == restored.id
    assert [item.content for item in history.items[1].paragraphs] == [
        "Поточний"
    ]
    assert history.items[1].paragraphs[0].inline_formats == (
        InlineFormatRange(0, 4, InlineFormatMark.ITALIC),
    )
    assert history.items[1].author_id == AUTHOR
    assert history.items[1].created_at == env.clock.now()
    assert events.calls == [(document_id, "paragraphs", AUTHOR)]


def test_postgres_version_restore_rolls_back_on_paragraph_failure(
    env: IamTestEnv, pg_pool
) -> None:
    module = build_documents(env.access, clock=env.clock, pool=pg_pool)
    document_id = module.service.create(
        AUTHOR, "restore-rollback", "Текст"
    ).document.id
    module.service.add_paragraph(
        AUTHOR, document_id, "Поточний", None, ParagraphFormat.BULLET
    )
    target = module.versions.add(
        DocumentVersion(
            id=0,
            document_id=document_id,
            author_id=AUTHOR,
            created_at=env.clock.now() + timedelta(minutes=1),
            paragraphs=(
                VersionParagraph(
                    position=0,
                    content="Цільовий",
                    format_type=ParagraphFormat.H1,
                ),
            ),
        )
    )
    before_paragraphs = module.paragraphs.list_for_document(document_id)
    before_history = module.versions.list(document_id, limit=10, offset=0)
    before_updated_at = module.documents.get(document_id).updated_at

    with pg_pool.connection() as conn:
        conn.execute("""
            CREATE OR REPLACE FUNCTION test_fail_paragraph_insert()
            RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'injected restore failure';
            END;
            $$
            """)
        conn.execute("""
            CREATE TRIGGER test_fail_paragraph_insert
            BEFORE INSERT ON paragraphs
            FOR EACH ROW EXECUTE FUNCTION test_fail_paragraph_insert()
            """)

    try:
        with pytest.raises(psycopg.errors.RaiseException):
            module.versions.restore(
                document_id,
                target.id,
                OTHER_AUTHOR,
                env.clock.now() + timedelta(minutes=2),
            )
    finally:
        with pg_pool.connection() as conn:
            conn.execute(
                "DROP TRIGGER test_fail_paragraph_insert ON paragraphs"
            )
            conn.execute("DROP FUNCTION test_fail_paragraph_insert()")

    assert (
        module.paragraphs.list_for_document(document_id) == before_paragraphs
    )
    assert (
        module.versions.list(document_id, limit=10, offset=0) == before_history
    )
    assert module.documents.get(document_id).updated_at == before_updated_at


def test_document_service_snapshots_multi_paragraph_moves_and_deletes(
    env: IamTestEnv,
) -> None:
    module = build_documents(env.access, clock=env.clock)
    document_id = module.service.create(AUTHOR, "multi", "Текст").document.id
    first = module.service.add_paragraph(AUTHOR, document_id, "A", None)

    env.clock.advance(minutes=5)
    inserted = module.service.add_paragraph(AUTHOR, document_id, "B", 0)

    env.clock.advance(minutes=5)
    module.service.update_paragraph(
        AUTHOR,
        document_id,
        inserted.id,
        content="C",
        position=1,
    )

    env.clock.advance(minutes=5)
    module.service.delete_paragraph(AUTHOR, document_id, first.id)

    env.clock.advance(minutes=5)
    module.service.delete_paragraph(AUTHOR, document_id, inserted.id)

    versions = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert versions.total == 5
    assert [
        (paragraph.position, paragraph.content)
        for paragraph in versions.items[0].paragraphs
    ] == []
    assert [
        (paragraph.position, paragraph.content)
        for paragraph in versions.items[1].paragraphs
    ] == [(0, "C")]
    assert [
        (paragraph.position, paragraph.content)
        for paragraph in versions.items[2].paragraphs
    ] == [(0, "A"), (1, "C")]
    assert [
        (paragraph.position, paragraph.content)
        for paragraph in versions.items[3].paragraphs
    ] == [(0, "B"), (1, "A")]
    assert [
        (paragraph.position, paragraph.content)
        for paragraph in versions.items[4].paragraphs
    ] == [(0, "A")]


def test_list_versions_rejects_document_in_trash(env: IamTestEnv) -> None:
    module = build_documents(env.access, clock=env.clock)
    document_id = module.service.create(AUTHOR, "trash", "Текст").document.id
    module.service.add_paragraph(AUTHOR, document_id, "A", None)
    module.service.move_to_trash(AUTHOR, document_id)

    with pytest.raises(DocumentNotFoundError):
        module.service.list_versions(AUTHOR, document_id, limit=10, offset=0)


def test_postgres_deduplication_at_exact_interval(
    env: IamTestEnv,
    pg_pool,
) -> None:
    env.clock.advance(microseconds=123456)
    module = build_documents(env.access, clock=env.clock, pool=pg_pool)
    document_id = module.service.create(
        AUTHOR, "pg-dedup", "Текст"
    ).document.id
    paragraph = module.service.add_paragraph(AUTHOR, document_id, "A", None)

    env.clock.advance(minutes=4, seconds=59, microseconds=999999)
    module.service.update_paragraph(
        AUTHOR, document_id, paragraph.id, content="B", position=None
    )
    assert (
        module.service.list_versions(
            AUTHOR, document_id, limit=10, offset=0
        ).total
        == 1
    )

    env.clock.advance(microseconds=1)
    module.service.update_paragraph(
        AUTHOR, document_id, paragraph.id, content="C", position=None
    )
    versions = module.service.list_versions(
        AUTHOR, document_id, limit=10, offset=0
    )
    assert versions.total == 2
    assert [item.content for item in versions.items[0].paragraphs] == ["C"]
