"""In-process rate limiting for public authentication endpoints."""

from __future__ import annotations

import math
import time
from collections import deque
from threading import Lock
from typing import Callable

from fastapi import Request, status
from starlette.middleware.base import (
    BaseHTTPMiddleware,
    RequestResponseEndpoint,
)
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp

RATE_LIMIT_DETAIL = "Забагато запитів. Спробуйте пізніше."
AUTH_RATE_LIMIT_REQUESTS = 10
AUTH_RATE_LIMIT_WINDOW_SECONDS = 60
AUTH_RATE_LIMIT_PATHS = frozenset(
    {"/api/v1/auth/login", "/api/v1/auth/register"}
)


class InMemoryRateLimiter:
    """Sliding-window limiter keyed by client IP."""

    def __init__(
        self,
        limit: int = 10,
        window_seconds: float = 60,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if limit < 1:
            raise ValueError("limit must be positive")
        if window_seconds <= 0:
            raise ValueError("window_seconds must be positive")
        self._limit = limit
        self._window_seconds = window_seconds
        self._clock = clock
        self._lock = Lock()
        self._requests_by_ip: dict[str, deque[float]] = {}
        self._requests: deque[tuple[float, str]] = deque()

    def retry_after(self, client_ip: str) -> int | None:
        """Record an allowed request, or return the wait before a retry."""
        with self._lock:
            now = self._clock()
            cutoff = now - self._window_seconds
            while self._requests and self._requests[0][0] <= cutoff:
                _timestamp, expired_ip = self._requests.popleft()
                ip_requests = self._requests_by_ip[expired_ip]
                ip_requests.popleft()
                if not ip_requests:
                    del self._requests_by_ip[expired_ip]

            ip_requests = self._requests_by_ip.get(client_ip)
            if ip_requests is not None and len(ip_requests) >= self._limit:
                return max(
                    1,
                    math.ceil(ip_requests[0] + self._window_seconds - now),
                )

            if ip_requests is None:
                ip_requests = deque()
                self._requests_by_ip[client_ip] = ip_requests
            ip_requests.append(now)
            self._requests.append((now, client_ip))
            return None


class AuthRateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: ASGIApp, limiter: InMemoryRateLimiter) -> None:
        super().__init__(app)
        self._limiter = limiter

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        if (
            request.method != "POST"
            or request.url.path not in AUTH_RATE_LIMIT_PATHS
        ):
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        retry_after = self._limiter.retry_after(client_ip)
        if retry_after is not None:
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                content={"detail": RATE_LIMIT_DETAIL},
                headers={"Retry-After": str(retry_after)},
            )
        return await call_next(request)
