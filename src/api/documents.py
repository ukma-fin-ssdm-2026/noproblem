"""HTTP-маршрути документів, кошика й абзаців (інтерфейс I-06).

Тонкий адаптер до ``DocumentService``: перетворює HTTP-запит на виклик
сервісу, доменні об'єкти — на JSON, а доменні винятки — на 404/409/422.
Уся логіка (права, кошик, ідемпотентність, позиції абзаців) — у
``src/documents``. Описи маршрутів і моделей перенесено з ``main.py``
без змін, тож специфікація OpenAPI та сама.
"""

from datetime import datetime
from enum import Enum
from typing import Annotated, Literal
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    Header,
    Path,
    Query,
    Request,
    status,
)
from fastapi.responses import JSONResponse
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    model_validator,
)

from src.api import metrics
from src.api.common import (
    AUTH_ERROR_RESPONSES,
    VALIDATION_ERROR_RESPONSE,
    ApiError,
)
from src.api.security import get_access, get_iam, require_user
from src.documents.errors import (
    DocumentLockedError,
    DocumentNotFoundError,
    DocumentNotInTrashError,
    DocumentVersionNotFoundError,
    DocumentsError,
    IdempotencyConflictError,
    InlineFormatsRequiredError,
    InsertPositionError,
    MovePositionError,
    ParagraphLockedError,
    ParagraphNotFoundError,
)
from src.documents.inline_formats import (
    InlineFormatMark,
    InlineFormatRange,
    normalize_inline_formats,
    serialize_inline_formats,
)
from src.documents.models import (
    Document,
    DocumentVersion,
    Paragraph,
    ParagraphFormat,
    VersionParagraph,
)
from src.documents.service import DocumentService
from src.iam import AccessService, AuthService, Role, UserView


class AccessMode(str, Enum):
    restricted = "restricted"
    link = "link"


class DocumentCreate(BaseModel):
    """Поля для створення документа."""

    model_config = ConfigDict(str_strip_whitespace=True)
    title: str | None = Field(
        default=None,
        max_length=100,
        description=(
            "Назва документа. Якщо її не вказано, використовується «Без "
            "назви»."
        ),
        examples=["План проєкту"],
    )


class DocumentUpdate(BaseModel):
    """Поля для перейменування документа."""

    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(
        min_length=1,
        max_length=100,
        description="Нова назва документа: від 1 до 100 символів.",
        examples=["Оновлений план проєкту"],
    )


class DocumentResponse(BaseModel):
    """Документ, що повертається API."""

    id: int = Field(
        description="Унікальний ідентифікатор документа.", examples=[1]
    )
    title: str = Field(
        description="Назва документа.", examples=["Нотатки команди"]
    )
    access_mode: AccessMode = Field(description="Режим доступу до документа.")
    created_at: datetime = Field(description="Час створення документа в UTC.")
    updated_at: datetime = Field(
        description="Час останньої зміни документа в UTC."
    )
    deleted_at: datetime | None = Field(
        default=None,
        description=(
            "Час переміщення документа до кошика; null для активного "
            "документа."
        ),
    )


class DocumentOwnerResponse(BaseModel):
    """Власник документа."""

    id: UUID = Field(description="Ідентифікатор власника.")
    name: str = Field(description="Ім'я власника.", examples=["Олена"])


class DocumentDetailResponse(DocumentResponse):
    """Документ разом із роллю поточного користувача та його власником."""

    my_role: Role = Field(
        description="Роль поточного користувача в документі."
    )
    owner: DocumentOwnerResponse | None = Field(
        default=None,
        description=(
            "Власник документа; доступний усім, хто бачить документ. "
            "null, якщо власника не знайдено."
        ),
    )


MAX_PARAGRAPH_LENGTH = 10_000


class InlineFormatRangePayload(BaseModel):
    """A plain-text formatting range; offsets count Unicode code points."""

    model_config = ConfigDict(extra="forbid", strict=True)

    start: StrictInt = Field(ge=0, description="Початок діапазону включено.")
    end: StrictInt = Field(gt=0, description="Кінець діапазону не включено.")
    mark: Literal["bold", "italic"] = Field(
        description="Дозволений стиль фрагмента."
    )


def _domain_inline_formats(
    payloads: list[InlineFormatRangePayload],
) -> tuple[InlineFormatRange, ...]:
    return tuple(
        InlineFormatRange(
            start=item.start,
            end=item.end,
            mark=InlineFormatMark(item.mark),
        )
        for item in payloads
    )


class ParagraphCreate(BaseModel):
    """Поля для додавання абзацу в кінець документа або у вказану позицію."""

    content: str = Field(
        ...,
        max_length=MAX_PARAGRAPH_LENGTH,
        description=(
            "Текст абзацу (до 10 000 символів). "
            "Порожній текст дозволений для порожнього абзацу."
        ),
        examples=["Текст першого абзацу"],
    )
    position: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Нульова позиція вставлення; якщо не вказано, абзац додається в "
            "кінець."
        ),
        examples=[0],
    )
    format_type: Literal["normal", "h1", "bullet", "ordered", "quote"] = Field(
        default="normal",
        description="Тип абзацу для блокового форматування.",
    )
    inline_formats: list[InlineFormatRangePayload] = Field(
        default_factory=list,
        description=(
            "Діапазони жирного й курсиву; content лишається plain text."
        ),
    )

    @model_validator(mode="after")
    def validate_inline_formats(self) -> "ParagraphCreate":
        normalize_inline_formats(
            self.content, list(_domain_inline_formats(self.inline_formats))
        )
        return self


class ParagraphUpdate(BaseModel):
    """Поля для зміни вмісту та/або позиції абзацу."""

    content: str | None = Field(
        default=None,
        max_length=MAX_PARAGRAPH_LENGTH,
        description=(
            "Новий текст абзацу; null або "
            "пропуск залишає текст без змін. Максимум 10 000 символів."
        ),
        examples=["Оновлений текст абзацу"],
    )
    position: int | None = Field(
        default=None,
        ge=0,
        description=(
            "Нова нульова позиція абзацу; позиції поза документом "
            "відхиляються."
        ),
        examples=[1],
    )
    format_type: (
        Literal["normal", "h1", "bullet", "ordered", "quote"] | None
    ) = Field(
        default=None,
        description=(
            "Новий тип абзацу; якщо поле пропущене, тип залишається без змін."
        ),
    )
    inline_formats: list[InlineFormatRangePayload] | None = Field(
        default=None,
        description=(
            "Нові діапазони форматування. Якщо поле пропущене, вони "
            "лишаються без змін."
        ),
    )

    @model_validator(mode="before")
    @classmethod
    def reject_null_format_type(cls, values: object) -> object:
        if (
            isinstance(values, dict)
            and "format_type" in values
            and values["format_type"] is None
        ):
            raise ValueError("format_type не може бути null.")
        if (
            isinstance(values, dict)
            and "inline_formats" in values
            and values["inline_formats"] is None
        ):
            raise ValueError("inline_formats не може бути null.")
        return values

    @model_validator(mode="after")
    def require_an_update(self) -> "ParagraphUpdate":
        if (
            self.content is None
            and self.position is None
            and self.format_type is None
            and self.inline_formats is None
        ):
            raise ValueError(
                "Потрібно вказати новий вміст, тип, позицію або форматування."
            )
        return self


class ParagraphResponse(BaseModel):
    """Абзац документа."""

    id: int = Field(
        description="Унікальний ідентифікатор абзацу.", examples=[1]
    )
    document_id: int = Field(
        description="Ідентифікатор документа-власника.", examples=[1]
    )
    position: int = Field(
        ge=0, description="Позиція абзацу, починаючи з нуля.", examples=[0]
    )
    content: str = Field(
        description="Текст абзацу.", examples=["Текст документа"]
    )
    format_type: Literal["normal", "h1", "bullet", "ordered", "quote"] = Field(
        default="normal",
        description="Тип абзацу для блокового форматування.",
    )
    inline_formats: list[InlineFormatRangePayload] = Field(
        default_factory=list,
        description=(
            "Діапазони жирного й курсиву; content лишається plain text."
        ),
    )


class PaginationInfo(BaseModel):
    """Метадані пагінації списку."""

    limit: int = Field(
        ge=1,
        le=100,
        description="Максимальна кількість елементів у відповіді.",
    )
    offset: int = Field(ge=0, description="Кількість пропущених елементів.")
    total: int = Field(ge=0, description="Загальна кількість елементів.")
    has_more: bool = Field(description="Чи є елементи на наступній сторінці.")


class DocumentsResponse(BaseModel):
    """Сторінка активних документів."""

    documents: list[DocumentResponse] = Field(
        description="Документи на поточній сторінці."
    )
    pagination: PaginationInfo = Field(description="Метадані пагінації.")


class TrashResponse(BaseModel):
    """Сторінка документів у кошику."""

    documents: list[DocumentResponse] = Field(
        description="Документи в кошику на поточній сторінці."
    )
    pagination: PaginationInfo = Field(description="Метадані пагінації.")


class ParagraphsResponse(BaseModel):
    """Список абзаців документа у порядку відображення."""

    paragraphs: list[ParagraphResponse] = Field(
        description="Абзаци документа."
    )


class VersionAuthorResponse(BaseModel):
    """Автор знімка."""

    id: UUID
    name: str | None = Field(
        description=(
            "Ім'я автора або null, якщо його обліковий запис відсутній."
        )
    )


class DocumentVersionSummaryResponse(BaseModel):
    """Метадані знімка для списку історії."""

    id: int
    created_at: datetime
    author: VersionAuthorResponse
    paragraph_count: int = Field(ge=0)


class DocumentVersionsResponse(BaseModel):
    """Сторінка історії версій документа."""

    versions: list[DocumentVersionSummaryResponse]
    pagination: PaginationInfo


class VersionParagraphResponse(BaseModel):
    """Абзац у знімку версії."""

    position: int = Field(ge=0)
    content: str
    format_type: Literal["normal", "h1", "bullet", "ordered", "quote"]
    inline_formats: list[InlineFormatRangePayload] = Field(
        default_factory=list,
        description="Діапазони жирного й курсиву в plain-text вмісті.",
    )


class DocumentVersionResponse(DocumentVersionSummaryResponse):
    """Повний знімок для попереднього перегляду."""

    paragraphs: list[VersionParagraphResponse]


class DocumentVersionRestoreResponse(BaseModel):
    """Результат відновлення знімка."""

    restored_from_version_id: int = Field(
        description="Ідентифікатор версії, з якої відновлено документ."
    )
    new_version_id: int = Field(
        description="Ідентифікатор нового знімка після відновлення."
    )
    created_at: datetime = Field(
        description="Час створення нового знімка після відновлення."
    )


COMMON_ERROR_RESPONSES = {
    **AUTH_ERROR_RESPONSES,
    status.HTTP_422_UNPROCESSABLE_CONTENT: VALIDATION_ERROR_RESPONSE,
}

RESOURCE_ERROR_RESPONSES = {
    **COMMON_ERROR_RESPONSES,
    status.HTTP_404_NOT_FOUND: {
        "model": ApiError,
        "description": (
            "Документ або абзац не знайдено, або ресурс не перебуває "
            "в очікуваному стані."
        ),
        "content": {
            "application/json": {
                "example": {"detail": "Документ не знайдено."}
            }
        },
    },
}

VERSION_ERROR_RESPONSES = {
    **COMMON_ERROR_RESPONSES,
    status.HTTP_404_NOT_FOUND: {
        "model": ApiError,
        "description": (
            "Активний документ або версію цього документа не знайдено."
        ),
        "content": {
            "application/json": {
                "example": {
                    "detail": "Версію з id=2 не знайдено в документі 1."
                }
            }
        },
    },
}

VERSION_LIST_EXAMPLE = {
    "versions": [
        {
            "id": 42,
            "created_at": "2026-12-03T12:00:00Z",
            "author": {
                "id": "123e4567-e89b-12d3-a456-426614174000",
                "name": "Ольга",
            },
            "paragraph_count": 1,
        }
    ],
    "pagination": {
        "limit": 20,
        "offset": 0,
        "total": 1,
        "has_more": False,
    },
}

VERSION_PREVIEW_EXAMPLE = {
    **VERSION_LIST_EXAMPLE["versions"][0],
    "paragraphs": [
        {
            "position": 0,
            "content": "Приклад тексту.",
            "format_type": "normal",
            "inline_formats": [],
        }
    ],
}

VERSION_RESTORE_EXAMPLE = {
    "restored_from_version_id": 42,
    "new_version_id": 43,
    "created_at": "2026-12-03T12:05:00Z",
}

DOCUMENT_PATH_ID = Path(
    gt=0,
    description="Додатний ідентифікатор документа.",
    examples=[1],
)
# Автентифікований користувач: FastAPI бере його з токена через Шлюз
# (src/api/security.py); без дійсного токена маршрут поверне 401.
CurrentUser = Annotated[UserView, Depends(require_user)]

PARAGRAPH_PATH_ID = Path(
    gt=0,
    description="Додатний ідентифікатор абзацу.",
    examples=[1],
)


def pagination_info(limit: int, offset: int, total: int) -> PaginationInfo:
    return PaginationInfo(
        limit=limit,
        offset=offset,
        total=total,
        has_more=offset + limit < total,
    )


def get_document_service(request: Request) -> DocumentService:
    """Сервіс документів, створений у ``create_app``."""
    return request.app.state.documents.service


Documents = Annotated[DocumentService, Depends(get_document_service)]
Access = Annotated[AccessService, Depends(get_access)]
Iam = Annotated[AuthService, Depends(get_iam)]


def document_response(document: Document) -> DocumentResponse:
    return DocumentResponse(
        id=document.id,
        title=document.title,
        access_mode=AccessMode(document.access_mode.value),
        created_at=document.created_at,
        updated_at=document.updated_at,
        deleted_at=document.deleted_at,
    )


def paragraph_response(paragraph: Paragraph) -> ParagraphResponse:
    return ParagraphResponse(
        id=paragraph.id,
        document_id=paragraph.document_id,
        position=paragraph.position,
        content=paragraph.content,
        format_type=paragraph.format_type.value,
        inline_formats=serialize_inline_formats(paragraph.inline_formats),
    )


def version_author_response(
    iam: AuthService, version: DocumentVersion
) -> VersionAuthorResponse:
    author = iam.get_user(version.author_id)
    return VersionAuthorResponse(
        id=version.author_id,
        name=None if author is None else author.name,
    )


def version_summary_response(
    iam: AuthService, version: DocumentVersion
) -> DocumentVersionSummaryResponse:
    return DocumentVersionSummaryResponse(
        id=version.id,
        created_at=version.created_at,
        author=version_author_response(iam, version),
        paragraph_count=len(version.paragraphs),
    )


def version_paragraph_response(
    paragraph: VersionParagraph,
) -> VersionParagraphResponse:
    return VersionParagraphResponse(
        position=paragraph.position,
        content=paragraph.content,
        format_type=paragraph.format_type.value,
        inline_formats=serialize_inline_formats(paragraph.inline_formats),
    )


# Відповідь API для кожного доменного винятку документів: клас
# винятку, HTTP-статус і шаблон тексту. Поля в ``{}`` беруться з
# атрибутів винятку (``document_id``, ``paragraph_id``). Таблицю
# переглядають по черзі через ``isinstance``, тож підклас має стояти
# раніше за свій базовий клас, якщо той колись отримає власний запис.
DOCUMENT_ERROR_RESPONSES: tuple[tuple[type[DocumentsError], int, str], ...] = (
    (
        DocumentNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Активний документ з id={document_id} не знайдено.",
    ),
    (
        DocumentNotInTrashError,
        status.HTTP_404_NOT_FOUND,
        "Документ з id={document_id} не знайдено в кошику.",
    ),
    (
        DocumentVersionNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Версію з id={version_id} не знайдено в документі {document_id}.",
    ),
    (
        ParagraphNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Абзац з id={paragraph_id} не знайдено в документі {document_id}.",
    ),
    (
        DocumentLockedError,
        status.HTTP_409_CONFLICT,
        "Документ зараз редагується. Спробуйте відновити версію пізніше.",
    ),
    (
        ParagraphLockedError,
        status.HTTP_409_CONFLICT,
        "Абзац зараз редагує інший користувач. Спробуйте пізніше.",
    ),
    (
        InlineFormatsRequiredError,
        status.HTTP_409_CONFLICT,
        "Оновіть редактор і перечитайте абзац перед зміною "
        "форматованого тексту.",
    ),
    (
        IdempotencyConflictError,
        status.HTTP_409_CONFLICT,
        "Idempotency-Key вже використаний з іншою назвою документа.",
    ),
    (
        InsertPositionError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Позиція вставлення не може бути більшою за кількість абзаців.",
    ),
    (
        MovePositionError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Нова позиція має бути в межах наявних позицій абзаців.",
    ),
)


def document_error_detail(exc: DocumentsError) -> tuple[int, str]:
    """Статус і текст відповіді для доменного винятку документів.

    Тексти ті самі, що повертав ``main.py`` до винесення модуля.

    Raises:
        DocumentsError: Для винятку немає запису — передається далі й
            стає 500, а не мовчки отримує випадковий код.
    """
    for error_class, status_code, template in DOCUMENT_ERROR_RESPONSES:
        if isinstance(exc, error_class):
            return status_code, template.format_map(vars(exc))
    raise exc


def register_document_error_handlers(app: FastAPI) -> None:
    """Підключає обробник доменних винятків документів до застосунку."""

    async def handle_document_error(
        _request: Request, exc: DocumentsError
    ) -> JSONResponse:
        status_code, detail = document_error_detail(exc)
        return JSONResponse(
            status_code=status_code,
            content=ApiError(detail=detail).model_dump(),
        )

    app.add_exception_handler(DocumentsError, handle_document_error)


router = APIRouter(prefix="/api/v1", tags=["documents"])


@router.post(
    "/documents",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Створити документ",
    description=(
        "Створює документ з обмеженим доступом. Заголовок "
        "Idempotency-Key обов'язковий. "
        "Повтор із тим самим ключем і тією самою назвою повертає той "
        "самий документ "
        "зі статусом 201; повторне використання ключа з іншою назвою "
        "повертає 409."
    ),
    response_description=(
        "Створений документ або результат повтору ідемпотентного запиту."
    ),
    responses={
        status.HTTP_201_CREATED: {
            "description": (
                "Документ створено або повернено результат попереднього "
                "запиту."
            )
        },
        status.HTTP_409_CONFLICT: {
            "model": ApiError,
            "description": (
                "Ключ ідемпотентності вже використаний з іншим вмістом "
                "запиту."
            ),
            "content": {
                "application/json": {
                    "example": {
                        "detail": (
                            "Idempotency-Key вже використаний з іншою "
                            "назвою документа."
                        )
                    }
                }
            },
        },
        **COMMON_ERROR_RESPONSES,
    },
)
def create_document(
    service: Documents,
    idempotency_key: Annotated[
        str,
        Header(
            alias="Idempotency-Key",
            min_length=1,
            max_length=128,
            description=(
                "Унікальний ключ для безпечного повтору запиту створення."
            ),
            examples=["create-document-request-001"],
        ),
    ],
    user: CurrentUser,
    payload: DocumentCreate | None = None,
) -> DocumentResponse:
    title = payload.title if payload else None
    outcome = service.create(user.id, idempotency_key, title)
    if not outcome.created:
        metrics.IDEMPOTENT_REPLAYS.inc()
    return document_response(outcome.document)


@router.get(
    "/documents",
    response_model=DocumentsResponse,
    summary="Отримати список активних документів",
    description=(
        "Повертає сторінку активних документів; документи з кошика не "
        "включаються."
    ),
    response_description="Документи та метадані пагінації.",
    responses={
        status.HTTP_200_OK: {"description": "Список документів отримано."},
        **COMMON_ERROR_RESPONSES,
    },
)
def list_documents(
    service: Documents,
    user: CurrentUser,
    limit: Annotated[
        int,
        Query(
            ge=1,
            le=100,
            description="Максимальна кількість документів у відповіді.",
            examples=[20],
        ),
    ] = 20,
    offset: Annotated[
        int,
        Query(
            ge=0,
            description=(
                "Кількість активних документів, які потрібно пропустити."
            ),
            examples=[0],
        ),
    ] = 0,
) -> DocumentsResponse:
    page = service.list_active(user.id, limit, offset)
    return DocumentsResponse(
        documents=[document_response(item) for item in page.items],
        pagination=pagination_info(limit, offset, page.total),
    )


@router.get(
    "/documents/trash",
    response_model=TrashResponse,
    summary="Отримати кошик",
    description=(
        "Повертає сторінку демонстраційних документів, переміщених до "
        "кошика."
    ),
    response_description="Документи кошика та метадані пагінації.",
    responses={
        status.HTTP_200_OK: {"description": "Кошик отримано."},
        **COMMON_ERROR_RESPONSES,
    },
)
def list_trash(
    service: Documents,
    user: CurrentUser,
    limit: Annotated[
        int,
        Query(
            ge=1,
            le=100,
            description="Максимальна кількість документів у відповіді.",
            examples=[20],
        ),
    ] = 20,
    offset: Annotated[
        int,
        Query(
            ge=0,
            description=(
                "Кількість документів кошика, які потрібно пропустити."
            ),
            examples=[0],
        ),
    ] = 0,
) -> TrashResponse:
    page = service.list_trash(user.id, limit, offset)
    return TrashResponse(
        documents=[document_response(item) for item in page.items],
        pagination=pagination_info(limit, offset, page.total),
    )


@router.get(
    "/documents/{document_id}",
    response_model=DocumentDetailResponse,
    summary="Отримати документ",
    description="Повертає активний документ за його ідентифікатором.",
    response_description="Знайдений документ.",
    responses={
        status.HTTP_200_OK: {"description": "Документ отримано."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def read_document(
    service: Documents,
    access: Access,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> DocumentDetailResponse:
    document = service.get(user.id, document_id)
    owner = access.document_owner(document_id)
    return DocumentDetailResponse(
        **document_response(document).model_dump(),
        my_role=access.document_role(user.id, document_id),
        owner=(
            DocumentOwnerResponse(id=owner.id, name=owner.name)
            if owner is not None
            else None
        ),
    )


@router.get(
    "/documents/{document_id}/versions",
    response_model=DocumentVersionsResponse,
    summary="Отримати історію версій документа",
    description=(
        "Повертає сторінку знімків активного документа, від найновішого "
        "до найстарішого. Перегляд доступний усім учасникам документа з "
        "правом VIEW."
    ),
    response_description="Метадані версій та пагінація.",
    responses={
        status.HTTP_200_OK: {
            "description": "Історію версій отримано.",
            "content": {"application/json": {"example": VERSION_LIST_EXAMPLE}},
        },
        **VERSION_ERROR_RESPONSES,
    },
)
def list_document_versions(
    service: Documents,
    iam: Iam,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
    limit: Annotated[
        int,
        Query(
            ge=1,
            le=100,
            description="Максимальна кількість версій у відповіді.",
            examples=[20],
        ),
    ] = 20,
    offset: Annotated[
        int,
        Query(
            ge=0,
            description="Кількість новіших версій, які потрібно пропустити.",
            examples=[0],
        ),
    ] = 0,
) -> DocumentVersionsResponse:
    page = service.list_versions(user.id, document_id, limit, offset)
    return DocumentVersionsResponse(
        versions=[version_summary_response(iam, item) for item in page.items],
        pagination=pagination_info(limit, offset, page.total),
    )


@router.get(
    "/documents/{document_id}/versions/{version_id}",
    response_model=DocumentVersionResponse,
    summary="Переглянути версію документа",
    description=(
        "Повертає повний вміст вибраного знімка лише для читання. Версія "
        "має належати вказаному активному документу; потрібне право VIEW."
    ),
    response_description="Метадані й абзаци знімка.",
    responses={
        status.HTTP_200_OK: {
            "description": "Версію отримано.",
            "content": {
                "application/json": {"example": VERSION_PREVIEW_EXAMPLE}
            },
        },
        **VERSION_ERROR_RESPONSES,
    },
)
def read_document_version(
    service: Documents,
    iam: Iam,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    version_id: Annotated[
        int, Path(gt=0, description="Додатний ідентифікатор версії.")
    ],
    user: CurrentUser,
) -> DocumentVersionResponse:
    version = service.get_version(user.id, document_id, version_id)
    return DocumentVersionResponse(
        **version_summary_response(iam, version).model_dump(),
        paragraphs=[
            version_paragraph_response(item) for item in version.paragraphs
        ],
    )


@router.post(
    "/documents/{document_id}/versions/{version_id}/restore",
    response_model=DocumentVersionRestoreResponse,
    summary="Відновити версію документа",
    description=(
        "Замінює абзаци активного документа вибраним знімком. Доступно "
        "власнику й редакторам із правом EDIT. Операція атомарна: перед "
        "заміною створюється знімок поточного стану, після заміни — новий "
        "знімок відновленого стану. Поки триває відновлення, нові "
        "блокування й зміни абзаців не приймаються. Якщо документ уже має "
        "активне блокування або зміну, повертається 409 без зміни документа "
        "чи історії."
    ),
    response_description="Ідентифікатори джерельної та створеної версії.",
    responses={
        status.HTTP_200_OK: {
            "description": "Версію документа відновлено.",
            "content": {
                "application/json": {"example": VERSION_RESTORE_EXAMPLE}
            },
        },
        status.HTTP_409_CONFLICT: {
            "model": ApiError,
            "description": (
                "Документ редагується або має блокування; змін не застосовано."
            ),
        },
        **VERSION_ERROR_RESPONSES,
    },
)
def restore_document_version(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    version_id: Annotated[
        int, Path(gt=0, description="Додатний ідентифікатор версії.")
    ],
    user: CurrentUser,
) -> DocumentVersionRestoreResponse:
    restored = service.restore_version(user.id, document_id, version_id)
    return DocumentVersionRestoreResponse(
        restored_from_version_id=version_id,
        new_version_id=restored.id,
        created_at=restored.created_at,
    )


@router.put(
    "/documents/{document_id}",
    response_model=DocumentResponse,
    summary="Перейменувати документ",
    description=(
        "Замінює назву активного документа. Довжина назви — від 1 до "
        "100 символів."
    ),
    response_description="Оновлений документ.",
    responses={
        status.HTTP_200_OK: {"description": "Документ перейменовано."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def update_document(
    service: Documents,
    payload: DocumentUpdate,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> DocumentResponse:
    document = service.rename(user.id, document_id, payload.title)
    return document_response(document)


@router.delete(
    "/documents/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Перемістити документ до кошика",
    description=(
        "М'яко видаляє активний документ: він зникає зі списку, "
        "але його можна відновити."
    ),
    response_description=(
        "Документ переміщено до кошика; відповідь не містить тіла."
    ),
    responses={
        status.HTTP_204_NO_CONTENT: {
            "description": "Документ переміщено до кошика."
        },
        **RESOURCE_ERROR_RESPONSES,
    },
)
def move_document_to_trash(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> None:
    service.move_to_trash(user.id, document_id)


@router.post(
    "/documents/{document_id}/restore",
    response_model=DocumentResponse,
    summary="Відновити документ із кошика",
    description=(
        "Повертає документ із кошика до активного списку без зміни "
        "назви та вмісту."
    ),
    response_description="Відновлений документ.",
    responses={
        status.HTTP_200_OK: {"description": "Документ відновлено."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def restore_document(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> DocumentResponse:
    return document_response(service.restore(user.id, document_id))


@router.get(
    "/documents/{document_id}/paragraphs",
    response_model=ParagraphsResponse,
    summary="Отримати абзаци документа",
    description=(
        "Повертає всі абзаци активного документа в порядку їх відображення."
    ),
    response_description="Абзаци документа.",
    responses={
        status.HTTP_200_OK: {"description": "Абзаци отримано."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def list_paragraphs(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> ParagraphsResponse:
    paragraphs = service.list_paragraphs(user.id, document_id)
    return ParagraphsResponse(
        paragraphs=[paragraph_response(item) for item in paragraphs]
    )


@router.post(
    "/documents/{document_id}/paragraphs",
    response_model=ParagraphResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Додати абзац до документа",
    description=(
        "Додає абзац у кінець документа або вставляє його у вказану "
        "нульову позицію."
    ),
    response_description="Створений абзац.",
    responses={
        status.HTTP_201_CREATED: {"description": "Абзац створено."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def create_paragraph(
    service: Documents,
    payload: ParagraphCreate,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    user: CurrentUser,
) -> ParagraphResponse:
    paragraph = service.add_paragraph(
        user.id,
        document_id,
        payload.content,
        payload.position,
        ParagraphFormat(payload.format_type),
        _domain_inline_formats(payload.inline_formats),
    )
    return paragraph_response(paragraph)


@router.get(
    "/documents/{document_id}/paragraphs/{paragraph_id}",
    response_model=ParagraphResponse,
    summary="Отримати абзац",
    description="Повертає абзац документа за його ідентифікатором.",
    response_description="Знайдений абзац.",
    responses={
        status.HTTP_200_OK: {"description": "Абзац отримано."},
        **RESOURCE_ERROR_RESPONSES,
    },
)
def read_paragraph(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    paragraph_id: Annotated[int, PARAGRAPH_PATH_ID],
    user: CurrentUser,
) -> ParagraphResponse:
    paragraph = service.get_paragraph(user.id, document_id, paragraph_id)
    return paragraph_response(paragraph)


@router.patch(
    "/documents/{document_id}/paragraphs/{paragraph_id}",
    response_model=ParagraphResponse,
    summary="Частково оновити абзац",
    description="Змінює лише передані поля абзацу: вміст та/або позицію.",
    response_description="Оновлений абзац.",
    responses={
        status.HTTP_200_OK: {"description": "Абзац оновлено."},
        status.HTTP_409_CONFLICT: {
            "model": ApiError,
            "description": "Абзац зараз редагує інший користувач.",
            "content": {
                "application/json": {
                    "example": {
                        "detail": (
                            "Абзац зараз редагує інший користувач. "
                            "Спробуйте пізніше."
                        )
                    }
                }
            },
        },
        **RESOURCE_ERROR_RESPONSES,
    },
)
def update_paragraph(
    service: Documents,
    payload: ParagraphUpdate,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    paragraph_id: Annotated[int, PARAGRAPH_PATH_ID],
    user: CurrentUser,
) -> ParagraphResponse:
    paragraph = service.update_paragraph(
        user.id,
        document_id,
        paragraph_id,
        payload.content,
        payload.position,
        (
            None
            if payload.format_type is None
            else ParagraphFormat(payload.format_type)
        ),
        (
            None
            if payload.inline_formats is None
            else _domain_inline_formats(payload.inline_formats)
        ),
    )
    return paragraph_response(paragraph)


@router.delete(
    "/documents/{document_id}/paragraphs/{paragraph_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Видалити абзац",
    description=(
        "Видаляє абзац та оновлює позиції абзаців, що йдуть після нього."
    ),
    response_description="Абзац видалено; відповідь не містить тіла.",
    responses={
        status.HTTP_204_NO_CONTENT: {"description": "Абзац видалено."},
        status.HTTP_409_CONFLICT: {
            "model": ApiError,
            "description": "Абзац зараз редагує інший користувач.",
            "content": {
                "application/json": {
                    "example": {
                        "detail": (
                            "Абзац зараз редагує інший користувач. "
                            "Спробуйте пізніше."
                        )
                    }
                }
            },
        },
        **RESOURCE_ERROR_RESPONSES,
    },
)
def delete_paragraph(
    service: Documents,
    document_id: Annotated[int, DOCUMENT_PATH_ID],
    paragraph_id: Annotated[int, PARAGRAPH_PATH_ID],
    user: CurrentUser,
) -> None:
    service.delete_paragraph(user.id, document_id, paragraph_id)


# Moved from main.py by Claude. Reviewed by Kozynska Anastasia
