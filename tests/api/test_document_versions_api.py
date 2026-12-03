"""HTTP-контракти історії версій документа."""

from uuid import UUID

from fastapi.testclient import TestClient

from tests.api.helpers import API, create_document, paragraphs_url, sign_up
from tests.conftest import IamTestEnv


def test_list_and_preview_document_versions(
    client: TestClient, env: IamTestEnv
) -> None:
    owner = sign_up(client, "version-owner@example.com", "Олена")
    editor = sign_up(client, "version-editor@example.com", "Андрій")
    guest = sign_up(client, "version-guest@example.com", "Марія")
    stranger = sign_up(client, "version-stranger@example.com", "Марко")
    document_id = create_document(client, owner, "Історія")
    paragraphs = paragraphs_url(document_id)
    paragraph = client.post(
        paragraphs,
        json={"content": "Перша версія", "format_type": "h1"},
        headers=owner,
    ).json()

    env.clock.advance(minutes=5)
    updated = client.patch(
        f"{paragraphs}/{paragraph['id']}",
        json={"content": "Друга версія"},
        headers=owner,
    )
    assert updated.status_code == 200
    editor_grant = client.put(
        f"{API}/documents/{document_id}/access",
        json={"email": "version-editor@example.com", "role": "editor"},
        headers=owner,
    )
    guest_grant = client.put(
        f"{API}/documents/{document_id}/access",
        json={"email": "version-guest@example.com", "role": "guest"},
        headers=owner,
    )
    assert editor_grant.status_code == guest_grant.status_code == 200
    env.clock.advance(minutes=5)
    updated = client.patch(
        f"{paragraphs}/{paragraph['id']}",
        json={"content": "Третя версія"},
        headers=editor,
    )
    assert updated.status_code == 200

    versions_url = f"{API}/documents/{document_id}/versions"
    first_page = client.get(versions_url, params={"limit": 2}, headers=owner)
    assert first_page.status_code == 200
    body = first_page.json()
    assert body["pagination"] == {
        "limit": 2,
        "offset": 0,
        "total": 3,
        "has_more": True,
    }
    assert [version["paragraph_count"] for version in body["versions"]] == [
        1,
        1,
    ]
    latest = body["versions"][0]
    assert latest["author"]["name"] == "Андрій"
    assert latest["author"]["id"]
    assert latest["created_at"]

    second_page = client.get(
        versions_url, params={"limit": 2, "offset": 2}, headers=owner
    )
    assert second_page.status_code == 200
    assert second_page.json()["pagination"]["has_more"] is False
    assert len(second_page.json()["versions"]) == 1

    preview_url = f"{versions_url}/{latest['id']}"
    preview = client.get(preview_url, headers=owner)
    assert preview.status_code == 200
    assert preview.json()["paragraphs"] == [
        {
            "position": 0,
            "content": "Третя версія",
            "format_type": "h1",
            "inline_formats": [],
        }
    ]
    assert client.get(versions_url, headers=guest).status_code == 200
    assert client.get(preview_url, headers=guest).status_code == 200
    assert client.get(versions_url, headers=stranger).status_code == 403
    assert client.get(preview_url, headers=stranger).status_code == 403
    assert client.get(f"{versions_url}/999", headers=owner).status_code == 404

    other_document = create_document(client, owner, "Інший", key="other")
    other_paragraph = client.post(
        paragraphs_url(other_document),
        json={"content": "Інший знімок"},
        headers=owner,
    )
    assert other_paragraph.status_code == 201
    other_versions = client.get(
        f"{API}/documents/{other_document}/versions", headers=owner
    ).json()["versions"]
    assert (
        client.get(
            f"{versions_url}/{other_versions[0]['id']}", headers=owner
        ).status_code
        == 404
    )


def test_version_routes_validate_pagination_and_version_id(
    client: TestClient,
) -> None:
    owner = sign_up(client, "version-validation@example.com", "Власник")
    document_id = create_document(client, owner, "Перевірка")
    versions_url = f"{API}/documents/{document_id}/versions"

    assert client.get(versions_url).status_code == 401
    assert (
        client.get(
            versions_url, params={"limit": 0}, headers=owner
        ).status_code
        == 422
    )
    assert (
        client.get(
            versions_url, params={"limit": 101}, headers=owner
        ).status_code
        == 422
    )
    assert (
        client.get(
            versions_url, params={"offset": -1}, headers=owner
        ).status_code
        == 422
    )
    assert client.get(f"{versions_url}/0", headers=owner).status_code == 422


def test_restore_requires_edit_access_and_no_active_locks(
    client: TestClient, env: IamTestEnv
) -> None:
    owner = sign_up(client, "version-restore-owner@example.com", "Олена")
    editor = sign_up(client, "version-restore-editor@example.com", "Андрій")
    guest = sign_up(client, "version-restore-guest@example.com", "Марія")
    document_id = create_document(client, owner, "Відновлення")
    paragraphs_url_for_doc = paragraphs_url(document_id)
    paragraph = client.post(
        paragraphs_url_for_doc,
        json={"content": "Початковий", "format_type": "h1"},
        headers=owner,
    ).json()
    versions_url = f"{API}/documents/{document_id}/versions"
    initial_version = client.get(versions_url, headers=owner).json()[
        "versions"
    ][0]

    env.clock.advance(minutes=5)
    updated = client.patch(
        f"{paragraphs_url_for_doc}/{paragraph['id']}",
        json={"content": "Поточний", "format_type": "bullet"},
        headers=owner,
    )
    assert updated.status_code == 200
    for email, role in (
        ("version-restore-editor@example.com", "editor"),
        ("version-restore-guest@example.com", "guest"),
    ):
        response = client.put(
            f"{API}/documents/{document_id}/access",
            json={"email": email, "role": role},
            headers=owner,
        )
        assert response.status_code == 200

    restore_url = f"{versions_url}/{initial_version['id']}/restore"
    editor_id = UUID(client.get(f"{API}/auth/me", headers=editor).json()["id"])
    lock_manager = client.app.state.lock_manager
    assert lock_manager.acquire(document_id, paragraph["id"], editor_id)
    blocked = client.post(restore_url, headers=owner)
    assert blocked.status_code == 409
    current = client.get(paragraphs_url_for_doc, headers=owner).json()[
        "paragraphs"
    ]
    assert current[0]["content"] == "Поточний"
    assert lock_manager.release(document_id, paragraph["id"], editor_id)

    assert client.post(restore_url, headers=guest).status_code == 403
    restored = client.post(restore_url, headers=editor)
    assert restored.status_code == 200
    assert restored.json()["restored_from_version_id"] == initial_version["id"]
    assert restored.json()["new_version_id"] != initial_version["id"]
    paragraphs = client.get(paragraphs_url_for_doc, headers=owner).json()[
        "paragraphs"
    ]
    assert [(item["content"], item["format_type"]) for item in paragraphs] == [
        ("Початковий", "h1")
    ]

    other_document = create_document(
        client, owner, "Інший", key="restore-other"
    )
    other_paragraph = client.post(
        paragraphs_url(other_document),
        json={"content": "Інший знімок"},
        headers=owner,
    )
    assert other_paragraph.status_code == 201
    other_version_id = client.get(
        f"{API}/documents/{other_document}/versions", headers=owner
    ).json()["versions"][0]["id"]
    assert (
        client.post(
            f"{versions_url}/{other_version_id}/restore", headers=owner
        ).status_code
        == 404
    )

    client.delete(f"{API}/documents/{document_id}", headers=owner)
    assert client.post(restore_url, headers=owner).status_code == 404
