"""Інтеграційні сценарії запитів на доступ (FR-046–FR-051)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.api.helpers import API, create_document, sign_up


def access_url(document_id: int) -> str:
    return f"{API}/documents/{document_id}/access"


def test_unregistered_email_invitation_is_granted_after_registration(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    document_id = create_document(client, owner, "Запрошений документ")
    url = access_url(document_id)

    invited = client.put(
        url,
        json={"email": "new-user@example.com", "role": "editor"},
        headers=owner,
    )
    assert invited.status_code == 200
    assert invited.json()["status"] == "invitation_sent"
    assert invited.json()["email"] == "new-user@example.com"

    newcomer = sign_up(
        client,
        "new-user@example.com",
        "Новий користувач",
    )
    document = client.get(
        f"{API}/documents/{document_id}",
        headers=newcomer,
    )
    assert document.status_code == 200
    assert document.json()["my_role"] == "editor"


def test_access_denial_request_approval_grants_guest(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    requester = sign_up(client, "requester@example.com", "Запитувач")
    document_id = create_document(client, owner, "Приватні нотатки")
    url = access_url(document_id)
    document_url = f"{API}/documents/{document_id}"

    denied = client.get(document_url, headers=requester)
    assert denied.status_code == 403
    assert "надіслати запит" in denied.json()["detail"]

    submitted = client.post(f"{url}/requests", headers=requester)
    assert submitted.status_code == 201
    request = submitted.json()
    assert request["status"] == "pending"
    assert request["request_type"] == "access"
    assert "requester_name" not in request

    duplicate = client.post(f"{url}/requests", headers=requester)
    assert duplicate.status_code == 409

    pending = client.get(f"{url}/requests", headers=owner)
    assert pending.status_code == 200
    assert [item["id"] for item in pending.json()["requests"]] == [
        request["id"]
    ]
    assert pending.json()["requests"][0]["requester_name"] == "Запитувач"
    assert (
        pending.json()["requests"][0]["requester_email"]
        == "requester@example.com"
    )

    approved = client.post(
        f"{url}/requests/{request['id']}/approve", headers=owner
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert client.get(document_url, headers=requester).status_code == 200

    members = client.get(url, headers=owner)
    guest = next(
        item
        for item in members.json()["members"]
        if item["email"] == "requester@example.com"
    )
    assert guest["role"] == "guest"

    second_approval = client.post(
        f"{url}/requests/{request['id']}/approve", headers=owner
    )
    assert second_approval.status_code == 409
    own_requests = client.get(f"{url}/requests/mine", headers=requester)
    own_request = own_requests.json()["requests"][0]
    assert own_request["status"] == "approved"
    assert "requester_name" not in own_request


def test_rejection_keeps_access_denied_and_allows_later_request(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    requester = sign_up(client, "requester@example.com", "Запитувач")
    document_id = create_document(client, owner, "Обмежений документ")
    url = access_url(document_id)
    document_url = f"{API}/documents/{document_id}"

    submitted = client.post(f"{url}/requests", headers=requester)
    request_id = submitted.json()["id"]
    rejected = client.post(
        f"{url}/requests/{request_id}/reject", headers=owner
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"
    assert client.get(document_url, headers=requester).status_code == 403

    own_requests = client.get(f"{url}/requests/mine", headers=requester)
    assert own_requests.status_code == 200
    assert own_requests.json()["requests"][0]["status"] == "rejected"

    resubmitted = client.post(f"{url}/requests", headers=requester)
    assert resubmitted.status_code == 201
    assert resubmitted.json()["status"] == "pending"
    cannot_approve_rejected = client.post(
        f"{url}/requests/{request_id}/approve", headers=owner
    )
    assert cannot_approve_rejected.status_code == 409


def test_guest_can_request_editor_role_and_owner_can_approve(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    guest = sign_up(client, "guest@example.com", "Гість")
    document_id = create_document(client, owner, "Документ")
    url = access_url(document_id)
    invited = client.put(
        url,
        json={"email": "guest@example.com", "role": "guest"},
        headers=owner,
    )
    assert invited.status_code == 200

    submitted = client.post(
        f"{url}/requests",
        json={"request_type": "role"},
        headers=guest,
    )
    assert submitted.status_code == 201
    assert submitted.json()["request_type"] == "role"
    assert submitted.json()["requested_role"] == "editor"
    assert submitted.json()["status"] == "pending"

    duplicate = client.post(
        f"{url}/requests",
        json={"request_type": "role"},
        headers=guest,
    )
    assert duplicate.status_code == 409

    approved = client.post(
        f"{url}/requests/{submitted.json()['id']}/approve",
        headers=owner,
    )
    assert approved.status_code == 200
    members = client.get(url, headers=owner).json()["members"]
    guest_member = next(
        member for member in members if member["email"] == "guest@example.com"
    )
    assert guest_member["role"] == "editor"


def test_only_guest_can_request_editor_role(client: TestClient) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    editor = sign_up(client, "editor@example.com", "Редактор")
    stranger = sign_up(client, "stranger@example.com", "Сторонній")
    document_id = create_document(client, owner, "Документ")
    url = access_url(document_id)
    invited = client.put(
        url,
        json={"email": "editor@example.com", "role": "editor"},
        headers=owner,
    )
    assert invited.status_code == 200

    editor_request = client.post(
        f"{url}/requests",
        json={"request_type": "role"},
        headers=editor,
    )
    stranger_request = client.post(
        f"{url}/requests",
        json={"request_type": "role"},
        headers=stranger,
    )
    assert editor_request.status_code == 409
    assert stranger_request.status_code == 409
    assert (
        client.get(f"{url}/requests", headers=owner).json()["requests"] == []
    )


def test_my_requests_are_scoped_to_the_document(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    requester = sign_up(client, "requester@example.com", "Запитувач")
    first_document = create_document(client, owner, "Перший")
    second_document = create_document(client, owner, "Другий", key="k2")
    first_url = access_url(first_document)
    second_url = access_url(second_document)

    first_request = client.post(f"{first_url}/requests", headers=requester)
    second_request = client.post(f"{second_url}/requests", headers=requester)
    assert first_request.status_code == 201
    assert second_request.status_code == 201

    first_results = client.get(f"{first_url}/requests/mine", headers=requester)
    second_results = client.get(
        f"{second_url}/requests/mine", headers=requester
    )
    assert [item["id"] for item in first_results.json()["requests"]] == [
        first_request.json()["id"]
    ]
    assert [item["id"] for item in second_results.json()["requests"]] == [
        second_request.json()["id"]
    ]


def test_only_owner_can_list_or_review_access_requests(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    editor = sign_up(client, "editor@example.com", "Редактор")
    requester = sign_up(client, "requester@example.com", "Запитувач")
    document_id = create_document(client, owner, "Документ")
    url = access_url(document_id)
    invited = client.put(
        url,
        json={"email": "editor@example.com", "role": "editor"},
        headers=owner,
    )
    assert invited.status_code == 200
    submitted = client.post(f"{url}/requests", headers=requester)
    request_id = submitted.json()["id"]

    assert client.get(f"{url}/requests", headers=editor).status_code == 403
    assert (
        client.post(
            f"{url}/requests/{request_id}/approve", headers=editor
        ).status_code
        == 403
    )
    pending = client.get(f"{url}/requests", headers=owner)
    assert [item["id"] for item in pending.json()["requests"]] == [request_id]


def test_link_access_does_not_need_a_request_and_grants_guest(
    client: TestClient,
) -> None:
    owner = sign_up(client, "owner@example.com", "Власник")
    requester = sign_up(client, "requester@example.com", "Запитувач")
    document_id = create_document(client, owner, "Документ за посиланням")
    url = access_url(document_id)

    changed = client.put(f"{url}/mode", json={"mode": "link"}, headers=owner)
    assert changed.status_code == 200

    request = client.post(f"{url}/requests", headers=requester)
    assert request.status_code == 409
    assert (
        client.get(
            f"{API}/documents/{document_id}", headers=requester
        ).status_code
        == 200
    )
    members = client.get(url, headers=owner).json()["members"]
    guest = next(
        member
        for member in members
        if member["email"] == "requester@example.com"
    )
    assert guest["role"] == "guest"
