"""Складання застосунку NoteLy: FastAPI, модулі й маршрути.

Тут лише ``create_app()``: створення сервісів (IAM, документи, пошук),
обробники помилок і підключення роутерів.
"""

import asyncio
import logging
import os
import pathlib
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import yaml
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from src.api.access import router as access_router
from src.api.auth.errors import register_iam_error_handlers
from src.api.auth.routes import router as auth_router
from src.api.calendar import (
    register_calendar_error_handlers,
)
from src.api.calendar import (
    router as calendar_router,
)
from src.api.common import ApiError
from src.api.documents import register_document_error_handlers
from src.api.documents import router as documents_router
from src.api.metrics import install_metrics
from src.api.rate_limit import (
    AUTH_RATE_LIMIT_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_SECONDS,
    AuthRateLimitMiddleware,
    InMemoryRateLimiter,
)
from src.api.search import (
    register_search_error_handlers,
)
from src.api.search import (
    router as search_router,
)
from src.calendar_events.bootstrap import build_calendar
from src.collab.connections import ConnectionManager
from src.collab.endpoint import router as collab_router
from src.collab.events import CollabEvents
from src.collab.locks import LockManager
from src.db import create_pool, database_url, load_env_file
from src.documents.bootstrap import build_documents
from src.iam import (
    AccessService,
    AuthService,
    IamSettings,
    build_access,
    build_iam,
)
from src.iam.adapters import SystemClock
from src.iam.ports import Clock
from src.scheduler.loop import (
    run_periodically,
    trash_purge_interval_from_env,
)
from src.scheduler.service import TrashPurger
from src.search.postgres import PostgresSearchRepository
from src.search.service import SearchService

logger = logging.getLogger(__name__)


OPENAPI_PATH = pathlib.Path(
    os.getenv("OPENAPI_PATH", "docs/api/openapi-generated.yaml")
)


def export_openapi(app: FastAPI) -> bool:
    try:
        OPENAPI_PATH.parent.mkdir(parents=True, exist_ok=True)
        OPENAPI_PATH.write_text(
            yaml.safe_dump(app.openapi(), allow_unicode=True, sort_keys=False),
            encoding="utf-8",
        )
    except OSError:
        logger.warning(
            "Could not write OpenAPI specification to %s",
            OPENAPI_PATH,
            exc_info=True,
        )
        return False
    return True


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    export_openapi(app)
    pool = getattr(app.state, "database_pool", None)
    interval_s = getattr(app.state, "trash_purge_interval_s", None)
    collab_events = getattr(app.state, "collab_events", None)
    purge_task: asyncio.Task[None] | None = None
    if collab_events is not None:
        collab_events.attach(asyncio.get_running_loop())
    try:
        if pool is not None:
            pool.open(wait=True, timeout=10)
        if interval_s is not None:
            purge_task = asyncio.create_task(
                run_periodically(app.state.trash_purger, interval_s)
            )
        yield
    finally:
        if collab_events is not None:
            collab_events.detach()
        if purge_task is not None:
            purge_task.cancel()
            # Дочекатися завершення, не перекидаючи виняток: якщо цикл
            # уже впав, помилка записана в журнал, а пул має закритися.
            await asyncio.gather(purge_task, return_exceptions=True)
        if pool is not None:
            pool.close()


def create_app(
    iam: AuthService | None = None,
    access: AccessService | None = None,
    clock: Clock | None = None,
) -> FastAPI:
    """Створює застосунок.

    Args:
        iam: Готовий сервіс автентифікації. Тести передають сюди сервіс
            із підробленим годинником; за замовчуванням він збирається з
            налаштувань оточення.
        access: Готовий сервіс доступу до документів; за замовчуванням
            створюється на основі ``iam``.
        clock: Годинник для документів (``created_at``, ``updated_at``,
            кошик). Тести передають той самий підроблений годинник, що й
            IAM; за замовчуванням — системний (UTC).
    """
    app = FastAPI(
        title="NoteLy API",
        version="1.0.0",
        docs_url="/api-docs",
        lifespan=lifespan,
        description=(
            "Прототип API NoteLy: автентифікація, документи, кошик, абзаци "
            "та спільний доступ з ролями Owner / Editor / Guest (модуль "
            "IAM). Маршрути документів вимагають токен сесії. Сховища IAM "
            "працюють у пам'яті або PostgreSQL залежно від DATABASE_URL."
        ),
    )

    app_clock = clock or SystemClock()
    load_env_file()
    cors_allowed_origins = [
        origin.strip()
        for origin in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    ]
    if any("*" in origin for origin in cors_allowed_origins):
        raise ValueError("CORS_ALLOWED_ORIGINS не може містити wildcard.")
    app.add_middleware(
        AuthRateLimitMiddleware,
        limiter=InMemoryRateLimiter(
            limit=AUTH_RATE_LIMIT_REQUESTS,
            window_seconds=AUTH_RATE_LIMIT_WINDOW_SECONDS,
        ),
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_allowed_origins,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
        expose_headers=["Retry-After"],
    )
    url = database_url()
    database_pool = (
        create_pool(url, open_immediately=False)
        if url and iam is None and access is None
        else None
    )
    app.state.database_pool = database_pool
    if database_pool is None and url is None:
        logger.warning(
            "DATABASE_URL не задано: дані зберігаються в памʼяті й "
            "зникнуть після перезапуску"
        )
    app.state.iam = iam or build_iam(
        IamSettings.from_env(), clock=app_clock, pool=database_pool
    )
    app.state.access = access or build_access(
        app.state.iam, clock=app_clock, pool=database_pool
    )
    access_service: AccessService = app.state.access
    app.state.iam.bind_registration_handler(
        access_service.consume_invitations
    )
    app.state.lock_manager = LockManager()
    app.state.connections = ConnectionManager()
    # Collab отримує події від документів і IAM (рішення 1).
    app.state.collab_events = CollabEvents(
        app.state.connections, app.state.lock_manager, access_service
    )
    app.state.documents = build_documents(
        access_service,
        clock=app_clock,
        pool=database_pool,
        locks=app.state.lock_manager,
        events=app.state.collab_events,
    )
    access_service.bind_events(app.state.collab_events)
    access_service.bind_documents(app.state.documents.documents)
    app.state.trash_purger = TrashPurger(
        documents=app.state.documents.documents, clock=app_clock
    )
    app.state.trash_purge_interval_s = trash_purge_interval_from_env()
    app.state.search_service = SearchService(
        document_repo=app.state.documents.documents,
        paragraph_repo=app.state.documents.paragraphs,
        access_service=access_service,
        search_repo=(
            PostgresSearchRepository(database_pool)
            if database_pool is not None
            else None
        ),
    )
    app.state.calendar = build_calendar(
        access_service, app.state.iam, pool=database_pool
    )
    register_iam_error_handlers(app)
    register_document_error_handlers(app)
    register_calendar_error_handlers(app)
    register_search_error_handlers(app)

    @app.exception_handler(RequestValidationError)
    async def handle_request_validation_error(
        _request: Request,
        _exc: RequestValidationError,
    ) -> JSONResponse:
        error = ApiError(detail="Некоректні вхідні дані.")
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content=error.model_dump(),
        )

    install_metrics(app)
    app.include_router(documents_router)
    app.include_router(auth_router, prefix="/api/v1")
    app.include_router(access_router, prefix="/api/v1")
    app.include_router(search_router, prefix="/api/v1")
    app.include_router(calendar_router, prefix="/api/v1")
    app.include_router(collab_router)
    return app


app = create_app()

# This file was modified by Copilot and Claude.
# Reviewed by Kozynska Anastasia and Olha Marushchenko.
