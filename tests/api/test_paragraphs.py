"""Абзаци документа: вставлення, переміщення, редагування, видалення.

Головний інваріант (див. ``src/api/main.py``): після будь-якої зміни
позиції абзаців ідуть підряд від 0 без пропусків, а ``updated_at``
документа оновлюється. Граничні позиції — 0, середина, ``len - 1``,
``len`` і ``len + 1`` — перевірено параметризованими тестами.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from src.api.documents import ParagraphCreate, ParagraphUpdate
from tests.api.helpers import API, create_document, paragraphs_url, sign_up
from tests.fakes import FakeClock

Headers = dict[str, str]
INVALID_FORMAT_TYPES = (
    "",
    " ",
    "H1",
    "heading",
    " bullet ",
    None,
    17,
    "<img src=x onerror=alert(1)>",
    "<script>alert(1)</script>",
)


class Doc:
    """Документ Олени з трьома абзацами «A», «B», «C»."""

    def __init__(self, client: TestClient, who: Headers) -> None:
        self.client = client
        self.who = who
        self.id = create_document(client, who, "Абзаци")
        self.url = paragraphs_url(self.id)
        self.ids = {text: self.add(text).json()["id"] for text in "ABC"}

    def add(self, content: str, position: int | None = None):
        body: dict = {"content": content}
        if position is not None:
            body["position"] = position
        return self.client.post(self.url, json=body, headers=self.who)

    def item(self, text: str) -> str:
        return f"{self.url}/{self.ids[text]}"

    def listing(self) -> list[dict]:
        response = self.client.get(self.url, headers=self.who)
        assert response.status_code == 200
        return response.json()["paragraphs"]

    def contents(self) -> list[str]:
        paragraphs = self.listing()
        # Інваріант: позиції неперервні, від 0.
        assert [p["position"] for p in paragraphs] == list(
            range(len(paragraphs))
        )
        return [p["content"] for p in paragraphs]


@pytest.fixture
def olena(client: TestClient) -> Headers:
    return sign_up(client, "olena@example.com", "Олена")


@pytest.fixture
def doc(client: TestClient, olena: Headers) -> Doc:
    return Doc(client, olena)


# -- Вставлення -----------------------------------------------------------


@pytest.mark.parametrize(
    ("position", "expected"),
    [
        (0, ["X", "A", "B", "C"]),  # на початок
        (1, ["A", "X", "B", "C"]),  # у середину
        (3, ["A", "B", "C", "X"]),  # position == len: у кінець
        (None, ["A", "B", "C", "X"]),  # без позиції: у кінець
    ],
    ids=["start", "middle", "end", "default"],
)
def test_insert_at_valid_position(
    doc: Doc, position: int | None, expected: list[str]
) -> None:
    response = doc.add("X", position)
    assert response.status_code == 201
    assert response.json()["position"] == expected.index("X")
    assert doc.contents() == expected


@pytest.mark.parametrize("position", [4, 100, -1])
def test_insert_out_of_range_is_rejected(doc: Doc, position: int) -> None:
    assert doc.add("X", position).status_code == 422
    assert doc.contents() == ["A", "B", "C"]


@pytest.mark.parametrize(("position", "expected_status"), [(0, 201), (1, 422)])
def test_insert_into_empty_document(
    client: TestClient, olena: Headers, position: int, expected_status: int
) -> None:
    doc_id = create_document(client, olena, "Порожній", key="empty")
    response = client.post(
        paragraphs_url(doc_id),
        json={"content": "Перший", "position": position},
        headers=olena,
    )
    assert response.status_code == expected_status


def test_empty_content_is_allowed(doc: Doc) -> None:
    response = doc.add("")
    assert response.status_code == 201
    assert doc.contents() == ["A", "B", "C", ""]


@pytest.mark.parametrize(
    "format_type",
    ["normal", "h1", "bullet", "ordered", "quote"],
)
def test_create_schema_accepts_valid_format_type(format_type: str) -> None:
    payload = ParagraphCreate(content="Текст", format_type=format_type)
    assert payload.format_type == format_type


def test_create_schema_defaults_format_type_to_normal() -> None:
    payload = ParagraphCreate(content="Текст")
    assert payload.format_type == "normal"
    assert payload.inline_formats == []


def test_create_schema_accepts_unicode_inline_formats() -> None:
    payload = ParagraphCreate(
        content="Кіт 🐈",
        inline_formats=[{"start": 4, "end": 5, "mark": "bold"}],
    )
    assert payload.inline_formats[0].model_dump() == {
        "start": 4,
        "end": 5,
        "mark": "bold",
    }


@pytest.mark.parametrize(
    "inline_formats",
    [
        None,
        [{"start": True, "end": 1, "mark": "bold"}],
        [{"start": 0, "end": 1, "mark": "underline"}],
        [{"start": 1, "end": 1, "mark": "bold"}],
        [{"start": 0, "end": 2, "mark": "italic"}],
        [{"start": 0, "end": 1, "mark": "bold", "html": "<b>"}],
    ],
)
def test_create_schema_rejects_invalid_inline_formats(
    inline_formats: object,
) -> None:
    with pytest.raises(ValidationError):
        ParagraphCreate(content="x", inline_formats=inline_formats)


@pytest.mark.parametrize(
    "format_type",
    INVALID_FORMAT_TYPES,
)
def test_create_schema_rejects_invalid_format_type(
    format_type: object,
) -> None:
    with pytest.raises(ValidationError):
        ParagraphCreate(content="Текст", format_type=format_type)


def test_update_accepts_format_as_only_update() -> None:
    payload = ParagraphUpdate(format_type="h1")
    assert payload.format_type == "h1"


def test_update_defaults_format_type_to_unchanged() -> None:
    payload = ParagraphUpdate(content="Новий текст")
    assert payload.format_type is None
    assert payload.inline_formats is None


def test_update_rejects_null_inline_formats() -> None:
    with pytest.raises(ValidationError):
        ParagraphUpdate(content="Новий текст", inline_formats=None)


@pytest.mark.parametrize(
    "format_type",
    INVALID_FORMAT_TYPES,
)
def test_update_schema_rejects_invalid_format_type(
    format_type: object,
) -> None:
    with pytest.raises(ValidationError):
        ParagraphUpdate(format_type=format_type)


@pytest.mark.parametrize(
    "format_type",
    INVALID_FORMAT_TYPES,
)
def test_create_http_rejects_invalid_format_type(
    doc: Doc, format_type: object
) -> None:
    response = doc.client.post(
        doc.url,
        json={"content": "Коректний текст", "format_type": format_type},
        headers=doc.who,
    )

    assert response.status_code == 422
    assert doc.contents() == ["A", "B", "C"]


def test_create_http_accepts_initial_content_and_format_type(doc: Doc) -> None:
    response = doc.client.post(
        doc.url,
        json={"content": "Хвіст списку", "format_type": "ordered"},
        headers=doc.who,
    )

    assert response.status_code == 201
    assert response.json()["content"] == "Хвіст списку"
    assert response.json()["format_type"] == "ordered"
    assert doc.listing()[-1]["content"] == "Хвіст списку"
    assert doc.listing()[-1]["format_type"] == "ordered"


def test_create_http_persists_inline_formats_as_plain_text(doc: Doc) -> None:
    content = "<img src=x onerror=alert(1)>"
    response = doc.client.post(
        doc.url,
        json={
            "content": content,
            "inline_formats": [{"start": 0, "end": 4, "mark": "bold"}],
        },
        headers=doc.who,
    )

    assert response.status_code == 201
    assert response.json()["content"] == content
    assert response.json()["inline_formats"] == [
        {"start": 0, "end": 4, "mark": "bold"}
    ]


# -- Переміщення та редагування ------------------------------------------


@pytest.mark.parametrize(
    ("text", "new_position", "expected"),
    [
        ("A", 2, ["B", "C", "A"]),  # перший → останній
        ("C", 0, ["C", "A", "B"]),  # останній → перший
        ("B", 1, ["A", "B", "C"]),  # на те саме місце
        ("A", 1, ["B", "A", "C"]),  # сусідня позиція
    ],
    ids=["first-to-last", "last-to-first", "same-place", "neighbour"],
)
def test_move_paragraph(
    doc: Doc, text: str, new_position: int, expected: list[str]
) -> None:
    response = doc.client.patch(
        doc.item(text), json={"position": new_position}, headers=doc.who
    )
    assert response.status_code == 200
    assert response.json()["position"] == new_position
    assert doc.contents() == expected


@pytest.mark.parametrize("new_position", [3, -1])
def test_move_out_of_range_is_rejected(doc: Doc, new_position: int) -> None:
    """Позиція ``len`` для переміщення вже поза межами (на відміну від
    вставлення, де ``len`` означає «у кінець»)."""
    response = doc.client.patch(
        doc.item("A"), json={"position": new_position}, headers=doc.who
    )
    assert response.status_code == 422
    assert doc.contents() == ["A", "B", "C"]


def test_edit_content_keeps_position(doc: Doc) -> None:
    format_response = doc.client.patch(
        doc.item("B"), json={"format_type": "ordered"}, headers=doc.who
    )
    assert format_response.status_code == 200

    response = doc.client.patch(
        doc.item("B"), json={"content": "B2"}, headers=doc.who
    )
    assert response.status_code == 200
    assert response.json()["position"] == 1
    assert response.json()["format_type"] == "ordered"
    assert doc.contents() == ["A", "B2", "C"]
    assert (
        next(item for item in doc.listing() if item["id"] == doc.ids["B"])[
            "format_type"
        ]
        == "ordered"
    )


@pytest.mark.parametrize(
    "format_type",
    ["normal", "h1", "bullet", "ordered", "quote"],
)
def test_edit_format_type(doc: Doc, format_type: str) -> None:
    response = doc.client.patch(
        doc.item("B"),
        json={"format_type": format_type},
        headers=doc.who,
    )

    assert response.status_code == 200
    assert response.json()["content"] == "B"
    assert response.json()["format_type"] == format_type
    paragraph = next(
        item for item in doc.listing() if item["id"] == doc.ids["B"]
    )
    assert paragraph["content"] == "B"
    assert paragraph["format_type"] == format_type


def test_edit_content_and_format_type_together(doc: Doc) -> None:
    response = doc.client.patch(
        doc.item("C"),
        json={"content": "Цитата", "format_type": "quote"},
        headers=doc.who,
    )

    assert response.status_code == 200
    assert response.json()["content"] == "Цитата"
    assert response.json()["format_type"] == "quote"


def test_inline_format_only_patch_preserves_content_and_block_type(
    doc: Doc,
) -> None:
    paragraph_url = doc.item("B")
    styled = doc.client.patch(
        paragraph_url,
        json={"inline_formats": [{"start": 0, "end": 1, "mark": "italic"}]},
        headers=doc.who,
    )

    assert styled.status_code == 200
    assert styled.json()["content"] == "B"
    assert styled.json()["format_type"] == "normal"
    assert styled.json()["inline_formats"] == [
        {"start": 0, "end": 1, "mark": "italic"}
    ]


def test_legacy_content_patch_cannot_stale_formatted_ranges(doc: Doc) -> None:
    paragraph_url = doc.item("B")
    original = doc.client.patch(
        paragraph_url,
        json={"inline_formats": [{"start": 0, "end": 1, "mark": "bold"}]},
        headers=doc.who,
    )
    assert original.status_code == 200

    rejected = doc.client.patch(
        paragraph_url, json={"content": "Нове"}, headers=doc.who
    )

    assert rejected.status_code == 409
    saved = doc.client.get(paragraph_url, headers=doc.who).json()
    assert saved["content"] == "B"
    assert saved["inline_formats"] == [{"start": 0, "end": 1, "mark": "bold"}]


def test_content_and_inline_formats_patch_together(doc: Doc) -> None:
    response = doc.client.patch(
        doc.item("B"),
        json={
            "content": "Новий текст 🐈",
            "inline_formats": [
                {"start": 0, "end": 5, "mark": "bold"},
                {"start": 12, "end": 13, "mark": "italic"},
            ],
        },
        headers=doc.who,
    )

    assert response.status_code == 200
    assert response.json()["content"] == "Новий текст 🐈"
    assert response.json()["inline_formats"] == [
        {"start": 0, "end": 5, "mark": "bold"},
        {"start": 12, "end": 13, "mark": "italic"},
    ]


@pytest.mark.parametrize(
    "format_type",
    INVALID_FORMAT_TYPES,
)
def test_edit_rejects_invalid_format_type(
    doc: Doc, format_type: object
) -> None:
    response = doc.client.patch(
        doc.item("A"),
        json={"format_type": format_type},
        headers=doc.who,
    )

    assert response.status_code == 422
    assert doc.contents() == ["A", "B", "C"]


def test_edit_content_and_move_together(doc: Doc) -> None:
    response = doc.client.patch(
        doc.item("C"), json={"content": "C2", "position": 0}, headers=doc.who
    )
    assert response.status_code == 200
    assert doc.contents() == ["C2", "A", "B"]


def _user_id(client: TestClient, who: Headers) -> UUID:
    token = who["Authorization"].removeprefix("Bearer ")
    return client.app.state.iam.verify_session(token).id


@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
def test_other_users_lock_conflicts_with_paragraph_change(
    doc: Doc, method: str
) -> None:
    paragraph_id = doc.ids["A"]
    doc.client.app.state.lock_manager.acquire(doc.id, paragraph_id, uuid4())
    body = {"content": "A2"} if method == "PATCH" else None

    response = doc.client.request(
        method, doc.item("A"), json=body, headers=doc.who
    )

    assert response.status_code == 409
    assert response.json() == {
        "detail": "Абзац зараз редагує інший користувач. Спробуйте пізніше."
    }


@pytest.mark.parametrize(
    ("method", "expected_status"),
    [("PATCH", 200), ("DELETE", 204)],
)
def test_lock_holder_can_change_paragraph(
    doc: Doc, method: str, expected_status: int
) -> None:
    paragraph_id = doc.ids["A"]
    user_id = _user_id(doc.client, doc.who)
    manager = doc.client.app.state.lock_manager
    assert manager.acquire(doc.id, paragraph_id, user_id)
    body = {"content": "A2"} if method == "PATCH" else None

    response = doc.client.request(
        method, doc.item("A"), json=body, headers=doc.who
    )

    assert response.status_code == expected_status
    if method == "DELETE":
        assert manager.holder(doc.id, paragraph_id) is None


@pytest.mark.parametrize(
    ("method", "expected_status"),
    [("PATCH", 200), ("DELETE", 204)],
)
def test_unlocked_paragraph_can_be_changed(
    doc: Doc, method: str, expected_status: int
) -> None:
    body = {"content": "A2"} if method == "PATCH" else None

    response = doc.client.request(
        method, doc.item("A"), json=body, headers=doc.who
    )

    assert response.status_code == expected_status


@pytest.mark.parametrize(
    "body",
    [{}, {"content": None, "position": None}],
    ids=["empty-body", "explicit-nulls"],
)
def test_patch_without_changes_is_rejected(doc: Doc, body: dict) -> None:
    response = doc.client.patch(doc.item("A"), json=body, headers=doc.who)
    assert response.status_code == 422
    assert response.json() == {"detail": "Некоректні вхідні дані."}


def test_guest_cannot_change_format_type(
    client: TestClient, olena: Headers
) -> None:
    document_id = create_document(client, olena, "Гостьовий доступ")
    created = client.post(
        paragraphs_url(document_id),
        json={"content": "Текст", "format_type": "h1"},
        headers=olena,
    )
    assert created.status_code == 201
    guest = sign_up(client, "format-guest@example.com", "Гість")
    shared = client.put(
        f"{API}/documents/{document_id}/access",
        json={"email": "format-guest@example.com", "role": "guest"},
        headers=olena,
    )
    assert shared.status_code == 200
    paragraph_url = f"{paragraphs_url(document_id)}/{created.json()['id']}"
    visible = client.get(paragraph_url, headers=guest)
    assert visible.status_code == 200
    assert visible.json()["format_type"] == "h1"

    response = client.patch(
        paragraph_url,
        json={"format_type": "quote"},
        headers=guest,
    )

    assert response.status_code == 403
    assert (
        client.get(paragraph_url, headers=olena).json()["format_type"] == "h1"
    )


def test_user_without_access_cannot_change_format_type(
    client: TestClient, olena: Headers, doc: Doc
) -> None:
    stranger = sign_up(client, "format-stranger@example.com", "Сторонній")

    response = client.patch(
        doc.item("A"),
        json={"format_type": "h1"},
        headers=stranger,
    )

    assert response.status_code == 403
    assert doc.listing()[0]["format_type"] == "normal"


def test_foreign_lock_rejects_format_change(doc: Doc) -> None:
    paragraph_id = doc.ids["A"]
    doc.client.app.state.lock_manager.acquire(doc.id, paragraph_id, uuid4())

    response = doc.client.patch(
        doc.item("A"),
        json={"format_type": "h1"},
        headers=doc.who,
    )

    assert response.status_code == 409
    assert doc.listing()[0]["format_type"] == "normal"


def test_move_delete_and_document_restore_preserve_format_types(
    doc: Doc,
) -> None:
    for text, format_type in (
        ("A", "bullet"),
        ("B", "ordered"),
        ("C", "quote"),
    ):
        response = doc.client.patch(
            doc.item(text),
            json={"format_type": format_type},
            headers=doc.who,
        )
        assert response.status_code == 200

    moved = doc.client.patch(
        doc.item("A"), json={"position": 2}, headers=doc.who
    )
    assert moved.status_code == 200
    assert moved.json()["format_type"] == "bullet"
    assert [item["format_type"] for item in doc.listing()] == [
        "ordered",
        "quote",
        "bullet",
    ]

    document_url = f"{API}/documents/{doc.id}"
    assert doc.client.delete(document_url, headers=doc.who).status_code == 204
    restored = doc.client.post(f"{document_url}/restore", headers=doc.who)
    assert restored.status_code == 200
    assert [item["format_type"] for item in doc.listing()] == [
        "ordered",
        "quote",
        "bullet",
    ]

    deleted = doc.client.delete(doc.item("B"), headers=doc.who)
    assert deleted.status_code == 204
    remaining = doc.listing()
    assert [item["format_type"] for item in remaining] == ["quote", "bullet"]
    assert [item["id"] for item in remaining] == [doc.ids["C"], doc.ids["A"]]


# -- Видалення ------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("A", ["B", "C"]),
        ("B", ["A", "C"]),
        ("C", ["A", "B"]),
    ],
    ids=["first", "middle", "last"],
)
def test_delete_renumbers_remaining(
    doc: Doc, text: str, expected: list[str]
) -> None:
    response = doc.client.delete(doc.item(text), headers=doc.who)
    assert response.status_code == 204
    assert doc.contents() == expected


def test_delete_all_leaves_empty_document(doc: Doc) -> None:
    for text in "ABC":
        doc.client.delete(doc.item(text), headers=doc.who)
    assert doc.contents() == []


def test_delete_twice_second_is_not_found(doc: Doc) -> None:
    first = doc.client.delete(doc.item("B"), headers=doc.who)
    second = doc.client.delete(doc.item("B"), headers=doc.who)
    assert (first.status_code, second.status_code) == (204, 404)


# -- Пошук абзацу ---------------------------------------------------------


@pytest.mark.parametrize("method", ["GET", "PATCH", "DELETE"])
def test_unknown_paragraph_is_not_found(doc: Doc, method: str) -> None:
    body = {"format_type": "h1"} if method == "PATCH" else None
    response = doc.client.request(
        method, f"{doc.url}/999", json=body, headers=doc.who
    )
    assert response.status_code == 404


def test_paragraph_of_another_document_is_not_found(
    client: TestClient, olena: Headers, doc: Doc
) -> None:
    """Id абзацу існує, але в іншому документі: 404, а не чужий абзац."""
    other = create_document(client, olena, "Інший", key="other")
    response = client.get(
        f"{paragraphs_url(other)}/{doc.ids['A']}", headers=olena
    )
    assert response.status_code == 404


@pytest.mark.parametrize("paragraph_id", [0, -1])
def test_non_positive_paragraph_id_is_rejected(
    doc: Doc, paragraph_id: int
) -> None:
    response = doc.client.get(f"{doc.url}/{paragraph_id}", headers=doc.who)
    assert response.status_code == 422


# -- Час зміни документа -------------------------------------------------


@pytest.mark.parametrize("action", ["add", "edit", "delete"])
def test_any_paragraph_change_bumps_document_updated_at(
    client: TestClient, olena: Headers, api_clock: FakeClock, action: str
) -> None:
    doc = Doc(client, olena)
    api_clock.advance(minutes=3)

    if action == "add":
        doc.add("D")
    elif action == "edit":
        client.patch(doc.item("A"), json={"content": "A2"}, headers=olena)
    else:
        client.delete(doc.item("A"), headers=olena)

    document = client.get(f"{API}/documents/{doc.id}", headers=olena).json()
    assert datetime.fromisoformat(document["updated_at"]) == api_clock.now()


# File was created by Claude. Reviewed by Kozynska Anastasia
