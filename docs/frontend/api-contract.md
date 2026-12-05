# Контракт фронтенду NoteLy з наявним API



## Джерела

- [Figma: Notely](https://www.figma.com/design/Gcdbaa6mqlMJVxeLowEKmd/Notely?node-id=3-2&m=dev), модулі `01 — Дизайн-система`, `02 — Автентифікація`, `03 — Робочий простір`, `04 — Документ`. Модулі 05–07 не аналізувалися.
- `src/api/auth/routes.py`, `src/api/auth/schemas.py`, `src/api/auth/errors.py`
- `src/api/documents.py`, `src/api/access.py`, `src/api/search.py`, `src/api/security.py`, `src/api/common.py`
- `src/api/calendar.py`, `docs/api/openapi-generated.yaml`
- `src/documents/service.py`
- `docs/requirements/requirements.md`
- `docs/architecture/high-level-design.md`
- `docs/architecture/data-model.md`

Для помилок нижче API повертає JSON-об’єкт із полем detail (ApiError). Захищені маршрути авторизуються через заголовок Authorization зі схемою Bearer і токеном доступу. Список можливих помилок описує контракт маршруту; помилки інфраструктури не оголошені як окремі API-відповіді.

## Екрани та дії

| Екран | Дія | Метод + URL | Тіло запиту / заголовки | Успішна відповідь | Можливі помилки (статус + формат) |
|---|---|---|---|---|---|
| Вхід | Увійти | `POST /api/v1/auth/login` | `{"email":"...","password":"..."}` | `200`: `{"access_token":"...","token_type":"bearer","expires_at":"...","user":{"id":"...","email":"...","name":"...","created_at":"..."}}` | `401 {"detail":"Невірний email або пароль"}`; `423 {"detail":"..."}` і `Retry-After`; `422 {"detail":"Некоректні вхідні дані."}` |
| Реєстрація | Створити обліковий запис | `POST /api/v1/auth/register` | `{"email":"...","name":"...","password":"..."}` | `201`: та сама форма `AuthResponse`, що й для входу | `409 {"detail":"Користувач із таким email уже зареєстрований."}`; `422 {"detail":"..."}` (зокрема короткий пароль, невалідний email або ім'я) |
| Вхід / реєстрація | Дізнатися поточну сесію | `GET /api/v1/auth/me` | Без тіла | `200`: `{"id":"...","email":"...","name":"...","created_at":"..."}` | `401 {"detail":"Потрібна автентифікація."}` |
| Вхід / робочий простір | Вийти | `POST /api/v1/auth/logout` | Без тіла | `204`, без тіла | `401 {"detail":"Потрібна автентифікація."}` |
| Розблокування акаунта | Перейти за посиланням розблокування | `POST /api/v1/auth/unlock` | `{"token":"..."}` | `204`, без тіла | `400 {"detail":"Посилання для розблокування недійсне або застаріле."}`; `422 {"detail":"Некоректні вхідні дані."}` |
| Робочий простір | Завантажити активні документи | `GET /api/v1/documents?limit=20&offset=0` | Без тіла; `limit` 1–100, `offset` ≥ 0 | `200`: `{"documents":[{"id":1,"title":"...","access_mode":"restricted|link","created_at":"...","updated_at":"...","deleted_at":null}],"pagination":{"limit":20,"offset":0,"total":0,"has_more":false}}` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Робочий простір | Створити документ | `POST /api/v1/documents` | Необов'язкове тіло `{"title":"..."}`; обов'язковий `Idempotency-Key` (1–128 символів) | `201`: `DocumentResponse` (`id`, `title`, `access_mode`, `created_at`, `updated_at`, `deleted_at`) | `401`, `403`, `409 {"detail":"Idempotency-Key вже використаний з іншою назвою документа."}`, `422`; форма `{"detail":"..."}` |
| Робочий простір / документ | Перейменувати документ | `PUT /api/v1/documents/{document_id}` | `{"title":"..."}`; після обрізання пробілів 1–100 символів | `200`: оновлений `DocumentResponse` | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Робочий простір | Перемістити документ до кошика | `DELETE /api/v1/documents/{document_id}` | Без тіла | `204`, без тіла | `401`, `403`, `404`; форма `{"detail":"..."}` |
| Кошик | Завантажити документи в кошику | `GET /api/v1/documents/trash?limit=20&offset=0` | Без тіла; `limit` 1–100, `offset` ≥ 0 | `200`: `{"documents":[DocumentResponse,...],"pagination":{"limit":20,"offset":0,"total":0,"has_more":false}}` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Кошик | Відновити документ | `POST /api/v1/documents/{document_id}/restore` | Без тіла | `200`: відновлений `DocumentResponse` | `401`, `403`, `404` (не знайдено або не в кошику), `422`; форма `{"detail":"..."}` |
| Робочий простір / документ | Пошук доступних документів | `GET /api/v1/search?q={query}` | Query-параметр `q`, 2–10 000 символів | `200`: масив `{"doc_id":1,"title":"...","snippet":"..."}` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Документ | Завантажити документ | `GET /api/v1/documents/{document_id}` | Без тіла | `200`: `DocumentResponse` | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Документ | Завантажити абзаци в порядку відображення | `GET /api/v1/documents/{document_id}/paragraphs` | Без тіла | `200`: `{"paragraphs":[{"id":1,"document_id":1,"position":0,"content":"...","format_type":"normal","inline_formats":[]}]}` | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Документ / історія | Переглянути список версій | `GET /api/v1/documents/{document_id}/versions?limit=20&offset=0` | Без тіла; `limit` 1–100, `offset` ≥ 0 | `200`: `{"versions":[{"id":1,"created_at":"...","author":{"id":"...","name":"Олена"},"paragraph_count":2}],"pagination":{"limit":20,"offset":0,"total":1,"has_more":false}}` | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Документ / історія | Переглянути знімок версії | `GET /api/v1/documents/{document_id}/versions/{version_id}` | Без тіла | `200`: метадані версії та `paragraphs` зі `position`, `content`, `format_type` і `inline_formats` | `401`, `403`, `404` (версію не знайдено в документі), `422`; форма `{"detail":"..."}` |
| Документ / історія | Відновити знімок версії | `POST /api/v1/documents/{document_id}/versions/{version_id}/restore` | Без тіла; потрібне право `EDIT`, документ має бути активним і без блокувань | `200`: `{"restored_from_version_id":1,"new_version_id":3,"created_at":"..."}`; замінює абзаци вмістом вибраного знімка | `401`, `403`, `404`, `409` (документ редагується), `422`; форма `{"detail":"..."}` |
| Документ | Додати абзац | `POST /api/v1/documents/{document_id}/paragraphs` | `{"content":"...","position":0,"inline_formats":[{"start":0,"end":3,"mark":"bold"}]}`; позиція й діапазони необов'язкові, текст до 10 000 символів | `201`: `ParagraphResponse` (`id`, `document_id`, `position`, `content`, `format_type`, `inline_formats`) | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Документ | Завантажити один абзац | `GET /api/v1/documents/{document_id}/paragraphs/{paragraph_id}` | Без тіла | `200`: `ParagraphResponse` (`id`, `document_id`, `position`, `content`, `format_type`, `inline_formats`) | `401`, `403`, `404`, `422`; форма `{"detail":"..."}` |
| Документ | Оновити текст, тип, діапазони або позицію абзацу | `PATCH /api/v1/documents/{document_id}/paragraphs/{paragraph_id}` | Одне або більше полів: `content`, `format_type`, `inline_formats`, `position`; пропущені поля лишаються без змін; якщо змінюється текст уже форматованого абзацу, `inline_formats` обов'язкове | `200`: оновлений `ParagraphResponse` | `401`, `403`, `404`, `409` (чуже блокування або застарілі діапазони), `422`; форма `{"detail":"..."}` |
| Документ | Видалити абзац | `DELETE /api/v1/documents/{document_id}/paragraphs/{paragraph_id}` | Без тіла | `204`, без тіла | `401`, `403`, `404`; форма `{"detail":"..."}` |
| Документ / доступ | Переглянути учасників і ролі (лише Owner) | `GET /api/v1/documents/{document_id}/access` | Без тіла | `200`: `{"members":[{"user_id":"...","email":"...","name":"...","role":"owner|editor|guest"}]}` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Документ / доступ | Надати зареєстрованому або незареєстрованому користувачу доступ (лише Owner) | `PUT /api/v1/documents/{document_id}/access` | `{"email":"...","role":"editor|guest"}` | `200`: зареєстрований — `MemberResponse`; незареєстрований — `{"status":"invitation_sent","email":"...","document_id":1,"role":"editor|guest"}` | `401`, `403`, `409` (зміна ролі Owner), `422`; форма `{"detail":"..."}` |
| Документ / доступ | Змінити режим доступу (лише Owner) | `PUT /api/v1/documents/{document_id}/access/mode` | `{"mode":"restricted|link"}` | `200`: `{"mode":"restricted|link"}` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Документ / доступ | Забрати доступ учасника (лише Owner) | `DELETE /api/v1/documents/{document_id}/access/{user_id}` | Без тіла | `204`, без тіла | `401`, `403`, `409` (не можна забрати роль Owner), `422`; форма `{"detail":"..."}` |
| Документ / доступ | Надіслати запит на доступ або роль Editor | `POST /api/v1/documents/{document_id}/access/requests` | Без тіла — запит на доступ; `{"request_type":"role"}` — запит Guest на Editor | `201`: `AccessRequestResponse` (`id`, `document_id`, `requester_id`, `request_type:"access|role"`, `requested_role:null|"editor"`, `status:"pending"`, `created_at`, `resolved_at:null`) | `401`, `403`, `409` (запит того самого типу вже очікує або роль не потрібна), `422`; форма `{"detail":"..."}` |
| Документ / доступ | Переглянути власні запити доступу | `GET /api/v1/documents/{document_id}/access/requests/mine` | Без тіла | `200`: `{"requests":[AccessRequestResponse,...]}`; `request_type:"access|role"`, `requested_role:"editor"|null`, `status:"pending|approved|rejected"` | `401`, `422`; форма `{"detail":"..."}` |
| Документ / доступ | Переглянути запити на доступ (лише Owner) | `GET /api/v1/documents/{document_id}/access/requests` | Без тіла | `200`: `{"requests":[OwnerAccessRequestResponse,...]}`; лише запити зі `status:"pending"`, поля `request_type:"access|role"`, `requested_role:"editor"|null`, `requester_name`, `requester_email` | `401`, `403`, `422`; форма `{"detail":"..."}` |
| Документ / доступ | Підтвердити запит (лише Owner) | `POST /api/v1/documents/{document_id}/access/requests/{request_id}/approve` | Без тіла | `200`: оновлений `AccessRequestResponse`, `status:"approved"` | `401`, `403`, `404`, `409` (запит уже розглянуто), `422`; форма `{"detail":"..."}` |
| Документ / доступ | Відхилити запит (лише Owner) | `POST /api/v1/documents/{document_id}/access/requests/{request_id}/reject` | Без тіла | `200`: оновлений `AccessRequestResponse`, `status:"rejected"` | `401`, `403`, `404`, `409` (запит уже розглянуто), `422`; форма `{"detail":"..."}` |

### Спільні примітки щодо помилок

- Відповідь валідації `422` у застосунку має вигляд `{"detail":"Некоректні вхідні дані."}` або повідомлення доменного правила. Масив помилок із прив'язкою до окремих полів API не повертає.
- `503`, тайм-аут і мережевий збій не описані як відповіді цих маршрутів; клієнт може окремо обробляти фактичний HTTP `503`, тайм-аут або відсутність з'єднання, але не повинен вважати їх задекларованими API-кодами.
- `GET /api/v1/documents/trash` фільтрує список за правом `TRASH`, тому для користувача без цього права може повернути порожню сторінку, а не відмову `403`. Операція відновлення перевіряє право й може повернути `403`.
- Успішні й помилкові JSON-відповіді наведені за Pydantic-моделями, обробниками помилок і деклараціями маршрутів. `204` не має тіла.
- `inline_formats` містить окремі напіввідкриті діапазони `[start, end)` у Unicode-кодових точках plain-text `content`; `mark` обмежено значеннями `bold` та `italic`. `content` лишається звичайним текстом, а форматування не збільшує ліміт 10 000 символів і не потрапляє до пошукового тексту. Застарілий PATCH зі зміною тексту без діапазонів у вже форматованому абзаці відхиляється зі статусом `409`.
- Поточна роль користувача доступна через список учасників тільки власнику документа. Для Editor і Guest endpoint списку ролей повертає однаковий `403`; `DocumentResponse` не містить ролі. У frontend невідому роль трактуємо як режим читання (редагування, переміщення в кошик і керування порядком вимкнені), щоб не показувати непідтверджені дозволи. Це також означає, що Editor не може редагувати через поточний frontend до появи endpoint власної ролі.

## Календар

Усі маршрути нижче потребують Bearer-токен. Помилки повертаються як `{"detail":"..."}`; коди, заявлені в OpenAPI, наведені в таблиці.

| Метод | Маршрут | Тіло запиту / параметри | Успішна відповідь | Помилки |
|---|---|---|---|---|
| `GET` | `/api/v1/calendar/events` | Query: обов'язкові `start_at` і `end_at` у форматі ISO 8601 з часовим поясом; без тіла | `200`: масив `EventResponse` | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/calendar/events` | `{"title":"...","start_at":"...","end_at":"..."}`; дати мають містити часовий пояс, завершення — бути пізніше за початок | `201`: `EventResponse` | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/calendar/events/{event_id}` | Без тіла; додатний `event_id` | `200`: `EventResponse` | `401`, `403`, `404`, `422` |
| `PATCH` | `/api/v1/calendar/events/{event_id}` | Одне або більше полів: `{"title":"...","start_at":"...","end_at":"..."}` | `200`: оновлений `EventResponse` | `401`, `403`, `404`, `422` |
| `DELETE` | `/api/v1/calendar/events/{event_id}` | Без тіла | `204`, без тіла | `401`, `403`, `404`, `422` |
| `GET` | `/api/v1/calendar/events/{event_id}/participants` | Без тіла | `200`: масив `{"user_id":"...","name":"...","email":"..."}` | `401`, `403`, `404`, `422` |
| `PUT` | `/api/v1/calendar/events/{event_id}/participants` | `{"email":"повний email"}` | `204`, без тіла | `401`, `403`, `404`, `422` |
| `DELETE` | `/api/v1/calendar/events/{event_id}/participants/me` | Без тіла | `204`, без тіла | `401`, `403`, `404`, `422` |
| `DELETE` | `/api/v1/calendar/events/{event_id}/participants/{participant_id}` | Без тіла; `participant_id` — UUID | `204`, без тіла | `401`, `403`, `404`, `422` |
| `PUT` | `/api/v1/calendar/events/{event_id}/document` | `{"document_id":1}` | `200`: оновлений `EventResponse` | `401`, `403`, `404`, `422` |
| `DELETE` | `/api/v1/calendar/events/{event_id}/document` | Без тіла | `200`: оновлений `EventResponse` | `401`, `403`, `404`, `422` |

`EventResponse` містить `id`, `creator_id`, `creator_name`, `creator_email`, `title`, `start_at`, `end_at`, `document_id`, `created_at` і `updated_at`. `creator_name` та `creator_email` — ім'я й email автора; значення можуть бути `null`, якщо обліковий запис автора не знайдено.

Редагувати або видаляти подію, керувати її учасниками й прив'язаним документом може лише автор події (`creator_id`). Учасник може переглядати подію та вийти з неї через маршрут `/participants/me`; він не може змінювати або видаляти подію чи керувати іншими учасниками або документом.

`GET /api/v1/calendar/events/{event_id}/participants` повертає масив `[{ "user_id": "...", "name": "...", "email": "..." }]`. Автор події до цього списку не входить: його профільні дані містяться у `creator_name` та `creator_email`.

Пошуку користувачів для підказок email API не має. Автор додає учасника лише за повною email-адресою через `PUT .../participants`; якщо адреса не зареєстрована, API повертає `404`.

Створення події з додатковими учасниками й документом виконується послідовно кількома запитами: спочатку `POST /api/v1/calendar/events`, потім окремий `PUT .../participants` для кожного email, а насамкінець — за наявності вибраного документа — `PUT .../document`. Додаткові учасники та документ не входять до тіла `POST`. Якщо створення події не вдалося, діалог лишається відкритим із введеними даними для повторної спроби. Якщо подію вже створено, але один із наступних запитів не вдався, подія не видаляється: frontend продовжує інші запити, оновлює календар і показує, який email не вдалося додати (зокрема, `404` означає, що користувача не знайдено) та/або який документ не вдалося прив’язати.

## Відкладені або не підключені функції

У модулях 02–04 ці пункти або не мають відповідних API-маршрутів, або їхній UI ще не входить до реалізованого сценарію. Елементи не повинні надсилати непідтримувані запити чи створювати враження, що дія успішно виконана. Наявні API-сценарії, які входять до реалізованого сценарію, описані в таблиці вище.

1. **Остаточне видалення документа.** API підтримує лише переміщення в кошик через `DELETE /api/v1/documents/{document_id}`; остаточне видалення виконує планувальник через 30 днів. Кнопка «Видалити назавжди» лишається неактивною.
2. **Справжня пошта.** `LoggingEmailSender` зберігає листи в журналі/повідомленнях журналу замість SMTP-доставки. FR-005, FR-007 та I-19 розглядають реальну пошту як свідоме обмеження поточної версії.
3. **Жирний і курсив усередині абзацу (FR-033).** Повну інтерактивну поведінку не включено в поточну здачу; рішення й причину описано в [ADR-004](../architecture/decisions/ADR-004-paragraph-format-storage.md).
4. **Польові помилки відповіді.** API повертає `{"detail":"..."}`, а не структурований список помилок за полями. Frontend перевіряє відомі обмеження локально й показує загальну помилку для довільного `422`.
5. **503 і помилки мережі.** Ці коди не оголошені як відповідь окремих маршрутів у поточному OpenAPI.
6. **Порівняння версій.** Історія версій підтримує список, перегляд і відновлення, але порівняння двох знімків окремим інтерфейсом не реалізовано.

## Умови підключення відкладених функцій

Коли бекенд реалізує будь-яку відкладену функцію або відповідний UI буде доданий до обсягу роботи, оновити таблицю контракту за фактичним OpenAPI та підключати лише підтверджені сценарії. Не створювати клієнтський endpoint, тіло запиту, формат вмісту чи успішний стан наперед.

p.s. File was created by Copilot and reviewed by Olha Bidochka