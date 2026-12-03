# Матриця архітектурної простежуваності

## 1. Призначення

Ця матриця встановлює зв'язок між функціональними та нефункціональними вимогами системи NoteLy, архітектурними компонентами, проєктними рішеннями та способами верифікації.
## 2. Архітектурні компоненти

- **Web Client** — інтерфейс користувача, редактор документа, буфер змін та повтор збереження.
- **Gateway** — точка входу до backend (HTTP/HTTPS та WebSocket/WSS): перевірка токена та обмеження частоти запитів за IP.
- **REST API** — HTTP/HTTPS (JSON) API для основних функцій системи.
- **Collaboration** — WebSocket/WSS-компонент для спільного редагування, автозбереження, знімків версій та управління блокуванням абзаців. Lock Manager є частиною Collaboration, а не окремим архітектурним компонентом.
- **IAM** — реєстрація, автентифікація, сесії, ролі, запрошення, блокування акаунтів та контроль доступу.
- **Documents & Versions** — створення, перейменування, кошик, версії та стан документів.
- **Search** — пошук документів за назвою та вмістом.
- **Calendar & Events** — створення та керування подіями.
- **Scheduler** — фонове очищення кошика після 30 днів.
- **DB** — акаунти, сесії, ролі, документи, версії, події.
- **Email Service** — запрошення та повідомлення для розблокування.

## 3. Функціональні вимоги

| ID вимоги | Вимога | Компонент | Проєктне рішення | Верифікація |
| --- | --- | --- | --- | --- |
| FR-001 – FR-007 | Реєстрація, вхід, сесія, вихід та запрошення | Web Client, Gateway, REST API, IAM, Email Service, DB | IAM керує обліковими записами, сесіями та блокуванням; Gateway перевіряє токен; Email надсилає запрошення та посилання розблокування | Test-09, Test-10, Test-11, Test-12, Test-13, Test-45, Test-46 |
| FR-008 – FR-013 | Створення нового документа | Web Client, REST API, Documents & Versions, DB | Ідемпотентне створення (ключ від клієнта), блокування кнопки до відповіді сервера | Test-38, Test-39, Test-40, Test-41, Test-44 |
| FR-014 – FR-017 | Перейменування документа | Web Client, REST API, Documents & Versions, IAM, DB | Валідація назви; стара назва зберігається до підтвердження нової; роль перевіряється через IAM | Test-24 |
| FR-018 – FR-023 | Кошик, видалення та відновлення | Web Client, REST API, Documents & Versions, IAM, Scheduler, DB | Документ переміщується в кошик; відновлення лише для Owner (перевірка через IAM); Scheduler видаляє через 30 днів | Test-28 |
| FR-024 – FR-026 | Спільне редагування в реальному часі | Web Client, Collaboration, IAM | WebSocket/WSS + блокування абзаців у Collaboration (Lock Manager як частина Collaboration) | Test-01, Test-02, Test-03 |
| FR-027 – FR-029 | Автозбереження | Web Client, Collaboration, Documents & Versions, DB | Буфер змін на клієнті, збереження ≤ 5 с, повтор при мережевій помилці | Test-14 |
| FR-030 – FR-032 | Журнал версій та відновлення версії | Web Client, REST API, Collaboration, Documents & Versions, IAM, DB | Collaboration створює знімки; Documents & Versions зберігає точки відновлення | Test-29 |
| FR-033 – FR-039 | Базове форматування тексту | Web Client, Collaboration, Documents & Versions, DB | `content` зберігається plain text; `inline_formats` передаються з текстом у `paragraph.updated`, блоковий `format_type` лишається окремим | FR-033: `test_inline_format_only_patch_preserves_content_and_block_type`, `test_legacy_content_patch_cannot_stale_formatted_ranges`, `test_content_and_inline_formats_patch_together`, `test_both_repositories_preserve_inline_formats`, `test_document_service_snapshots_paragraph_edits`, `test_edit_broadcasts_validated_inline_formats`, `test_old_client_cannot_broadcast_text_for_formatted_paragraph`; клієнтська логіка: «normalizes overlapping ranges separately for each allowed mark», «rejects unknown marks and ranges outside Unicode code-point bounds», «converts browser UTF-16 selections to Unicode code-point offsets», «toggles bold and italic on selected text, including overlapping marks», «reports none, mixed, and fully formatted selection states», «inline toolbar is disabled without an editable selected paragraph», «transforms ranges around insertion, replacement, and deletion», «splits text and formatting by Unicode selection boundaries», «renders markup-looking content as literal text runs» у `frontend/js/core/inline-formats.test.mjs` (Node.js відсутній, тести не виконано); браузерні FR-034–039 і вимірювання NFR-PERF-001 не підтверджені |
| FR-040 – FR-057 | Керування доступом та ролями | Web Client, REST API, IAM, Email Service, DB | IAM — єдине джерело правди про ролі Owner/Editor/Guest; запрошення через Email | Test-17, Test-18, Test-19, Test-20, Test-21, Test-22, Test-23, Test-42, Test-43, Test-47, Test-48 |
| FR-058 – FR-062 | Пошук документів | Web Client, REST API, Search, IAM, DB | Пошук за назвою та plain-text проєкцією; ACL-фільтрація через IAM | Test-04, Test-05, Test-06, Test-07, Test-08 |
| FR-063 – FR-071 | Події календаря та учасники | Web Client, REST API, Calendar & Events, IAM, DB | Calendar керує подіями; учасник визначається через IAM | Test-49 |
| FR-072 – FR-073 | Прив'язка документа до події | Web Client, REST API, Calendar & Events, IAM, DB | Calendar перевіряє доступ творця через IAM перед зв'язуванням | Test-49 |

## 4. Нефункціональні вимоги

### 4.1 Performance

| ID | Вимога | Компонент | Проєктне рішення | Верифікація |
| --- | --- | --- | --- | --- |
| NFR-PERF-001 | Форматування ≤ 100 мс | Web Client | Локальне застосування без очікування сервера | Не виміряно; потрібні 50+ браузерних повторів від `event.timeStamp` до кадру після DOM-оновлення |
| NFR-PERF-002 | Перейменування ≤ 1 с | Web Client, REST API, Documents & Versions, DB | Короткий REST-запит та оптимізоване оновлення | Test-24 |
| NFR-PERF-003 | Відновлення ≤ 2 с | Documents & Versions, DB | Відновлення без повного копіювання документа | Test-29 |
| NFR-PERF-004 | Автентифікація ≤ 2 с | Web Client, Gateway, IAM, DB | Окремий IAM для автентифікації та сесій | Test-46 |
| NFR-PERF-005 | Пошук ≤ 2 с для 100 документів | Search, DB | Окремий Search-компонент та індексовані дані | Test-08 |
| NFR-PERF-006 | Синхронізація < 1 с для 10 редакторів | Web Client, Collaboration, IAM | WebSocket/WSS + блокування абзаців у Collaboration | Test-01, Test-02, Test-03 |

### 4.2 Security

| ID | Вимога | Компонент | Проєктне рішення | Верифікація |
| --- | --- | --- | --- | --- |
| NFR-SEC-001 | Користувач без дозволу не отримує доступ до документа | IAM, REST API, Collaboration, Documents & Versions, Search | Кожен компонент перевіряє ACL перед операцією | Test-07, Test-18, Test-19, Test-20, Test-21, Test-22, Test-23 |
| NFR-SEC-002 | Недоступні документи не відображаються в пошуку | Search, IAM | ACL-фільтрація за роллю користувача | Test-07 |
| NFR-SEC-003 | Блокування після 5 невдалих входів на 15 хв | IAM, DB | IAM зберігає лічильник спроб та час блокування | Test-12 |
| NFR-SEC-004 | Лише Owner змінює права доступу | IAM, REST API, DB | Перед зміною доступу перевіряється роль Owner | Test-22, Test-23 |

### 4.3 Reliability

| ID | Вимога | Компонент | Проєктне рішення | Верифікація |
| --- | --- | --- | --- | --- |
| NFR-REL-001 | Автозбереження не рідше ніж раз на 5 с | Web Client, Collaboration, Documents & Versions, DB | Буфер змін та автозбереження | Test-14 |
| NFR-REL-002 | Збережений вміст доступний після відновлення мережі | Web Client, Collaboration, Documents & Versions, DB | Буфер змін та повтор синхронізації | Test-14 |
| NFR-REL-003 | Відновлений документ зберігає назву та вміст | Documents & Versions, DB | Відновлення повертає документ без змін | Test-29 |

### 4.4 Usability

| ID | Вимога | Компонент | Проєктне рішення | Верифікація |
| --- | --- | --- | --- | --- |
| NFR-USA-001 | Повідомлення про помилку при некоректному введенні, коректні дані не втрачаються | Web Client, REST API | Валідація на клієнті та сервері; помилкові дані залишаються у формах | Test-09, Test-10, Test-11, Test-18, Test-19, Test-20, Test-21, Test-22, Test-23 |

## 5. Покриття архітектурних компонентів

| Компонент | Пов'язані вимоги | Тестові випадки |
| --- | --- | --- |
| Web Client | FR-001 – FR-073, NFR-PERF-001, 002, 004, 006, NFR-REL-001, 002, NFR-USA-001 | Test-01 – Test-41, Test-44, Test-47 – Test-49 |
| Gateway | FR-001 – FR-007, NFR-PERF-004 | Test-09 – Test-13, Test-45, Test-46 |
| REST API | FR-001 – FR-023, FR-030 – FR-032, FR-040 – FR-073, NFR-PERF-002, NFR-SEC-001, NFR-SEC-004, NFR-USA-001 | Test-09 – Test-13, Test-17 – Test-24, Test-29, Test-38 – Test-43, Test-44, Test-47 – Test-49 |
| Collaboration | FR-024 – FR-039, NFR-PERF-006, NFR-REL-001, NFR-REL-002, NFR-SEC-001 | Test-01 – Test-03, Test-14, Test-31 – Test-37 |
| IAM | FR-001 – FR-007, FR-014, FR-018 – FR-026, FR-030 – FR-032, FR-040 – FR-062, FR-069, FR-072, FR-073, NFR-PERF-004, NFR-PERF-006, NFR-SEC-001 – NFR-SEC-004 | Test-01 – Test-03, Test-07, Test-09 – Test-23, Test-42, Test-43, Test-45 – Test-49 |
| Documents & Versions | FR-008 – FR-023, FR-027 – FR-039, NFR-PERF-002, NFR-PERF-003, NFR-SEC-001, NFR-REL-001 – NFR-REL-003 | Test-14, Test-24, Test-29, Test-31 – Test-37, Test-38 |
| Search | FR-058 – FR-062, NFR-PERF-005, NFR-SEC-001, NFR-SEC-002 | Test-04 – Test-08, Test-07 |
| Calendar & Events | FR-063 – FR-073 | Test-49 |
| Scheduler | FR-023 | Test-28 |
| DB | FR-001 – FR-023, FR-027 – FR-032, FR-038, FR-040 – FR-073, NFR-PERF-002 – NFR-PERF-005, NFR-SEC-003, NFR-SEC-004, NFR-REL-001 – NFR-REL-003 | Test-08 – Test-14, Test-24, Test-29, Test-38 – Test-41, Test-44, Test-46, Test-49 |
| Email Service | FR-005, FR-007, FR-040 | Реальну поштову інтеграцію не тестуємо |

## 6. Сценарії атрибутів якості

### Сценарій 1: Синхронізація змін документа

**«Зміни документа повинні синхронізуватися між співредакторами менш ніж за 1 секунду»**

- **Джерело (вимога):** NFR-PERF-006 (FR-024 – FR-026)
- **Середовище тестування:** staging-середовище з 10 симульованими співредакторами, WebSocket/WSS з'єднання
- **Артефакти:** логи Collaboration, метрики затримки, скріншоти синхронізації у реальному часі, мережеві пакети
- **Сценарій:** користувач A редагує абзац 5; користувач B редагує абзац 7; Collaboration керує блокуванням; обидві зміни передаються клієнтам менш ніж за 1 секунду
- **Очікуваний результат:** обидва користувачі бачать актуальний вміст без конфліктів, затримка < 1 с, блокування дозволяють одному редактору редагувати один абзац одночасно
- **Компоненти:** Collaboration (Lock Manager), Web Client, IAM
- **Тестові випадки:** Test-01, Test-02, Test-03

### Сценарій 2: Контроль доступу до документа

**«Користувач без відповідного дозволу не повинен отримувати доступ до документа»**

- **Джерело (вимога):** NFR-SEC-001 (FR-040 – FR-057)
- **Середовище тестування:** production-like середовище з ролями Owner, Editor, Guest, NoAccess
- **Артефакти:** логи IAM-перевірок, записи REST API 403, логи Collaboration при блокуванні, результати ACL у Search
- **Сценарій:** користувач без дозволу намагається: 1) відкрити документ через REST API, 2) приєднатися до WebSocket у Collaboration, 3) знайти документ через Search; IAM повинна блокувати на кожному кроці
- **Очікуваний результат:** запит повертає 403, документ не відкривається, у логах фіксується відхилення, недоступні документи не в пошуку
- **Компоненти:** IAM, REST API, Collaboration, Documents & Versions, Search
- **Тестові випадки:** Test-07, Test-18, Test-19, Test-20, Test-21, Test-22, Test-23

### Сценарій 3: Надійність при відновленні мережі

**«Раніше збережений вміст документа не повинен втрачатися після відновлення мережи»**

- **Джерело (вимога):** NFR-REL-002 (FR-027 – FR-029)
- **Середовище тестування:** chaos-engineering: симульований обрив мережи на 10 с, втрата пакетів, відновлення
- **Артефакти:** логи буфера Web Client, логи Collaboration, записи DB, результати перевірки цілісності
- **Сценарій:** користувач редагує офлайн (буфер зберігає зміни); мережа відновлюється; Collaboration синхронізує; DB отримує оновлення
- **Очікуваний результат:** усі зміни синхронізуються при повторному з'єднанні, без втрати даних, документ узгоджується
- **Компоненти:** Web Client, Collaboration, Documents & Versions, DB
- **Тестові випадки:** Test-14

## 7. Правило повноти

Матриця повинна підтримувати такі правила:

1. Кожна функціональна вимога має бути пов'язана щонайменше з одним архітектурним компонентом.
2. Кожна нефункціональна вимога має бути пов'язана щонайменше з одним архітектурним компонентом.
3. Кожен компонент архітектури має бути пов'язаний щонайменше з однією вимогою.
4. Для кожної вимоги визначено спосіб її верифікації через конкретні тестові випадки.
5. Зміна вимоги в `docs/requirements/rtm.md` повинна відображатися в цій матриці.

**p.s. The file has been made by Olha Bidochka and formatted by Claude and reviewed by Olha Marushchenko**
