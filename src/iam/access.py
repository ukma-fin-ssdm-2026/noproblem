"""Доступ до документів: ролі та режими (FR-040–FR-045, FR-052, FR-057).

``AuthService`` відповідає на питання «хто ти?», а ``AccessService`` — на
питання «що тобі можна з цим документом?». Інші компоненти (документи,
у майбутньому Collab, Search, Calendar) викликають ``check`` перед
кожною операцією (інтерфейси I-09, I-11–I-13).

Запити на зміну ролі для Guest реалізуються окремо (FR-053–FR-056).
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from uuid import UUID, uuid4

from src.documents.models import AccessMode, Document
from src.documents.ports import DocumentRepository

from src.iam.errors import (
    AccessDeniedError,
    AccessRequestNotNeededError,
    OwnerAccessChangeError,
    UserNotFoundError,
)
from src.iam.models import (
    AccessRequest,
    AccessRequestStatus,
    AccessRequestType,
    Action,
    DocumentAccess,
    Email,
    PendingInvitation,
    Role,
)
from src.iam.ports import AccessEvents, AccessRepository, Clock
from src.iam.service import AuthService, UserView, security_log


@dataclass(frozen=True)
class Member:
    """Учасник документа: хто і з якою роллю."""

    user: UserView
    role: Role


class AccessService:
    """Ролі в документах і перевірка прав."""

    def __init__(
        self,
        *,
        access: AccessRepository,
        auth: AuthService,
        clock: Clock,
        documents: DocumentRepository | None = None,
        events: AccessEvents | None = None,
    ):
        self._access = access
        self._auth = auth
        self._clock = clock
        self._documents = documents
        self._events = events

    def bind_documents(self, documents: DocumentRepository) -> None:
        """Підключає спільне сховище документів після складання модулів."""
        self._documents = documents

    def bind_events(self, events: AccessEvents) -> None:
        """Підключає отримувача подій про зміну доступу (Collab)."""
        self._events = events

    def _notify_access_changed(self, document_id: int, user_id: UUID) -> None:
        """Повідомляє про зміну доступу; збій отримувача не зриває дію.

        Запис у сховище на цей момент уже зроблено, тож помилка Collab
        не має перетворювати успішне відкликання доступу на 500.
        """
        if self._events is None:
            return
        try:
            self._events.access_changed(document_id, user_id)
        except Exception:
            security_log.exception(
                "access_event_failed document_id=%s user_id=%s",
                document_id,
                user_id,
            )

    def _ensure_link_guest_access(
        self, document: Document, user_id: UUID
    ) -> DocumentAccess | None:
        if document.is_trashed or document.access_mode is not AccessMode.LINK:
            return None
        return self._access.ensure(
            DocumentAccess(document.id, user_id, Role.GUEST)
        )

    # -- Перевірка прав ----------------------------------------------------

    def has_permission(
        self, user_id: UUID, document_id: int, action: Action
    ) -> bool:
        """Чи може користувач виконати дію (без запису в журнал)."""
        access = self._access.get(document_id, user_id)
        return access is not None and access.allows(action)

    def document_role(self, user_id: UUID, document_id: int) -> Role:
        """Роль користувача в документі (за умови, що VIEW у нього є)."""
        if self.has_permission(user_id, document_id, Action.MANAGE_ACCESS):
            return Role.OWNER
        if self.has_permission(user_id, document_id, Action.EDIT):
            return Role.EDITOR
        return Role.GUEST

    def document_owner(self, document_id: int) -> UserView | None:
        """Власник документа; ``None``, якщо його не знайдено.

        Права не перевіряє: викликач має вже пересвідчитися, що
        користувач бачить документ (VIEW).
        """
        for access in self._access.list_for_document(document_id):
            if access.role is Role.OWNER:
                return self._auth.get_user(access.user_id)
        return None

    def check(self, user_id: UUID, document_id: int, action: Action) -> None:
        """Пропускає дію або кидає ``AccessDeniedError`` (403).

        Кожна відмова записується в журнал безпеки (сценарій S-SEC-002).

        Raises:
            AccessDeniedError: Немає ролі, що дозволяє цю дію.
        """
        access = self._access.get(document_id, user_id)
        if access is None and self._documents is not None:
            document = self._documents.get(document_id)
            if document is not None:
                access = self._ensure_link_guest_access(document, user_id)
        if access is None or not access.allows(action):
            security_log.warning(
                "access_denied user_id=%s document_id=%s action=%s",
                user_id,
                document_id,
                action.value,
            )
            raise AccessDeniedError(
                suggest_access_request=action is Action.VIEW
            )

    def accessible_document_ids(self, user_id: UUID) -> set[int]:
        """Документи, які користувач може переглядати (для списків)."""
        return {
            access.document_id
            for access in self._access.list_for_user(user_id)
            if access.allows(Action.VIEW)
        }

    # GREEN test: Guest can see member count without listing members (FR-043)
    # Made with Copilot
    def member_count(self, user_id: UUID, document_id: int) -> int:
        """Кількість учасників документа для користувача з правом перегляду."""
        self.check(user_id, document_id, Action.VIEW)
        return len(self._access.list_for_document(document_id))

    # -- Керування доступом ------------------------------------------------

    def grant_owner(self, document_id: int, user_id: UUID) -> None:
        """Робить автора нового документа його власником (FR-008)."""
        self._access.save(DocumentAccess(document_id, user_id, Role.OWNER))

    def change_access_mode(
        self, owner_id: UUID, document_id: int, mode: AccessMode
    ) -> Document:
        """Змінює режим доступу; це може робити лише власник (FR-045)."""
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        if self._documents is None:
            raise RuntimeError("Сховище документів не підключене до IAM.")
        now = self._clock.now()
        document = self._documents.update(
            document_id,
            lambda current: replace(current, access_mode=mode, updated_at=now),
        )
        if document is None:
            raise AccessDeniedError()
        security_log.info(
            "access_mode_changed document_id=%s user_id=%s mode=%s",
            document_id,
            owner_id,
            mode.value,
        )
        return document

    def request_access(
        self, requester_id: UUID, document_id: int
    ) -> AccessRequest:
        """Надсилає власнику запит на доступ у режимі «Обмежений»."""
        return self._create_access_request(
            requester_id, document_id, AccessRequestType.ACCESS
        )

    def request_role(
        self, requester_id: UUID, document_id: int
    ) -> AccessRequest:
        """Гість надсилає власнику запит на роль Editor."""
        return self._create_access_request(
            requester_id, document_id, AccessRequestType.ROLE
        )

    def _create_access_request(
        self,
        requester_id: UUID,
        document_id: int,
        request_type: AccessRequestType,
    ) -> AccessRequest:
        if self._documents is None:
            raise RuntimeError("Сховище документів не підключене до IAM.")
        document = self._documents.get(document_id)
        if document is None or document.is_trashed:
            raise AccessDeniedError(suggest_access_request=True)
        current_access = self._access.get(document_id, requester_id)
        if request_type is AccessRequestType.ACCESS:
            if (
                current_access is not None
                or self._ensure_link_guest_access(document, requester_id)
                is not None
            ):
                raise AccessRequestNotNeededError()
        else:
            if current_access is None:
                current_access = self._ensure_link_guest_access(
                    document, requester_id
                )
            if current_access is None or current_access.role is not Role.GUEST:
                raise AccessRequestNotNeededError()
        request = AccessRequest(
            id=uuid4(),
            document_id=document_id,
            requester_id=requester_id,
            request_type=request_type,
            status=AccessRequestStatus.PENDING,
            created_at=self._clock.now(),
            requested_role=(
                Role.EDITOR if request_type is AccessRequestType.ROLE else None
            ),
        )
        return self._access.create_request(request)

    def pending_access_requests(
        self, owner_id: UUID, document_id: int
    ) -> list[AccessRequest]:
        """Повертає очікувані запити; список доступний лише Owner."""
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        return self._access.list_pending_requests(document_id)

    def requests_for_user(
        self, user_id: UUID, document_id: int
    ) -> list[AccessRequest]:
        """Стан запитів поточного користувача, включно з відмовами."""
        return self._access.list_requests_for_user(user_id, document_id)

    def review_access_request(
        self,
        owner_id: UUID,
        document_id: int,
        request_id: UUID,
        *,
        approve: bool,
    ) -> AccessRequest:
        """Підтверджує або відхиляє запит на доступ чи зміну ролі."""
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        status = (
            AccessRequestStatus.APPROVED
            if approve
            else AccessRequestStatus.REJECTED
        )
        request = self._access.resolve_request(
            document_id,
            request_id,
            owner_id,
            status,
            self._clock.now(),
        )
        security_log.info(
            "access_request_reviewed document_id=%s request_id=%s status=%s",
            document_id,
            request_id,
            status.value,
        )
        if approve:
            self._notify_access_changed(document_id, request.requester_id)
        return request

    def share(
        self, owner_id: UUID, document_id: int, email: str, role: Role
    ) -> Member:
        """Додає користувача за email або змінює його роль (FR-040, FR-043).

        Raises:
            AccessDeniedError: Діє не власник (FR-057, NFR-SEC-004).
            UserNotFoundError: Email не зареєстровано.
            OwnerAccessChangeError: Спроба змінити роль власника або
                призначити ще одного власника.
        """
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        if role is Role.OWNER:
            raise OwnerAccessChangeError()
        user = self._auth.find_user_by_email(email)
        if user is None:
            raise UserNotFoundError()
        current = self._access.get(document_id, user.id)
        if current is not None and current.role is Role.OWNER:
            raise OwnerAccessChangeError()
        self._access.save(DocumentAccess(document_id, user.id, role))
        security_log.info(
            "access_granted document_id=%s user_id=%s role=%s",
            document_id,
            user.id,
            role.value,
        )
        self._notify_access_changed(document_id, user.id)
        return Member(user=user, role=role)

    def invite(
        self, owner_id: UUID, document_id: int, email: str, role: Role
    ) -> PendingInvitation:
        """Створює запрошення для незареєстрованого email (FR-007)."""
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        if role is Role.OWNER:
            raise OwnerAccessChangeError()
        parsed_email = Email.parse(email)
        if self._auth.find_user_by_email(parsed_email.value) is not None:
            raise RuntimeError(
                "Зареєстрований користувач має використовувати share."
            )
        invitation = PendingInvitation(
            email=parsed_email,
            document_id=document_id,
            role=role,
            created_at=self._clock.now(),
        )
        security_log.info(
            "document_invitation_created document_id=%s email=%s role=%s",
            document_id,
            parsed_email.value,
            role.value,
        )
        return self._access.create_invitation(invitation)

    def consume_invitations(self, email: str, user_id: UUID) -> None:
        """Після реєстрації перетворює очікувані запрошення на доступи."""
        parsed_email = Email.parse(email)
        invitations = self._access.consume_invitations(parsed_email, user_id)
        for invitation in invitations:
            self._access.save(
                DocumentAccess(
                    document_id=invitation.document_id,
                    user_id=user_id,
                    role=invitation.role,
                )
            )
            security_log.info(
                "document_invitation_accepted "
                "document_id=%s user_id=%s role=%s",
                invitation.document_id,
                user_id,
                invitation.role.value,
            )
            self._notify_access_changed(
                invitation.document_id,
                user_id,
            )

    def revoke(self, owner_id: UUID, document_id: int, user_id: UUID) -> None:
        """Забирає доступ у користувача (FR-042).

        Raises:
            AccessDeniedError: Діє не власник.
            OwnerAccessChangeError: Спроба забрати доступ у власника.
        """
        self.check(owner_id, document_id, Action.MANAGE_ACCESS)
        current = self._access.get(document_id, user_id)
        if current is not None and current.role is Role.OWNER:
            raise OwnerAccessChangeError()
        self._access.delete(document_id, user_id)
        security_log.info(
            "access_revoked document_id=%s user_id=%s", document_id, user_id
        )
        self._notify_access_changed(document_id, user_id)

    def members(self, requester_id: UUID, document_id: int) -> list[Member]:
        """Список учасників документа; бачить лише власник."""
        self.check(requester_id, document_id, Action.MANAGE_ACCESS)
        result = []
        for access in self._access.list_for_document(document_id):
            user = self._auth.get_user(access.user_id)
            if user is not None:
                result.append(Member(user=user, role=access.role))
        return result


# File was created by Claude. Reviewed by Kozynska Anastasia
