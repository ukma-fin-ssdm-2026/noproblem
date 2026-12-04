from __future__ import annotations

from fastapi.testclient import TestClient

from src.api.rate_limit import InMemoryRateLimiter

AUTH = "/api/v1/auth"


def test_auth_endpoints_share_ip_rate_limit(client: TestClient) -> None:
    for index in range(10):
        path = "/register" if index % 2 else "/login"
        response = client.post(f"{AUTH}{path}", json={})
        assert response.status_code == 422

    limited = client.post(f"{AUTH}/login", json={})

    assert limited.status_code == 429
    assert limited.json() == {"detail": "Забагато запитів. Спробуйте пізніше."}
    assert 1 <= int(limited.headers["Retry-After"]) <= 60
    assert (
        client.post(f"{AUTH}/unlock", json={"token": "invalid"}).status_code
        == 400
    )


def test_sliding_window_expires_requests_and_is_ip_scoped() -> None:
    now = [100.0]
    limiter = InMemoryRateLimiter(
        limit=2,
        window_seconds=60,
        clock=lambda: now[0],
    )

    assert limiter.retry_after("192.0.2.1") is None
    assert limiter.retry_after("192.0.2.1") is None
    assert limiter.retry_after("192.0.2.1") == 60
    assert limiter.retry_after("192.0.2.2") is None

    now[0] = 160.0
    assert limiter.retry_after("192.0.2.1") is None


def test_openapi_documents_rate_limit_and_backend_examples(
    client: TestClient,
) -> None:
    paths = client.get("/openapi.json").json()["paths"]

    for path in (f"{AUTH}/login", f"{AUTH}/register"):
        response = paths[path]["post"]["responses"]["429"]
        assert "Retry-After" in response["headers"]

    role_request = paths["/api/v1/documents/{document_id}/access/requests"][
        "post"
    ]["requestBody"]["content"]["application/json"]
    assert role_request["examples"]["editor_role_request"]["value"] == {
        "request_type": "role"
    }

    version_list = paths["/api/v1/documents/{document_id}/versions"]["get"][
        "responses"
    ]["200"]["content"]["application/json"]["example"]
    assert version_list["versions"][0]["author"]["name"] == "Ольга"

    version_preview = paths[
        "/api/v1/documents/{document_id}/versions/{version_id}"
    ]["get"]["responses"]["200"]["content"]["application/json"]["example"]
    assert version_preview["paragraphs"][0]["format_type"] == "normal"

    version_restore = paths[
        "/api/v1/documents/{document_id}/versions/{version_id}/restore"
    ]["post"]["responses"]["200"]["content"]["application/json"]["example"]
    assert version_restore["restored_from_version_id"] == 42
