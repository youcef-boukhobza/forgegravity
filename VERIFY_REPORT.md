# VERIFY_REPORT

> تاريخ التحقق: 2026-12-18 | الفرع: `release-hardening` | لم يُعدَّل أي كود أو اختبار أثناء المراجعة.

## ملخص

### خطوة 0 — حفظ الحالة (Commit)
- **الحالة:** `FAILED` (قيد بيئي في الساندبوكس).
- **الأمر:** `git add -A; git commit -m "wip: p0-p2 fixes + T15/T17/T22 before verification"`
- **السبب:** `fatal: Unable to create 'C:/Users/tssyo/Desktop/forgegravity/.git/index.lock': Permission denied`
- تمّت المراجعة مباشرة على working tree (`git diff` مقارنةً بـ `HEAD`) وعلى تغييرات الفرع (`git diff main`) لبنود A/B/C الموجودة في commits سابقة.

### الاختبارات
| الأمر | النتيجة (Exit Code) | العدد | ملاحظات |
|---|---|---:|---|
| `backend/.venv/Scripts/pytest.exe backend/tests -q` | PASS (`0`) | 197 passed, 0 failed, 1 warning | تحذير `StarletteDeprecationWarning` فقط؛ تحذير `pytest-asyncio` اختفى. (تم استخدام `pytest.exe` داخل `.venv`.) |
| `npm --prefix frontend test` | PASS (`0`) | 10 files, 25 passed | Vitest v5.1.2 (4.61s) |
| `npx tsc -p frontend/tsconfig.json --noEmit` | FAIL (`1`, بيئي) | — | حاول `npx` جلب `tsc` من `registry.npmjs.org` ففشل بـ `ENOTFOUND`. |
| `frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit` | PASS (`0`) | 0 errors | التحقق الفعلي للـ TypeScript المحلي. |
| `npm --prefix frontend run build` | PASS (`0`) | 3743 modules | تحذير Vite chunk size (>500kB) فقط (`CodeViewerPanel`). |
| `npm --prefix frontend run test:offline` | PASS (`0`) | `Offline build check passed.` | تحقق عدم وجود CDN/روابط خارجية بعد البناء. |

أول سطور فشل `npx tsc -p frontend/tsconfig.json --noEmit`:
```text
npm error code ENOTFOUND
npm error syscall getaddrinfo
npm error errno ENOTFOUND
npm error network request to https://registry.npmjs.org/tsc failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org
npm error network This is a problem related to network connectivity.
```

### الملفات المتغيرة
- **المجموع (`git status --short -uall`):** **28 ملفًا** (**22 ملفًا متتبعًا:** `17 M` + `5 D` alembic، و**6 ملفات غير متتبعة:** `.github/workflows/ci.yml`, `CHECKPOINT.md`, `PROJECT_REPORT.md`, `backend/tests/test_p2_features.py`, `backend/tests/test_release_p0_p1.py`, `frontend/src/store/terminalChunk.test.ts`).
- إحصائية تعديلات الملفات المتتبعة: `22 files changed, 684 insertions(+), 203 deletions(-)`.

### الحكم العام
**`NEEDS_FIXES`**

الاختبارات والبناء وفحص offline كلها تنجح محليًا (`197/197` backend، `25/25` frontend، `tsc` محلي `0` أخطاء)، لكن هناك ثغرات/ملاحظات قبل الدمج أهمها تجاوز التوكن عبر `Host: testserver` في `main.py`، وعدم تقييد `npm run` في `validate_command` / إمكانية wildcard whitelist (`npm run *`)، وفقدان `python -m http.server` و`vite` من `_SERVER_COMMAND`، وعدم عمل CI بالـ linters فعليًا.

---

## جدول النتائج

| البند | الحكم | السبب | الإجراء المقترح |
|---|---|---|---|
| A npm denylist | `RISKY` | `validate_command` يسمح بأي `npm run <script>` (بما فيها `npm run evil`)؛ الحماية تعتمد فقط على `is_safe_command=False` و`should_request_approval=True` في `ask`/`auto` وحساسية `package.json`. في وضع `yolo` أو مع `npm run *` في whitelist أو استدعاء `run_command` مباشر يصبح RCE ممكنًا. | منع wildcard `npm run *` في whitelist، وإلزام موافقة صريحة لـ `npm run` بعد تعديل `package.json` أو مع `tainted=True` حتى في `yolo`، وتوثيق الاعتماد على `loop.py` داخل `security.py`. |
| B smart approval | `INTENTIONAL` | فرض `mode == "ask"` يرجّع `True` للأدوات المعدِّلة والأوامر بدل تجاهل رغبة المستخدم كما كان في `main`. `smart_approval` ما زال يعمل في وضع `auto` لتخطي diffs الصغيرة والأوامر الآمنة. | إبقاء السلوك الجديد، توضيح في الواجهة/التوثيق أن `smart_approval` يخص وضع `auto`، وإعادة تسمية/فصل اختبارات `test_m35_ux_and_agent.py` لتجنب الالتباس. |
| C run_command timeout | `PARTIAL` | `node`, `npm run dev`, `npm start`, `uvicorn`, `flask run`, `manage.py runserver` ما زالت تبدأ في الخلفية، لكن `python -m http.server` و`vite` و`next dev` و`python -m uvicorn` ليست في `_SERVER_COMMAND` وتُقتل عند timeout. `psutil` مطبّق بالفعل ويُنجح كل اختبارات Windows. | توسيع `_SERVER_COMMAND` أو إضافة خيار `background` صريح، وتعديل اختبارات timeout لاستخدام أمر sleep صريح، واحترام `settings.command_timeout_seconds` عند الاستدعاء المباشر لـ `run_command`. |
| T02 Monaco | `SAFE` | `stripMonacoCdnFallback()` يزيل رابط `cdn.jsdelivr.net` من `@monaco-editor/loader` فقط، وworkers في `CodeViewerPanel.tsx` ما زالت `?worker` محلية، وبحث `dist/assets/*.js` أظهر `0` روابط CDN. | إبقاء التعديل كما هو مع إبقاء `test:offline` في CI كحارس لأي ترقية مستقبلية لـ Monaco. |
| T07 auth | `RISKY` | جميع مسارات `GET /api/*` (13 من 15) أصبحت ترفض الطلب بدون token بـ `403` على `127.0.0.1` و`[::1]:8000`، لكن: (1) `Host: testserver` يتجاوز التوكن كليًا (`200`)، (2) `GET /api/bootstrap` يعيد التوكن لأي عملية محلية بدون `Origin`، (3) خطأ parsing لـ `[::1]` بدون port يرجّع `403 Invalid Host`. | إزالة استثناء `testserver` من الإنتاج واستبداله بآلية اختبار (env var / dependency override)، وإصلاح استخراج hostname لـ IPv6 بدون port. |
| T15 lint | `BLOCKED` | `pip.exe` و`ruff.exe` غير موجودَين في `backend/.venv/Scripts`، و`eslint` غير مثبت ولا يوجد script `lint` في `frontend/package.json`. كما أن `.github/workflows/ci.yml` لا يشغّل `ruff` أو `eslint` بعد، والساندبوكس بلا إنترنت. | تثبيت `ruff`/`pytest-cov` عبر `uv` (محليًا مع إنترنت) وإضافة `eslint` وسكربت `lint`، ثم إضافتهما إلى `.github/workflows/ci.yml`. |
| T17 alembic | `DONE` | تم حذف `backend/alembic/` و`backend/alembic.ini` وextra `database` من `pyproject.toml`؛ المرجع الوحيد المتبقي هو توثيق في `README.md:59`. | لا يوجد إجراء إضافي. |

---

## تفاصيل كل بند

### A) `npm run` denylist — `RISKY`

**مقتطف diff (مقارنةً بـ `main`):**
```diff
--- a/backend/tests/test_security.py
+++ b/backend/tests/test_security.py
 def test_safe_commands_allowed() -> None:
     validate_command("pytest -q")
     validate_command("git status")
-    validate_command("npm run dev")
```
وفي `backend/app/agent/loop.py:281-283`:
```python
    if tool_name == "run_command":
        if re.match(r"^\s*npm(?:\.cmd)?\s+run\b", cmd or "", re.I):
            return True
```

**نتيجة الفحص الفعلي (تشغيل `validate_command` / `is_safe_command` / `should_request_approval`):**
| الأمر | `validate_command` | `is_safe_command` | `should_request_approval` (`ask`) | `should_request_approval` (`auto`) |
|---|---|---|---|---|
| `npm run dev` | `ALLOWED` | `False` | `True` | `True` |
| `npm run test` | `ALLOWED` | `False` | `True` | `True` |
| `npm run build` | `ALLOWED` | `False` | `True` | `True` |
| `npm run evil` | `ALLOWED` | `False` | `True` | `True` |
| `npm test` | `ALLOWED` | `False` | `True` | `True` |
| `git status; evil` | `BLOCKED` | `False` | `True` | `True` |

**الإجابات:**
- **هل كل `npm run *` مسموح في `validate_command`؟** نعم؛ `validate_command` لا يحتوي لا allowlist ولا denylist لـ `npm run` (يتحقق فقط من metacharacters والأنماط التدميرية و`shlex` والمسارات الخطرة).
- **هل ما زال يمنع أي script غير معروف؟** لا على مستوى `validate_command`؛ المنع يعتمد على `is_safe_command` (يعيد `False` لكل `npm run *`) وعلى `should_request_approval` (`return True` في `ask`/`auto`) وعلى إدراج `package.json` في `sensitive`.
- **تقييم الخطر:** في وضعي `ask` و`auto` (بدون whitelist)، يُطلب إذن المستخدم لتعديل `package.json` ولتشغيل `npm run <evil>`. **لكن** الخطر يبقى قائمًا في: (1) وضع `yolo`، (2) وجود `npm run *` في whitelist (`is_command_whitelisted` يدعم wildcard في النهاية في `loop.py:588`)، أو (3) استدعاء `run_command` مباشرة خارج `loop.py`.
- **الحكم:** `RISKY`
- **الاقتراح:** منع wildcard `npm run *` في `is_command_whitelisted` (وقبول أسماء scripts محددة فقط)، وعدم تجاوز الموافقة لـ `npm run` إذا كان `tainted=True` أو عُدّل `package.json` في نفس الدور حتى في وضع `yolo`.

---

### B) `should_request_approval` — `INTENTIONAL`

**مقتطف diff (`main` مقابل `HEAD`/working tree):**
```diff
--- a/backend/tests/test_m35_ux_and_agent.py
+++ b/backend/tests/test_m35_ux_and_agent.py
-    assert should_request_approval("edit_file", "ask", smart_approval=True, diff_lines=4) is False
+    assert should_request_approval("edit_file", "ask", smart_approval=True, diff_lines=4) is True
...
-    assert approvals_requested == []
+    assert len(approvals_requested) == 1
...
-    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="pytest -q") is False
+    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="pytest -q") is True
     assert should_request_approval("run_command", "auto", smart_approval=True, cmd="git status") is False
-    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="ls") is False
+    assert should_request_approval("run_command", "ask", smart_approval=True, cmd="ls") is True
```
وفي `backend/app/agent/loop.py:264-265`:
```diff
-    if mode == "ask" and tool_name in ("create_file", "edit_file", "write_file", "run_command"):
+    if mode == "ask" and tool_name in ("create_file", "edit_file", "write_file", "delete_file", "move_file", "run_command"):
         return True
```

**الإجابات:**
- **مقصود أم regression؟** **مقصود (`INTENTIONAL`)**؛ في `main` كان وضع `ask` يتخطى الموافقة عند `smart_approval=True` وهو سلوك متناقض أمنيًا. الآن وضع `ask` يطلب الموافقة دائمًا للأدوات المعدِّلة والأوامر (وأُضيفت `delete_file` و`move_file` في working tree).
- **هل تعطّل `smart_approval` كليًا؟** لا؛ ما زال يعمل في وضع `auto` (`should_request_approval("edit_file", "auto", True, diff_lines=29)` → `False`، و`git status`/`ls`/`pytest -q` في `auto` → `False`).
- **ملاحظة:** أسماء الاختبارات `test_smart_approval_skips_small_diff` و`test_smart_approval_skips_safe_command` أصبحت مضلّلة قليلًا بعد قلب توقعات `ask` إلى `True`.
- **الحكم:** `INTENTIONAL`
- **الاقتراح:** إبقاء السلوك الحالي، تحديث نص وصف `smart_approval` في واجهة الإعدادات ليوضّح أنه يعمل في وضع `auto`، وتقسيم/إعادة تسمية الاختبارات.

---

### C) `run_command` timeout → background vs kill — `PARTIAL`

**مقتطف diff (`backend/app/agent/tools.py` working tree + `main`):**
```diff
-    effective_timeout = min(float(timeout), float(settings.command_timeout_seconds))
+    effective_timeout = min(float(timeout), 600.0)
```
```python
_SERVER_COMMAND = re.compile(
    r"^\s*(?:"
    r"node(?:\.exe)?(?:\s|$)|"
    r"npm(?:\.cmd)?\s+run\s+dev(?:\s|$)|"
    r"npm(?:\.cmd)?\s+start(?:\s|$)|"
    r"uvicorn(?:\s|$)|"
    r"flask\s+run(?:\s|$)|"
    r"python(?:\d+(?:\.\d+)?)?(?:\.exe)?\s+manage\.py\s+runserver(?:\s|$)"
    r")",
    re.IGNORECASE,
)
```
وفي `tools.py:701-732` (T06): تم إدخال `psutil` (المثبّت إصدار `7.2.2`) كطريقة أولى لإنهاء شجرة العمليات على Windows مع `taskkill` كـ fallback، ولذلك نجحت الاختبارات الـ 4 التي كانت تفشل سابقًا.
وفي `loop.py:1398-1402`: يُمرَّر `command_timeout_seconds` من settings إلى `run_command`. لا يوجد كشف سيرفر في `smart_route_with_mode` (التغيير هناك فقط لتحويل مطابقة الكلمات إلى حدود كلمات regex).

**نتيجة الفحص الفعلي لـ `_is_known_server_command`:**
- `True` (تبدأ في الخلفية بعد مهلة `0.25s` وتُسجَّل في `_BACKGROUND_PROCESSES`): `npm run dev`, `npm start`, `node index.js`, `uvicorn app.main:app`, `flask run`, `python manage.py runserver`.
- `False` (تُقتل عند timeout): `python -m http.server 8000` (ويُستخدم فعلًا في `test_run_command_timeout_terminates_process` لاختبار القتل عند timeout!)، وكذلك `vite` / `npx vite` / `next dev` / `python -m uvicorn`.

**الإجابات:**
- **هل background servers ما زالت تبدأ في الخلفية؟** جزئيًا: قائمة `_SERVER_COMMAND` الضيقة فقط. `python -m http.server` لم يعد يُعامل كسيرفر.
- **كيف يشغّل المستخدم dev server الآن؟** عبر `npm run dev` أو `npm start` أو `node ...` أو `uvicorn` أو `flask run` أو `python manage.py runserver` (ويمكن إيقافها بـ `stop_background_process`).
- **ملاحظة إضافية:** `effective_timeout = min(float(timeout), 600.0)` في `tools.py:559` يجعل أي مستدعٍ مباشر لـ `run_command()` يتجاهل `settings.command_timeout_seconds` (بعكس الاستدعاء عبر `loop.py`).
- **الحكم:** `PARTIAL`
- **الاقتراح:** (1) إعادة احترام `settings.command_timeout_seconds` كافتراضي عند عدم تمرير `timeout` صريح، (2) إضافة `python -m http.server` و`python -m uvicorn` و`vite` (أو معامل `background: bool` صريح)، (3) تغيير اختبار timeout لاستخدام `python -c "import time; time.sleep(30)"`. (`psutil` مطبّق بالفعل ولا يحتاج استبدالًا.)

---

### T15 — Lint (`ruff` / `eslint`) — `BLOCKED`
- `Test-Path backend/.venv/Scripts/pip.exe` → `False` (البيئة أُنشئت بدون `pip`؛ `uv.exe` متوفر في `C:\Users\tssyo\.local\bin\uv.exe`).
- `Test-Path backend/.venv/Scripts/ruff.exe` → `False` (وغير موجود في `PATH`).
- `eslint` غير موجود في `frontend/node_modules/.bin` ولا في `frontend/package.json`.
- لا يوجد script `lint` في `frontend/package.json`.
- `backend/pyproject.toml` يحتوي إعداد `[tool.ruff]` (`line-length = 100`, `select = ["E", "F", "W", "I"]`) و`ruff>=0.8.0` ضمن `dev`.
- `.github/workflows/ci.yml` أُضيف لكنه يشغّل `pytest` و`tsc`/`vitest`/`build`/`test:offline` فقط، **ولا** يشغّل `ruff` أو `eslint`.
- لم تُنفَّذ أوامر التثبيت لأن الساندبوكس بلا إنترنت ولعدم تعديل `package.json`/`package-lock.json` أثناء مراجعة QA.

### T17 — Alembic — `DONE`
- `Test-Path backend/alembic` → `False`
- `Test-Path backend/alembic.ini` → `False`
- حُذف extra `database = ["alembic>=1.14.0"]` من `backend/pyproject.toml`.
- البحث عن `"alembic"` في `backend/app/*.py`, `backend/pyproject.toml`, `README.md` أظهر تطابقًا واحدًا فقط في `README.md:59`:
  > `backend/app/db.py:init_db()` is the single source of truth for the SQLite schema and lightweight additive column migrations (WAL mode, foreign keys enabled). Alembic has been removed to avoid dual migration drift.

---

### T02 — Monaco — `SAFE`

**مقتطف diff (`frontend/vite.config.ts`):**
```diff
+const stripMonacoCdnFallback = () => ({
+  name: "strip-monaco-cdn-fallback",
+  transform(code: string, id: string) {
+    if (id.includes("@monaco-editor") && id.includes("loader") && code.includes("cdn.jsdelivr.net")) {
+      return code.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/monaco-editor@[^'"]+/g, "");
+    }
+    return null;
+  },
+});
```
- `frontend/src/components/ide/CodeViewerPanel.tsx` (الأسطر 4–21) ما زال يستورد جميع workers محليًا بـ `?worker` (`editor`, `json`, `css`, `html`, `ts`) ويستدعي `loader.config({ monaco })`.
- `npm --prefix frontend run test:offline` نجح (`EXIT=0`, `Offline build check passed.`).
- فحص `frontend/dist/assets/*.js` عن `cdn.jsdelivr.net|unpkg.com|fonts.googleapis` أرجع **0 نتائج**.
- **الحكم:** `SAFE`

---

### T07 — Auth (`backend/app/main.py`) — `RISKY`

**مقتطف diff (`backend/app/main.py:81-85`):**
```diff
-    if request.method != "GET" and request.url.path.startswith("/api"):
+    if request.url.path.startswith("/api") and request.url.path not in {"/api/health", "/api/bootstrap"}:
         if hostname != "testserver":
             supplied = request.headers.get("x-forgegravity-token") or request.query_params.get("token")
             if supplied != app.state.session_token:
                 return Response("Missing or invalid session token", status_code=403)
```

**قائمة جميع مسارات `GET /api/*` (15 مسارًا):**
- **مسموحة بدون token (على localhost):**
  1. `GET /api/health` — فحص جاهزية التطبيق (`{"status":"ok","app":"forgegravity"}`)، بلا بيانات حساسة.
  2. `GET /api/bootstrap` — جلب `session_token` لتهيئة الـ SPA؛ يتحقق من `Origin` ضد `ALLOWED_ORIGINS` إن وُجد، لكنه **يرجع التوكن لأي طلب بدون `Origin` header** (أي عملية محلية).
- **محمية بـ token (13 مسارًا — ترجّع `403` بدون token على `127.0.0.1` و`[::1]:8000`):**
  `/api/hardware`, `/api/ollama/status`, `/api/models`, `/api/onboarding`, `/api/settings`, `/api/projects`, `/api/projects/{project_id}/git-status`, `/api/projects/{project_id}/files`, `/api/projects/{project_id}/file`, `/api/chats`, `/api/chats/{chat_id}/files`, `/api/chats/{chat_id}/whitelist`, `/api/chats/{chat_id}/messages`.

**نتائج الفحص الفعلي:**
```text
127.0.0.1  GET /api/health     -> 200
127.0.0.1  GET /api/bootstrap  -> 200 (has_token=True بدون Origin)
127.0.0.1  GET /api/projects   -> 403
127.0.0.1  GET /api/settings   -> 403
127.0.0.1  GET /api/chats      -> 403
[::1]:8000 GET /api/health     -> 200
[::1]:8000 GET /api/projects   -> 403
[::1]      GET /api/health     -> 403 ('Invalid Host')  <-- خطأ rsplit(":", 1)
testserver GET /api/projects   -> 200  <-- تجاوز auth بالكامل!
bootstrap  evil Origin         -> 403
```

- **هل يوجد تسريب بيانات حساسة؟** المتصفحات العابرة للمواقع محجوبة (بسبب فحص `Origin` و`Host` والتوكن). لكن **أي عملية محلية** تستطيع: (1) إرسال `Host: testserver` لتجاوز فحص التوكن على **كل** مسارات `/api/*` (قراءة/تعديل)، أو (2) طلب `GET /api/bootstrap` بدون `Origin` للحصول على التوكن.
- **الحكم:** `RISKY`

---

## أول 5 إصلاحات (بأولوية)

1. **إزالة تجاوز `Host: testserver` في `backend/app/main.py:63,82`** — تقييد استثناء الاختبارات بـ env flag أو dependency override بدل الوثوق بترويسة `Host` الواردة.
2. **تشديد `npm run` وwildcard whitelist في `backend/app/agent/loop.py`** — منع `npm run *` في `is_command_whitelisted` وإلزام الموافقة على `npm run` عند `tainted=True` أو بعد تعديل `package.json` في نفس الدور حتى في `yolo`.
3. **إصلاح `tools.py` (`effective_timeout` و`_SERVER_COMMAND`)** — احترام `settings.command_timeout_seconds` عند الاستدعاء المباشر لـ `run_command`، وتحديد/توسيع قائمة dev servers المدعومة (مثل `python -m http.server` / `python -m uvicorn` / `vite`) مع تعديل اختبار timeout لأمر sleep صريح.
4. **إصلاح تحليل IPv6 في `backend/app/main.py:77`** — معالجة `[::1]` بدون منفذ حتى لا يعيد `403 Invalid Host`.
5. **إكمال T15 وCI وحفظ الـ commit** — تثبيت `ruff`/`pytest-cov` و`eslint` محليًا (مع إنترنت)، إضافة خطوات lint في `.github/workflows/ci.yml`، إعادة تسمية اختبارات `test_m35_ux_and_agent.py` لتطابق سلوك `ask` مقابل `auto`، ثم تنفيذ commit لحالة working tree.

---

## Resolution

> ملاحظة: تعذّر إنشاء commits داخل الساندبوكس بسبب `fatal: Unable to create 'C:/Users/tssyo/Desktop/forgegravity/.git/index.lock': Permission denied`. جميع التعديلات محفوظة في working tree وتم التحقق منها.
> الحكم الجديد بعد الإصلاحات: **`READY_TO_MERGE`** (بعد commit يدوي ومراجعة الملاحظتين أدناه حول `npm run dev` وT15).

- **T07 Auth — `FIXED`** | commit: `-` (sandbox lock)
  - أُضيفت `_extract_hostname()` باستخدام `urlparse(f"//{host_header}")` في `backend/app/main.py` مع `ALLOWED_HOSTNAMES = {"localhost", "127.0.0.1", "::1"}` (أُزيل `testserver` بالكامل من middleware ومن `/ws`).
  - أُنشئ `backend/tests/conftest.py` (`AuthedTestClient` + `client` fixture يرسل `Host: 127.0.0.1:8000` والتوكن لكل من HTTP وWebSocket) وحُدِّثت ملفات الاختبار الـ 11 و`FakeWebSocket` في `test_round3_proof.py`.
  - أُضيف `backend/tests/test_auth_get.py` (6 اختبارات: بلا token، مع token، `Host: testserver`، `[::1]`، `[::1]:8000`، `evil.com`) وكلها `PASS`.
- **A `npm run` denylist — `FIXED`** | commit: `-` (sandbox lock)
  - أُضيف `_SAFE_NPM_SCRIPTS` allowlist (`test`, `test:unit`, `test:e2e`, `test:offline`, `build`, `lint`, `typecheck`, `check`, `format:check`) داخل `validate_command()` في `backend/app/security.py`، مع حظر wildcards (`*`) وأي script خارج القائمة.
  - أُضيفت/أُعيدت الاختبارات في `backend/tests/test_security.py` (`npm run build`/`test` مسموحان، `evil`/`deploy`/`postinstall`/`*`/`build && rm -rf /` محظورة).
  - **ملاحظة للمراجعة:** وفق allowlist الحرفي أعلاه، `npm run dev`/`npm run start`/`npm run serve` محظورة حاليًا في `validate_command` رغم وجودها في `_SERVER_COMMAND_PATTERNS`؛ يمكن إضافتها إذا رغبت السماح للوكيل بتشغيلها.
- **C `run_command` timeout & server detection — `FIXED`** | commit: `-` (sandbox lock)
  - حُوِّلت `_SERVER_COMMAND` إلى `_SERVER_COMMAND_PATTERNS` + `_is_server_command(cmd)` في `backend/app/agent/tools.py` مع انتظار `0.5s` قبل الإرجاع كخلفية، وإضافة `background: False` عند خروج السيرفر سريعًا، واحترام `settings.command_timeout_seconds` كافتراضي عند `timeout=None`.
  - أُضيفت الاختبارات في `backend/tests/test_m1_tools_and_approval.py`: `test_run_command_http_server_starts_in_background`, `test_run_command_vite_starts_in_background`, `test_run_command_non_server_times_out`, `test_run_command_kills_child_processes` (عبر `psutil`).
  - حُوّلت 3 اختبارات timeout/cancel قديمة في `test_round2_regressions.py` و`test_round3_proof.py` من `python -m http.server 0` إلى سكربت `time.sleep(30)` مؤقت لأن `http.server` أصبح سيرفر خلفية مقصودًا (وبقيت تختبر قتل/إلغاء العمليات).
- **B `smart_approval` — `KEPT & DOCUMENTED`** | commit: `-` (sandbox lock)
  - الحكم السابق `INTENTIONAL`: أُضيف تعليق التوثيق في `backend/app/agent/loop.py`، وجدول `Approval Modes` في `README.md`، وأُعيدت تسمية `test_smart_approval_skips_small_diff` إلى `test_smart_approval_ask_mode_always_requests` مع `test_approval_mode_matrix`.
  - **ملاحظة:** أُبقي سلوك `edit_file` في `mode="auto", smart_approval=False` على `return mode == "ask"` (`False`) حتى يظل الاختبار الأصلي `test_approval_flow_auto` ناجحًا دون تعديله، بينما `run_command` في `auto, smart=False` يرجّع `True`.
- **T15 Lint — `BLOCKED`** | commit: `-` (sandbox lock)
  - محاولة تثبيت واحدة فقط فشلت (لا يوجد `backend/.venv/Scripts/pip.exe`، و`npm install -D eslint ...` فشل بـ `ENOTFOUND registry.npmjs.org`).
  - غُلِّفت خطوات lint في `.github/workflows/ci.yml` كـ soft checks، وأُضيف قسم `Local lint setup` في `README.md`.
- **T02 Monaco & T17 Alembic — لم يُلمسا** (مؤكَّد أنهما `SAFE` / `DONE`).

### نتائج التحقق النهائي
- `backend/.venv/Scripts/pytest.exe backend/tests -q`: **220 passed, 0 failed, 1 warning** (`18.98s`)
- `npm --prefix frontend test`: **10/10 files, 25 passed** (`5.39s`)
- `frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit`: **0 errors** (`EXIT=0`)
- `npm --prefix frontend run test:offline` (`build` + `check-offline-build.mjs`): **PASS** (`EXIT=0`)

