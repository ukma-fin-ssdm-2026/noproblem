[![CI Test](https://github.com/ukma-fin-ssdm-2026/noproblem/actions/workflows/ci.yml/badge.svg)](https://github.com/ukma-fin-ssdm-2026/noproblem/actions/workflows/ci.yml)

# Проєкт "NoteLy" - застосунок для спільного ведення нотаток

Застосунок для створення, редагування та спільного використання документів у реальному часі. Він підходить як для індивідуального ведення нотаток, так і для командної роботи.

### Основні функції
* редагування у реальному часі групових документів
* зберігання історії версій
* базові можливості форматування
* можливість організовувати свій робочий простір

## NoteLy API

![API Docs CI](https://github.com/ukma-fin-ssdm-2026/noproblem/actions/workflows/deploy-api-docs.yml/badge.svg)

API NoteLy на FastAPI для роботи з документами, кошиком, абзацами, доступами, пошуком і календарем.

**Документація (GitHub Pages):** https://ukma-fin-ssdm-2026.github.io/noproblem/

**Вебзастосунок NoteLy:** https://noproblem-wtf5.onrender.com

**Робочий сервер (Render + Neon PostgreSQL):** [відкрити API](https://notely-xf7b.onrender.com/api-docs)

Вебзастосунок розміщений як окрема Static Site на Render, API — як Web Service. Сервери безкоштовного тарифу Render можуть засинати після простою; перший запит до API після паузи може тривати до хвилини. Щоб спробувати API напряму, зареєструйтеся через `POST /api/v1/auth/register`, увійдіть і натисніть **Authorize** у Swagger UI.

## Вимоги

- Python 3.12: на цій версії зібрано lock-файли (`requirements.lock`, `requirements-dev.lock`) і працює CI

## Запуск

```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn src.api.main:app --reload --port 3000
```

Swagger UI: http://localhost:3000/api-docs

## База даних (PostgreSQL)

Без змінної `DATABASE_URL` застосунок працює зі сховищами в пам'яті: дані зникають після перезапуску. Якщо `DATABASE_URL` задано, IAM зберігає користувачів, сесії, токени розблокування та ролі доступу в PostgreSQL, календар — події й учасників, а модуль документів — документи й абзаци. Для роботи з PostgreSQL (ADR-002) у кожного розробника своя локальна база в Docker; спільна між нами лише схема — SQL-міграції в git.

Документи з кошика остаточно видаляє фоновий планувальник (FR-023): за замовчуванням раз на годину. Інтервал у секундах задає змінна `TRASH_PURGE_INTERVAL_S` (`0` вимикає планувальник); некоректне значення зупиняє запуск застосунку з поясненням.

## Розгортання API (Render + Neon)

Для хостингу API використовуйте Web Service на Render і PostgreSQL у Neon. У Render задайте `PYTHON_VERSION=3.12` та `DATABASE_URL` зі сторінки Neon **Connect**. Для міграцій потрібне пряме з'єднання Neon без `-pooler` у hostname.

```text
Build Command: pip install --require-hashes -r requirements.lock
Start Command: python -m src.db.migrate && uvicorn src.api.main:app --host 0.0.0.0 --port $PORT
Health Check Path: /api-docs
```

Перевіряйте API через `/api-docs`. У безкоштовному тарифі Render сервіс може засинати після простою, тому перший запит після паузи може тривати довше. Не додавайте пароль Neon до репозиторію, README або публічних повідомлень. Перевіряйте API через [Swagger UI](https://notely-xf7b.onrender.com/api-docs). У безкоштовному тарифі Render сервіс може засинати після простою, тому перший запит після паузи може тривати довше. Не додавайте пароль Neon до репозиторію, README або публічних повідомлень.

**Налаштування (один раз):**

1. Встановіть [Docker Desktop](https://www.docker.com/products/docker-desktop/) і запустіть його.
2. Встановіть залежності та створіть файл `.env` з випадковим паролем (працює на macOS, Linux і Windows; файл у `.gitignore`):

```bash
pip install -r requirements-dev.txt
python scripts/create_env.py
```

3. Запустіть базу, застосуйте міграції й перевірте тести:

```bash
docker compose up -d                 # PostgreSQL 16 у контейнері
docker compose ps                    # статус має бути "healthy"
python -m src.db.migrate             # створює й оновлює таблиці
pytest
```

Змінні з `.env` підвантажуються автоматично (`python-dotenv`), окремо задавати їх у терміналі не потрібно.

**Дві бази в одному контейнері:**

- `notely` (`DATABASE_URL`) — робоча база для запуску застосунку;
- `notely_test` (`TEST_DATABASE_URL`) — лише для тестів. Тести очищають усі таблиці після кожного тесту, тому працюють тільки з базою, назва якої закінчується на `_test`. Без `TEST_DATABASE_URL` тести бази пропускаються (skipped).

**Щодня:** запущений Docker Desktop і `docker compose up -d`; після `git pull` з новими міграціями — `python -m src.db.migrate`.

**Міграції.** Схема описана SQL-файлами в [`src/db/migrations/`](./src/db/migrations/). Застосований файл не редагують — для змін додають новий із наступним номером. Номери закріплені за модулями: `001` IAM, `002` документи, `003` запити на доступ, `004` календар, `005–006` версії документа, `007` блоковий формат абзацу, `008` inline-форматування, `009` очікувані запрошення незареєстрованих користувачів.

**Скидання бази.** `docker compose down` зупиняє базу (дані зберігаються), `docker compose down -v` стирає всі дані. Пароль і базу `notely_test` Docker створює лише під час першого запуску з порожнім томом: якщо змінили пароль (`python scripts/create_env.py --force`), виконайте `docker compose down -v`, а потім `docker compose up -d`.

**Якщо «password authentication failed».** Змінні, задані в терміналі, важливіші за `.env` (так і в CI). Якщо раніше ви виконували `source .env` або змінили пароль, у терміналі можуть лишитися старі значення: відкрийте новий термінал (або `unset POSTGRES_PASSWORD DATABASE_URL TEST_DATABASE_URL`) і перестворіть базу: `docker compose down -v && docker compose up -d`.

**CI.** У CI база одноразова й містить лише тестові дані, тому підключення йде без пароля (`POSTGRES_HOST_AUTH_METHOD: trust` у `ci.yml`).

## Генерація OpenAPI-специфікації

Специфікація генерується з анотацій у коді (Code-First) під час запуску сервера; вручну її не редагують. Для ручного оновлення або CI використовуйте ту саму функцію експорту:

```bash
PYTHONPATH=. python scripts/generate_openapi.py
```

Результат: `docs/api/openapi-generated.yaml`. Після змін у `src/` запускайте скрипт і комітьте оновлений YAML. Для відповідних pull request перевірка в `.github/workflows/verify-openapi.yml` генерує специфікацію та вимагає відсутності diff до злиття; вона не публікує документацію.

## Публікація документації

Після push у `main` GitHub Actions (`.github/workflows/deploy-api-docs.yml`) встановлює залежності, повторно перевіряє актуальність специфікації та публікує папку `docs/api` на GitHub Pages. Публікація не запускається для pull request.

## Тести та перевірки якості

```bash
pip install -r requirements-dev.txt
pytest --cov --cov-report=term-missing
```

Тести запускаються в GitHub Actions для кожного push і pull request.
CI також перевіряє поріг покриття 90%, налаштований у `pyproject.toml`.

### Залежності та lock-файли

Прямі залежності з точними версіями — у `requirements.txt` і `requirements-dev.txt`. CI встановлює їх не звідти, а з lock-файлів `requirements.lock` і `requirements-dev.lock`: там зафіксовано версії **всіх** пакетів, включно з транзитивними, і їхні хеші (`pip install --require-hashes --only-binary=:all:`). Так збірка повторювана, а підмінений пакет або виконання `setup.py` на раннері неможливі.

Після зміни будь-якого `requirements*.txt` перегенеруйте обидва lock-файли й закомітьте їх разом:

```bash
pip install uv
uv pip compile requirements.txt --universal --python-version 3.12 --generate-hashes -o requirements.lock
uv pip compile requirements-dev.txt --universal --python-version 3.12 --generate-hashes -o requirements-dev.lock
```

Інструменти, стан реалізації та структура коду описані в **[прогресі реалізації](./docs/code-quality/progress.md)**.

Перелік граничних випадків, які перевіряють тести: **[граничні випадки](./docs/testing/edge-cases.md)**.

Стратегія розвитку тестування, рівні перевірок і плани CI/CD: **[стратегія тестування](./docs/testing/testing-strategy.md)**.

Покриття тестами та пропозиції щодо якості: **[звіт про тестування](./docs/testing/test-report.md)**, HTML-звіт покриття — у [`htmlcov/`](./htmlcov/index.html).

## Індекс документації

### Опис проєкту та командна робота

- [Повний опис проєкту та міні-ТЗ](./Project-Description.md)
- [Командний статут](./TeamCharter.md)
- [Робочий процес для issues](./IssuesWorkflow.md)

### Вимоги

- [Користувацькі історії](./docs/requirements/user-stories.md)
- [Функціональні та нефункціональні вимоги](./docs/requirements/requirements.md)
- [Матриця простежуваності вимог (RTM)](./docs/requirements/rtm.md)

### Архітектура та дизайн

- [Високорівневий дизайн](./docs/architecture/high-level-design.md)
- [Архітектурна матриця простежуваності](./docs/architecture/traceability-matrix.md)
- [Модель даних](./docs/architecture/data-model.md)
- [Протокол спільного редагування (WebSocket)](./docs/architecture/collab-protocol.md)
- [STRIDE-модель загроз](./docs/architecture/threat-model.md)
- ADR:
  - [ADR-001: розв'язання конфліктів редагування](./docs/architecture/decisions/ADR-001-conflict-resolution.md)
  - [ADR-002: вибір бази даних](./docs/architecture/decisions/ADR-002-database-choice.md)
  - [ADR-003: архітектурний стиль](./docs/architecture/decisions/ADR-003-architecture-style.md)
  - [ADR-004: форматування абзаців і збереження inline-формату](./docs/architecture/decisions/ADR-004-paragraph-format-storage.md)
- UML:
  - [Компонентна діаграма](./docs/architecture/uml/component_diagram.puml)
  - [Діаграма послідовності](./docs/architecture/uml/sequence_diagram.puml)
  - [Діаграма розгортання](./docs/architecture/uml/deployment_diagram.puml)
  - [ER-модель](./docs/architecture/uml/data-model.puml)
  - [Діаграма з практики](./docs/architecture/uml/model_from_practice.jpg)

### API

- [Проєктування API](./docs/api/api-design.md)
- [Специфікація OpenAPI](./docs/api/openapi-generated.yaml)
- [Контракт фронтенду з API](./docs/frontend/api-contract.md)
- [Атрибути якості API](./docs/api/quality-attributes.md)
- [Звіт валідації кінцевих точок](./docs/api/validation-report.md)

### Реалізація, якість коду та рев'ю

- [Прогрес реалізації](./docs/code-quality/progress.md)
- CI: [перевірки коду й тестів](./.github/workflows/ci.yml), [перевірка OpenAPI до злиття](./.github/workflows/verify-openapi.yml), [публікація документації API](./.github/workflows/deploy-api-docs.yml)
- [Статичний аналіз і безпека](./docs/code-quality/static-analysis.md)
- [Звіт SonarQube Cloud](./docs/refactoring/sonarcloud-report.md)
- [Повний звіт Bandit](./docs/code-quality/bandit-report.txt)
- [Звіт code review](./docs/code-quality/review-report.md)
- [Висновок рев'ю](./docs/code-quality/review_conclusion.md)
- [Порівняння AI-рев'ю](./docs/code-quality/ai-review-comparison.md)
- [Початковий AI-вивід для рев'ю](./docs/code-quality/ai-raw-output-955ab45.md)

### Тестування та валідація

- [Стратегія тестування](./docs/testing/testing-strategy.md)
- [Звіт про тестування та покриття](./docs/testing/test-report.md)
- [Граничні випадки](./docs/testing/edge-cases.md)
- [Журнал налагодження](./docs/testing/debugging-log.md)
- [План тестування](./docs/validation/test-plan.md)
- [Журнал рев'ю та валідації](./docs/validation/review-log.md)
- [HTML-звіт покриття](./htmlcov/index.html)
- [Пошук ризиків надійності (scavenger hunt)](./docs/reliability/scavenger-hunt.md)
- [Звіт про надійність](./docs/reliability/reliability-report.md)
- [Сирі метрики запусків CI/CD](./docs/ci-cd/metrics-raw.md)
- [Звіт DORA](./docs/ci-cd/dora-summary.md)

### Loom-відео лабораторних

Посилання на записи збережені у файлах лабораторних:

| Лабораторна | Відео |
|---|---|
| Lab01 | [Марущенко](./Labs/Lab01/video_marushchenko.txt), [Бідочка](./Labs/Lab01/video_bidochka.txt), [Карнаух](./Labs/Lab01/video_karnaukh.txt), [Козинська](./Labs/Lab01/video_kozynska.txt) |
| Lab02 | [Марущенко](./Labs/Lab02/video_marushchenko.txt), [Бідочка](./Labs/Lab02/video_bidochka.txt), [Карнаух](./Labs/Lab02/video_karnaukh.txt), [Козинська](./Labs/Lab02/video_kozynska.txt) |
| Lab03 | [Марущенко](./Labs/Lab03/video_marushchenko.txt), [Бідочка](./Labs/Lab03/video_bidochka.txt), [Козинська](./Labs/Lab03/video_kozynska.txt) |
| Lab04 | [Марущенко](./Labs/Lab04/video_marushchenko.txt), [Бідочка](./Labs/Lab04/video_bidochka.txt), [Козинська](./Labs/Lab04/video_kozynska.txt) |
| Lab05 | [Марущенко](./Labs/Lab05/video_marushchenko.txt), [Бідочка](./Labs/Lab05/video_bidochka.txt), [Козинська](./Labs/Lab05/video_kozynska.txt) |
| Lab06 | [Марущенко](./Labs/Lab06/video_marushchenko.txt), [Бідочка](./Labs/Lab06/video_bidochka.txt), [Козинська](./Labs/Lab06/video_kozynska.txt) |
| Lab07 | [Марущенко](./Labs/Lab07/video_marushchenko.txt), [Бідочка](./Labs/Lab07/video_bidochka.txt), [Козинська](./Labs/Lab07/video_kozynska.txt) |
| Lab08 | [Марущенко](./Labs/Lab08/video_marushchenko.txt), [Бідочка](./Labs/Lab08/video_bidochka.txt), [Козинська](./Labs/Lab08/video_kozynska.txt) |
| Lab09 | [Марущенко](./Labs/Lab09/video_marushchenko.txt), [Бідочка](./Labs/Lab09/video_bidochka.txt), [Козинська](./Labs/Lab09/video_kozynska.txt) |
| Lab10 | [Марущенко](./Labs/Lab10/video_marushchenko.txt), [Бідочка](./Labs/Lab10/video_bidochka.txt), [Козинська](./Labs/Lab10/video_kozynska.txt) |

## [Loom-відео midterm](./Labs/midterm-presentation.txt)

## Фінальна здача

- [Фінальний звіт](./Labs/final-report.md)
- [CHANGELOG](./CHANGELOG.md)
- Рефлексії: [Козинська](./Labs/reflection_kozynska.md), [Бідочка](./Labs/reflection_bidochka.md), [Марущенко](./Labs/reflection_marushchenko.md)
- [Відео про індивідуальний внесок (Бідочка)](./Labs/final_video_bidochka.txt)


### Склад команди

1. **Карнаух Дарія**(d.karnaukh@ukma.edu.ua)  ***(на момент 28.10.2026 не приймає учасні у проєкті)*** : Супроводжувач репозиторію, Керівник моделі даних і загроз, Integration Lead

2. **Козинська Анастасія** (a.kozynska@ukma.edu.ua): Супроводжувач CI, Керівник вимог, Керівник функціональних вимог, Керівник архітектури, Backend Lead, API Design Lead, Керівник прототипу, Керівник тестування, Керівник тестових дублерів, Планувальник тестів, Відповідальний за документацію, Керівник рефакторингу, Аналітик відмов, Відповідальний за документацію, Аналітик DORA(+)

3. **Марущенко Ольга** (o.marushchenko@ukma.edu.ua): Керівник документації, Керівник опису проєкту, Керівник UML, Рецензент коду, Керівник налагодження, Стратег тестування, Аналітик якості, Менеджер оглядів, Аналітик коду та аналітик безпеки, Дослідник ризиків, інженер надійності, Аналітик даних CI/CD(+), Інженер конвеєра(+)

4. **Бідочка Ольга** (o.bidochka@ukma.edu.ua): Керівник трекера завдань, Керівник простежуваності, Quality Lead, Аналітик безпеки, Керівник інтеграції, Рецензент ШІ-коду, Інженер з тестування та менеджер релізу, Тестувальник надійності, Відповідальний за документацію(+), Проєктувальник покращень(+)

**PS: document was partially redacted by Olha Marushchenko**
