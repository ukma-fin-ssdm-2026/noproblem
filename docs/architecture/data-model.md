# Модель даних NoteLy
## 1. Обрана модель
Для NoteLy використано ER-модель, оскільки дані системи мають реляційну структуру та зберігаються у базі даних.

**Модель покриває дані для таких ключових функцій:**
1. Реєстрація, автентифікація та блокування акаунтів (FR-001–FR-007).
2. Створення та керування документами (FR-008–FR-017).
3. Кошик та відновлення документів (FR-018–FR-023).
4. Автозбереження та історія версій (FR-027–FR-032).
5. Розмежування доступу та ролей (FR-040–FR-057).
6. Пошук документів (FR-058–FR-062).
7. Календар і події (FR-063–FR-073).

**[Діаграма](./uml/data-model.puml)**

## 2. Сутності та атрибути
**User**
* id — PK
* email — персональні дані
* password_hash — чутливі дані
* name — персональні дані
* created_at
* failed_login_attempts
* locked_until

**sessions (Session)**
* id — PK
* user_id — FK → User
* token_hash — унікальний хеш токена; чутливі дані
* created_at
* last_seen_at
* expires_at

**unlock_tokens (UnlockToken)**
* token_hash — PK; хеш токена розблокування, чутливі дані
* user_id — FK → User
* expires_at

**pending_invitations (PendingInvitation)**
* email — нормалізований email запрошеного, частина складеного PK
* document_id — частина складеного PK; очікуваний документ
* role — `editor` або `guest`
* created_at

**Document**
* id — PK
* title
* access_mode
* deleted_at
* created_at
* updated_at

Власник документа не є окремим стовпцем: він записується в
`DocumentAccess` з роллю `owner` (джерело правді IAM).

**idempotency_keys (IdempotencyKey)**
* user_id — ідентифікатор користувача (у цій таблиці без FK), частина складеного PK
* key — ключ ідемпотентності, частина складеного PK
* requested_title — назва з початкового запиту
* document_id — FK → Document
* created_at

**Paragraph**
* id — PK
* document_id — FK → Document
* position — порядок абзацу в документі
* content — plain-text абзацу; чутливі дані
* format_type — тип блокового форматування: `normal`, `h1`, `bullet`,
  `ordered` або `quote`; за замовчуванням `normal`
* inline_formats — JSONB-масив діапазонів `bold`/`italic`, окремий від
  `content`; межі `[start, end)` рахуються в Unicode-кодових точках

**DocumentAccess**
* id — PK
* document_id — FK → Document
* user_id — FK → User
* role
* created_at

**AccessRequest**
* id — PK
* document_id — ідентифікатор Document; фізичний FK буде додано після перенесення документів у PostgreSQL
* requester_id — FK → User
* request_type — `access` або `role`
* requested_role — `editor` для запиту типу `role`, інакше `null`
* status — `pending`, `approved` або `rejected`
* created_at
* resolved_at — час розгляду; `null`, доки запит очікує
  
**DocumentVersion**
* id — PK
* document_id — FK → Document
* author_id — FK → User
* paragraphs — JSONB-масив знімків абзаців із полями `position`, `content`,
  `format_type` та `inline_formats`; чутливі дані
* created_at

Знімок створюється після редагування, якщо минуло щонайменше 5 хвилин
від попереднього або змінився автор (FR-030).
  
**CalendarEvent**
* id — PK
* creator_id — FK → User
* document_id — FK → Document
* title
* start_time
* end_time
* created_at
  
**EventParticipant**
* id — PK
* event_id — FK → CalendarEvent
* user_id — FK → User
* created_at

## 3. Зв'язки та кардинальність
* User 1 — N Document — користувач є власником документів.
* User 1 — N Session — користувач має сесії входу.
* User 1 — N UnlockToken — користувачу можуть видаватися токени розблокування.
* Document 1 — N Paragraph — документ складається з упорядкованих абзаців.
* Document 1 — N IdempotencyKey — ключ ідемпотентності зберігає зв'язок із створеним документом.
* User 1 — N DocumentAccess — користувач може мати доступ до багатьох документів.
* Document 1 — N DocumentAccess — документ може мати доступ для багатьох користувачів.
* Document 1 — N AccessRequest — документ може мати багато запитів на доступ.
* User 1 — N AccessRequest — користувач може створювати запити на доступ.
* Document 1 — N DocumentVersion — документ має історію версій.
* Document 1 — N PendingInvitation — документ може мати очікувані запрошення за email.
* User 1 — N CalendarEvent — користувач створює події.
* Document 0..1 — N CalendarEvent — документ може бути прив'язаний до подій.
* CalendarEvent 1 — N EventParticipant — подія має учасників.
* User 1 — N EventParticipant — користувач може бути учасником багатьох подій.
## 4. Персональні та чутливі дані
**Персональні:**
* User.email
* User.name

**Чутливі:**
* User.password_hash
* Session.token_hash
* UnlockToken.token_hash
* PendingInvitation.email
* Paragraph.content
* DocumentVersion.paragraphs
* дані про права доступу та участь користувачів у документах і подіях.

**PS: This document was made with Gemini and ChatGPT's assistance and reviewed by Daria Karnauh and Olha Marushchenko**