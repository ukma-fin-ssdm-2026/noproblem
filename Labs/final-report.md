# Фінальний звіт NoteLy

Команда: Анастасія Козинська, Ольга Марущенко, Ольга Бідочка. Стан на дедлайн, грудень 2026 року.

NoteLy — вебзастосунок для спільного ведення нотаток у реальному часі: документи з абзацами, спільне редагування з блокуванням абзаців, форматування, історія версій, ролі й доступ, пошук і календар подій. Як запустити проєкт і де що розташовано, описано в [README](../README.md); цей звіт підсумовує, що команда обіцяла, що зробила і чим це підтверджено.

## 1. Що зроблено

Усі 11 користувацьких історій реалізовано наскрізно — від вебклієнта до PostgreSQL — і покрито автоматизованими тестами. Вимоги описано в [документі вимог](../docs/requirements/requirements.md) і [користувацьких історіях](../docs/requirements/user-stories.md), статус кожної вимоги з посиланнями на тести — у [матриці простежуваності (RTM)](../docs/requirements/rtm.md).

| Історія | Вимоги | Стан |
| --- | --- | --- |
| US-001 Спільне редагування з курсорами співредакторів | FR-024–FR-026, NFR-PERF-006 | ✅ |
| US-002 Пошук за назвою та вмістом | FR-058–FR-062, NFR-PERF-005, NFR-SEC-002 | ✅ |
| US-003 Реєстрація, автентифікація, запрошення незареєстрованих | FR-001–FR-007, NFR-PERF-004, NFR-SEC-003 | ✅ |
| US-004 Автозбереження | FR-027–FR-029, NFR-REL-001, NFR-REL-002 | ✅ |
| US-005 Ролі, режими доступу, запити на доступ і на роль редактора | FR-040–FR-057, NFR-SEC-001, NFR-SEC-004 | ✅ |
| US-006 Перейменування документа | FR-014–FR-017, NFR-PERF-002 | ✅ |
| US-007 Кошик і відновлення, остаточне видалення через 30 днів | FR-018–FR-023, NFR-PERF-003, NFR-REL-003 | ✅ |
| US-008 Форматування тексту | FR-033–FR-039, NFR-PERF-001 | ✅ з обмеженнями (див. нижче) |
| US-009 Створення документа | FR-008–FR-013 | ✅ |
| US-010 Календар подій і учасники | FR-063–FR-073 | ✅ |
| US-011 Історія версій і відновлення знімка | FR-030–FR-032 | ✅ |

**Реалізовано з обмеженнями.**

- **FR-033, жирний і курсив.** Працюють через панель і Ctrl+B / Ctrl+I, зберігаються й передаються співредакторам. Редактор лишився на `textarea` з накладкою стилів ([ADR-004](../docs/architecture/decisions/ADR-004-paragraph-format-storage.md)), тому накладка може розходитися з текстом при нестандартних перенесеннях і масштабі, а після застосування стилю виділення скидається.
- **NFR-PERF-001, форматування ≤ 100 мс.** Виміряно браузерним сценарієм: 91 замір, медіана 32 мс, p95 49 мс, але поодинокі заміри до 431 мс — коли формат застосовується одразу після переходу в інший абзац, до підтвердження його блокування ([план тестування](../docs/validation/test-plan.md)).

**Не встигли.** Справжнє надсилання листів через SMTP. Порт `EmailSender` і заглушка `LoggingEmailSender` є, листи розблокування та запрошень пишуться в журнал сервера; SMTP-адаптер не підключено, бо безкоштовний тариф Render блокує вихідні SMTP-порти (детальніше — у розділі 4). Наслідки: блокування входу знімається через 15 хвилин, а розблокування за посиланням із листа (друга половина FR-005) на розгорнутій системі недоступне; запрошення (FR-007) працює, бо доступ прив'язано до email — після реєстрації з цією адресою документ відкривається, а сторінку запрошення можна відкрити за посиланням `invitation.html?document_id=…&email=…`.

## 2. Як запустити і перевірити

**Розгорнута система** (Render + Neon PostgreSQL):

- вебзастосунок: https://noproblem-wtf5.onrender.com/login.html
- API і Swagger UI: https://notely-xf7b.onrender.com/api-docs

Сервіси на безкоштовному тарифі засинають після простою, тож перше відкриття може тривати до хвилини: спершу прокидається сайт, потім API.

**Тестові облікові записи для демо:**

| Роль у демо-документі | Email | Пароль |
| --- | --- | --- |
| Власник (Олена) | `olena.demo@example.com` | `NoteLy-Owner-2026` |
| Редактор (Андрій) | `andrii.demo@example.com` | `NoteLy-Editor-2026` |
| Гість (Марко) | `marko.demo@example.com` | `NoteLy-Guest-2026` |

Ці акаунти створено лише для демо; власник має документ «Демо NoteLy», до якого Андрій доданий як редактор, а Марко — як гість. Паролі публічні, тож дані в цих акаунтах можуть змінювати сторонні люди.

**Локальний запуск.** Початкове налаштування (Docker Desktop, `.env`, залежності) описано в [README](../README.md). Далі — два термінали:

```bash
# Термінал 1: база й API
docker compose up -d
python -m src.db.migrate
uvicorn src.api.main:app --reload --port 8000

# Термінал 2: вебклієнт
python3 -m http.server 3000 --directory frontend
```

Після цього відкрийте http://localhost:3000/login.html. Тести: `pytest` (бекенд) і `node --test frontend/js/core/*.test.mjs` (клієнтська логіка).

**Сценарій перевірки** (два-три акаунти в окремих вікнах):

1. Зареєструватися, увійти, створити документ, додати абзаци з заголовком, списком і цитатою; закрити й відкрити — усе на місці.
2. Поділитися документом із другим акаунтом як із редактором: обидва редагують одночасно, видно блокування абзаців, живі правки й курсори.
3. Перемкнути режим «За посиланням»: третій акаунт відкриває посилання як гість і запитує роль редактора, власник схвалює.
4. Запросити email без акаунта — після реєстрації документ відкривається.
5. Переглянути історію версій і відновити попередню версію.
6. Пошук за назвою та текстом; кошик і відновлення документа; подія в календарі з учасником і прив'язаним документом.

## 3. Докази якості

| Що | Результат | Де подивитися |
| --- | --- | --- |
| CI | Останній зелений прогін `main`: 8.12 [#755](https://github.com/ukma-fin-ssdm-2026/noproblem/commit/30c1ee43a6b5abb0d482e39e6c480e11b304c180). CI запускає `black`, `flake8`, `bandit`, `pip-audit`, `pytest` з покриттям, окремо тести надійності та тести клієнтської логіки на Node.js; окремий workflow на кожному PR перевіряє, що OpenAPI-специфікація збігається з кодом | [посилання на прогін у GitHub Actions](https://github.com/ukma-fin-ssdm-2026/noproblem/actions/runs/48137531867) |
| Тести й покриття | 657 тестів бекенду пройшли, покриття рядків і гілок — 96,03 % при мінімальному порозі 90 % у CI; 33 тести клієнтської логіки (Node.js) | [звіт про тестування](../docs/testing/test-report.md), [стратегія тестування](../docs/testing/testing-strategy.md) |
| Продуктивність | Locust-сценарії для NFR-PERF-002…005; спільне редагування — правка доходить до 9 інших редакторів < 1 с (NFR-PERF-006); форматування — p95 49 мс (NFR-PERF-001) | [план тестування](../docs/validation/test-plan.md) |
| SonarQube Cloud | До виправлень (28.10): Reliability C, Security C, 10 code smells. Після виправлень практичної (30.10): Reliability A, Security A, 0 issues, дублювання 0,0 %. На дедлайн (08.12, ≈ 37 тис. рядків коду): Quality Gate Passed, 0 issues, Security / Reliability / Maintainability A, 0 security hotspots, дублювання 0,0 %; за останні 30 днів закрито 5 reliability- і 2 maintainability-issues. Покриття SonarCloud не імпортує — воно вимірюється в CI | [звіт SonarCloud](../docs/refactoring/sonarcloud-report.md) |
| Реліз і зміни | Попередній реліз `v0.1.1` (4.11, рефакторинги Лаб 8); фінальний реліз — [`v1.0.0`, посилання на GitHub Release](https://github.com/ukma-fin-ssdm-2026/noproblem/releases/tag/v.0.1.2) | [CHANGELOG.md](../CHANGELOG.md) |
| Надійність | Виправлено 6 із 8 знахідок «полювання на дефекти», зокрема пошук без `LIMIT` і `statement_timeout` (висока критичність); дві низької критичності свідомо відкладено | [звіт про надійність](../docs/reliability/reliability-report.md) |
| Процес (DORA) | ≈ 2,6 розгортання на день, середній час виконання змін ≈ 3,5 год, частота збоїв змін 1,4 % без урахування інфраструктурного збою | [звіт DORA](../docs/ci-cd/dora-summary.md) |
| Безпека й статичний аналіз | Модель загроз STRIDE, звіти `bandit` і рев'ю коду; ліміт запитів на вхід і реєстрацію як пом'якшення підбору пароля | [модель загроз](../docs/architecture/threat-model.md), [статичний аналіз](../docs/code-quality/static-analysis.md) |

## 4. Відомі обмеження

**Працює не так, як задумано.**

- **Листи не надсилаються.** Листи розблокування та запрошень лише фіксуються в журналі як «не надіслано» (без посилання — щоб одноразові токени не потрапляли в журнали). Тому розблокування акаунта за посиланням із листа недоступне, лишається автоматичне через 15 хвилин. Причина — безкоштовний тариф Render блокує вихідні SMTP-порти 25, 465 і 587.
- **Жирний і курсив (FR-033)** відображаються накладкою поверх `textarea`: при нестандартних перенесеннях рядків або масштабі накладка може розходитися з текстом, а після застосування стилю виділення скидається.
- **Форматування одразу після переходу в інший абзац** може займати до 0,4 с (NFR-PERF-001 за p95 виконано): зміна відмальовується лише після підтвердження блокування абзацу.
- **Після схвалення запиту на роль редактора** гостю потрібно оновити сторінку: сервер змінює роль одразу, але вебклієнт не отримує про це окремого повідомлення.
- **Немає порівняння версій** — лише перегляд і відновлення знімка.
- **Без `DATABASE_URL`** застосунок працює зі сховищами в пам'яті, і дані зникають після перезапуску (у журнал пишеться попередження).

**Відомі дефекти й ризики безпеки** (описані в [моделі загроз](../docs/architecture/threat-model.md) і [`progress.md`](../docs/code-quality/progress.md)):

- Повідомлення «email уже використовується» (FR-002) і відповідь 423 для заблокованого акаунта дозволяють перевірити, чи зареєстровано email. Ризик прийнято, бо він випливає з вимог; пом'якшення — ліміт 10 запитів з IP за 60 с на вхід і реєстрацію.
- Хто знає чужий email, може п'ятьма невдалими спробами заблокувати власникові вхід на 15 хвилин (властивість FR-005).
- Ліміт запитів і блокування абзаців зберігаються в пам'яті одного процесу: вони скидаються при перезапуску й не працюють спільно для кількох екземплярів сервера.
- Частоту повідомлень WebSocket обмежує лише клієнт (100–200 мс); сервер власного ліміту не має.
- Із «полювання на дефекти» відкритими лишаються дві знахідки низької критичності: синхронне відкриття пулу з'єднань в асинхронному `lifespan` і повне сканування в пошуку по сховищу в пам'яті ([звіт про надійність](../docs/reliability/reliability-report.md)).

**Що зробили б далі.**

1. Надсилати листи через HTTP API поштового сервісу (порт `EmailSender` уже готовий; HTTPS Render не блокує).
2. Відмальовувати формат одразу, а блокування перевіряти після цього; зберігати виділення після жирного й курсиву.
3. Додати серверний ліміт повідомлень WebSocket і перенести ліміти та блокування у спільне сховище для кількох екземплярів.
4. Надсилати клієнту подію про зміну його ролі, щоб не потрібно було оновлювати сторінку.
5. Порівняння двох версій документа.

## 5. Хто що зробив

- **Анастасія Козинська** — функціональні вимоги [#37](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/37); архітектура (HLD, контракти I-01…I-19) [#73](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/73) і REST API [#80](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/80); IAM-автентифікація [#119](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/119); модуль документів і PostgreSQL [#182](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/182), [#185](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/185), [#189](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/189); планувальник кошика [#255](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/255); сервер Collab (WebSocket, присутність, події документа й доступу) [#283](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/283), [#284](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/284), [#292](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/292); вебклієнт спільного редагування [#300](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/300), [#302](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/302), [#303](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/303), календаря [#299](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/299), керування доступом [#296](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/296), [#326](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/326), [#327](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/327); автозбереження [#332](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/332); фінальні статуси вимог [#328](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/328).
- **Ольга Марущенко** — архітектура та документація (ADR, діаграми послідовностей) [#62](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/62), [#63](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/63); генерація OpenAPI, Swagger UI та публікація API-документації [#84](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/84), [#87](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/87), [#89](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/89); пошук [#187](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/187) і календар подій на бекенді [#203](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/203); Lock Manager і REST API для блокування абзаців [#276](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/276); історія версій документів та її інтеграція у вебклієнт [#294](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/294), [#321](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/321), [#324](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/324), [#325](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/325); запити на отримання ролі редактора [#322](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/322); виправлення проблем надійності [#259](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/259), [#263](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/263); обмеження частоти запитів автентифікації [#323](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/323); TDD, стратегія та план тестування [#166](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/166), [#167](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/167), [#173](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/173), [#177](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/177); перевірка коду, CI та автоматична перевірка відповідності OpenAPI [#183](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/183), [#184](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/184), [#271](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/271), [#278](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/278).
- **Ольга Бідочка** — CI і якість (pip-audit, bandit, pylint, coverage) [#118](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/118), [#120](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/120), [#150](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/150); вебклієнт автентифікації, робочого простору й кошика [#261](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/261) і деплой на Render + Neon [#226](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/226), [#262](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/262); форматування тексту й ADR-004 [#312](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/312), [#314](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/314)–[#319](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/319); запрошення незареєстрованих [#329](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/329); рефакторинг дублювання [#330](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/330), [#331](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/331); DORA-дашборд і blameless postmortem [#275](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/275), [#286](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/286); реліз 0.1.1 [#245](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/245), RTM/traceability matrix [`07862e1`](https://github.com/ukma-fin-ssdm-2026/noproblem/commit/07862e1), frontend (автентифікації, робочого простору й документів) [`eb3ef71`](https://github.com/ukma-fin-ssdm-2026/noproblem/commit/eb3ef71) ([#261](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/261)), API validation ([#278](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/278)), static analysis [`b0208f7`](https://github.com/ukma-fin-ssdm-2026/noproblem/commit/b0208f7), нефункціональні тести [`c538dd6`](https://github.com/ukma-fin-ssdm-2026/noproblem/commit/c538dd6) ([#259](https://github.com/ukma-fin-ssdm-2026/noproblem/pull/259)).

---
*File was created by Claude, verified and modified by team*
