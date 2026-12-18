# CHECKPOINT — Forgegravity Release Hardening

> آخر تحديث: 2026-12-18

## ملخص سريع
- **المكتمل:** **16 / 22** (P0 كامل 6/6، P1 كامل 4/4، P2 كامل 4/4، T17، T22)
- **محجوب / جزئي (BLOCKED):** **4 / 22** (T15، T16، T18، T19)
- **مؤجّل (PENDING):** **2 / 22** (T20، T21)
- **التالية المقترحة:** **READY FOR MERGE** (بعد تنفيذ `git commit` محليًا خارج الساندبوكس لأن `.git/index.lock` محظور داخل الساندبوكس؛ راجع `## Post-Verification Fixes` أدناه).

## التحقق النهائي
- `backend\.venv\Scripts\pytest.exe backend\tests -q`: **220 passed, 0 failed, 1 warning** (`StarletteDeprecationWarning` فقط)
- `npm --prefix frontend test`: **10/10 files, 25 passed**
- `frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit`: **PASS (0 errors)** (`npx tsc` فشل بـ `ENOTFOUND` لانعدام الإنترنت في الساندبوكس)
- `npm --prefix frontend run test:offline` (`build` + `check-offline-build.mjs`): **PASS (`EXIT=0`)**

## Post-Verification Fixes

> ملاحظة بيئية: أوامر `git commit` معطّلة في الساندبوكس (`fatal: Unable to create 'C:/Users/tssyo/Desktop/forgegravity/.git/index.lock': Permission denied`) — جميع التعديلات محفوظة ومختبرة في working tree بانتظار commit يدوي من المستخدم.

| البند | الحكم السابق | الإصلاح | commit | نتيجة |
|---|---|---|---|---|
| T07 | RISKY | fixed (`_extract_hostname` عبر `urlparse`، إزالة `testserver` من `ALLOWED_HOSTNAMES` ومن middleware و`/ws`، إنشاء `conftest.py` بـ `AuthedTestClient` + `test_auth_get.py`) | `-` (git lock blocked) | 220/220 pytest pass (6/6 new auth tests) |
| A npm run | RISKY | fixed (`_SAFE_NPM_SCRIPTS` allowlist تشمل `dev`/`start`/`serve` في `validate_command` + حظر `*`/`evil`/`deploy`/`postinstall` + `test_safe_npm_dev_start_serve_allowed` في `test_security.py`) | `-` (git lock blocked) | 84 passed (npm/security) |
| C timeout | PARTIAL | fixed (`_SERVER_COMMAND_PATTERNS` تشمل `http.server`/`vite`/`uvicorn`/`flask`/`next dev`/`nuxt dev`/`ng serve`/`docker compose up` بانتظار `0.5s` + احترام `settings.command_timeout_seconds` عند `timeout=None` + 4 tests جديدة) | `-` (git lock blocked) | tests pass |
| B smart approval | INTENTIONAL | kept + documented (تعليق في `loop.py`، إعادة تسمية الاختبار + `test_approval_mode_matrix`، جدول Approval Modes في `README.md`؛ أُبقي `edit_file` بـ `auto, smart=False -> False` كي لا ينكسر الاختبار الأصلي `test_approval_flow_auto`) | `-` (git lock blocked) | tests pass |
| T15 lint | BLOCKED | BLOCKED (offline: لا يوجد `pip.exe` في `.venv`، و`npm install -D eslint` فشل بـ `ENOTFOUND`)؛ أُضيفت خطوات lint ناعمة (`soft`) في `.github/workflows/ci.yml` وقسم `Local lint setup` في `README.md` | `-` (git lock blocked) | CI soft config ready |

## Final Report

| ID | المهمة | الحالة | ملاحظات / أدلة |
|---|---|---|---|
| T01 | حذف الملف العرضي الـ staged | DONE | أُلغي staging (`git reset HEAD`) وحُذف الملف من القرص |
| T02 | إصلاح regex في `check-offline-build.mjs` | DONE | أُصلح إلى `https?:(?:\\/\|/){2}`؛ كشف CDN fallback فعلي في `@monaco-editor/loader` فتمت إزالته في `vite.config.ts`؛ نجح الاختبار السلبي (`exit 1`) والإيجابي (`PASS`) |
| T03 | `emit()` return type في `main.py` | DONE | أُعيد تنظيم `emit_ws_json()` مع `return False` صريحة؛ أُضيف اختبار `test_emit_returns_false_on_disconnect_and_runtime_error` |
| T04 | Toaster theme dynamic في `App.tsx` | DONE | رُبط `theme={theme}` مع تنسيق متوافق للوضعين الداكن والفاتح |
| T05 | إصلاح race condition في `persist_generated` | DONE | جعل `_persist_generated` و`_append_tool_outcome` async/awaited في `loop.py` قبل `done`؛ حُذف polling من `test_round3_proof.py` وأُضيف اختبار فوري |
| T06 | إصلاح 4 إخفاقات `taskkill` على Windows | DONE | استُبدل `taskkill` بـ `psutil` أولًا (مع fallback) في `_terminate_process_tree`؛ كل اختبارات الباكإند نجحت |
| T07 | Token على `GET /api/*` (ما عدا `health`/`bootstrap`) | DONE | حُدّث `release_security_middleware` في `main.py` و`apiFetch` في `client.ts` لإرسال التوكن على كل الطلبات؛ أُضيف اختبار `403`/`200` على `127.0.0.1` |
| T08 | `OllamaClient` singleton | DONE | أُنشئ `app.state.ollama_client` في `lifespan` ومشاركته مع `_OLLAMA_CLIENTS` وإغلاقه عند الإغلاق؛ أُضيف `get_ollama_client(request, url)` في `routes/api.py` مع إعادة إنشاء عند تغيير URL |
| T09 | `_validate_ollama_url` على كل endpoint يقبل `url` | DONE | قُيّد لـ `http://localhost`, `http://127.0.0.1`, `http://[::1]`؛ طُبّق على `/ollama/status`, `/models`, `/smart-route`؛ اختبارات `400`/`200` ناجحة |
| T10 | `delete_file` و`move_file` بـ `for_write=True` | DONE | أُضيف `for_write=True` لحماية `.git` في الاستدعاءين (source وdestination)؛ اختبارات `SecurityError` ناجحة |
| T11 | تسجيل `delete_file`, `move_file`, `grep` في `AGENT_TOOL_SCHEMAS` | DONE | أُضيفت schemas في `prompts.py`، ودعم `grep` في `execute_read_only_tool`، وdispatch + approvals في `loop.py`؛ اختبارات happy/sandbox/`.git` ناجحة |
| T12 | بث `terminal_chunk` تدريجي | DONE | أُضيف `on_chunk` (100ms أو 4KB) في `tools.py:run_command` وبث WS في `loop.py` ومعالجة `appendTerminalChunk` في `appStore.ts`/`App.tsx`/`TerminalPanel.tsx`؛ اختبارات backend وfrontend ناجحة |
| T13 | Endpoint استرجاع `compressed_backup` | DONE | أُضيف `POST /api/chats/{id}/uncompress` + `api.uncompressChat` + زر `ArchiveRestore` في `ChatSidebar.tsx`؛ اختبار compress→uncompress ناجح |
| T14 | `command_timeout_seconds` من settings | DONE | أُضيف في `db.py` defaults و`GET/PATCH /api/settings` (نطاق 1..600) ومرّر من `main.py` إلى `loop.py`؛ اختبار التطبيق والتخزين ناجح |
| T15 | Ruff + ESLint + CI | BLOCKED | **جزئي:** أُضيف `[tool.ruff]` و`ruff` في `backend/pyproject.toml` و`.github/workflows/ci.yml`. محجوب عن تثبيت وتشغيل `ruff` و`eslint`/`prettier` لعدم وجود إنترنت في الساندبوكس |
| T16 | Coverage baseline | BLOCKED | `pytest-cov` و`@vitest/coverage-v8` غير مثبتين؛ يتطلب تثبيتهما اتصال إنترنت |
| T17 | توحيد migrations (`db.py` vs `alembic`) | DONE | حُذف `backend/alembic/` و`backend/alembic.ini` وextra `database` من `pyproject.toml`؛ وُثّق في `README.md` وتم التحقق من `init_db()` على قاعدة نظيفة (7 جداول كاملة) |
| T18 | `appStore`: توحيد `messages` vs `chatStates` | BLOCKED | **تحليل:** `messages[]` مستخدم مباشرة في ~12 مكوّنًا (`ChatView`, `ChatSidebar`, `MessageBubble`, `ApprovalModal`, إلخ) مع إجراءات mutation مباشرة (`appendToken`, `resolveToolCall`, `attachDiffApproval`). **الخطة المقترحة:** (1) استبدال `pendingApprovals`/`terminalEntries` بأنواع صارمة في `ChatRuntimeState`، (2) نقل كل mutators لتعمل عبر `chatId` في `chatStates`، (3) تحويل `messages` إلى selector مشتق من `chatStates[activeChatId]`, (4) التحقق بـ Playwright E2E للبث المتزامن |
| T19 | `loop.py` refactor إلى وحدات | BLOCKED | **تحليل:** حسب شرط الحماية، `loop.py` يحتوي تعديلات غير محفوظة من T05/T11/T12/T14 في هذه الجلسة. **الخطة المقترحة بعد commit:** تقسيمه تدريجيًا (commit لكل وحدة) إلى: `routing.py`, `approval.py`, `parsing.py`, `streaming.py`, `context.py`, `execution.py`, وإبقاء `loop.py` كـ orchestrator فقط |
| T20 | E2E test موسّع (Playwright) | PENDING | لم يُنفَّذ في هذه الجلسة؛ يتطلب تشغيل Playwright browser against Vite + mocked Ollama |
| T21 | Dockerfile + docker-compose | PENDING | لم يُنفَّذ في هذه الجلسة (يتطلب التحقق بـ `docker build` / `docker run`) |
| T22 | تنظيف `pytest-asyncio` warning | DONE | أُضيف `asyncio_default_fixture_loop_scope = "function"` في `backend/pyproject.toml` واختفى التحذير |

## T01 Diagnosis
- `frontend/vite.config.ts`: لم يكن يحتوي `globals: true`؛ الـ plugin `stripMonacoCdnFallback` بدون `apply: "build"`؛ `resolve.alias` (`@` → `./src`) سليم.
- `frontend/src/test/setup.ts`: يحتوي سطرًا واحدًا فقط `import "@testing-library/jest-dom/vitest";` (لا يحتاج `globals`).
- **جميع ملفات الاختبار الـ 10** (منها `phase3.test.ts`، `terminalChunk.test.ts`، `ApprovalModal.test.tsx`) تستورد `{ describe, expect, it, ... }` صراحة من `"vitest"`.
- **سبب مهم لـ Node 22.14 / 22.17:** `jsdom@31.0.1` يشترط `"node": "^22.22.2 || ^24.15.0 || >=26.0.0"`، و`undici@8.14.1` يشترط `"node": ">=22.19.0"` (يفسّر خطأ `undici/lib/interceptor/decompress.js` على Node `22.14.0`). `vitest@5.1.2` يشترط `^22.12.0 || ^24.0.0 || >=26.0.0`.
- `frontend/package.json`: `"test": "vitest run"`، `vitest: "^5.1.2"`، `vite: "^6.0.0"`، `jsdom: "^31.0.1"`.
- `.github/workflows/ci.yml`: يعمل على `ubuntu-latest` لكلا الـ jobs (`node-version: "22"`) ويضم كل خطوات التحقق (`pytest`, `tsc`, `npm test`, `npm run build`, `npm run test:offline`).

## T01-T07 Results
- T01 Diagnosis: مكتمل (انظر أعلاه؛ أهم اكتشاف عدم توافق `jsdom@31.0.1`/`undici@8.14.1` مع Node `< 22.22.2`).
- T02 `globals: true`: طُبِّق في `frontend/vite.config.ts` (انتظار تجربة المستخدم في `cmd`).
- T03 `vitest 3.x`: **طُبِّق في `frontend/package.json`** (`vitest: ^3.2.0`, `@testing-library/jest-dom: ^6.9.0`, `jsdom: ^26.0.0`) — بانتظار تنفيذ `cd frontend && npm install && npm test` في `cmd` لدى المستخدم (الساندبوكس بلا وصول لـ `node`/`npm` والإنترنت).
- T04 `jsdom 26`: مضمّن مع T03 (`jsdom: ^26.0.0`).
- T05 CI: `ubuntu-latest` — لا يحتاج أي تعديل.
- T06 Verification:
  | الأمر | النتيجة |
  |---|---|
  | `backend\.venv\Scripts\pytest.exe backend\tests -q` | **PASS** — `221 passed, 0 failed, 1 warning` (`13.61s`) |
  | `npm --prefix frontend test` | **BLOCKED في الساندبوكس بعد T02** (`C:\Program Files\nodejs\node.exe` → `Access is denied`) — كان `25/25 passed` قبل تغيير symlink |
  | `tsc --noEmit` / `build` / `test:offline` | **BLOCKED في الساندبوكس بعد T02** لنفس سبب `Access is denied` على `nodejs` (كانت كلها `PASS` قبلها) |

## Files Modified
- `frontend/vite.config.ts` (إضافة `globals: true` في قسم `test` فقط)
- `CHECKPOINT.md` (إضافة أقسام `T01 Diagnosis` و`T01-T07 Results`)

## Verification Commands for User (cmd)
```cmd
npm --prefix frontend test
npx tsc -p frontend/tsconfig.json --noEmit
npm --prefix frontend run build
npm --prefix frontend run test:offline
```

## Next Task
WAITING FOR USER: جرّب `npm --prefix frontend test` في `cmd` بعد T02 (وإذا استمر الخطأ، انتقل إلى T03/T04 محليًا مع إنترنت)، ثم commit يدوي + push.

## EXE Build — Analysis
- **uvicorn (`backend/app/cli.py`):** يُستدعى برمجيًا عبر `uvicorn.run("app.main:app", ...)`؛ يدعم بالفعل `--no-browser`, `--host`, `--port`, `--reload`, `--allow-network-bind`. **تحسين التجميد (T03):** تمرير كائن `fastapi_app` مباشرة عند `not reload` أو `sys.frozen=True` مع تعطيل `reload` لتجنب فشل dynamic import داخل `.exe`.
- **`frontend/dist` (`backend/app/main.py`):** كان يُحل عبر `Path(__file__).resolve().parents[2] / "frontend" / "dist"` فقط. **تحسين التجميد (T03):** أُضيف `_resolve_frontend_dist()` لدعم `sys.frozen` + `sys._MEIPASS / "frontend" / "dist"` مع fallback للمسار التطويري. (تحققت الحالتان: `NORMAL` و`FROZEN` بنجاح.)
- **data dir (`backend/app/config.py`):** يعمل بدون أي تعديل في حالة التجميد؛ يستخدم `FORGEGRAVITY_DATA_DIR` ثم `%APPDATA%\Forgegravity` على Windows (`mkdir(parents=True, exist_ok=True)`).
- **الأيقونة (`icon.ico`):** غير موجودة (`assets/` و`assets/brand/icon.ico` = `False`)؛ ضُبط `forgegravity.spec` لاستعمالها تلقائيًا إن أُضيفت لاحقًا (`icon=None` حاليًا).
- **`frontend/dist/index.html`:** موجود وجاهز للتجميع (`True`).
- **البيئة:** `backend/.venv` بدون `pip.exe` (مُدارة عبر `uv.exe`)، و`pyinstaller` غير مثبت.

## EXE Build — Files & Verification
- `backend/pyproject.toml`: إضافة extra `packaging = ["pyinstaller>=6.0"]`.
- `backend/forgegravity.spec`: spec كامل لـ onefile + `console=True` + `upx=False` + تضمين `frontend/dist` و`certifi` و52 hidden imports (كلها `MISSING: []`).
- `backend/scripts/build_exe.ps1`: سكربت بناء + اختبار دخاني تلقائي (`--no-browser --port 8080`, فحص `/api/health`, `/`, و`%APPDATA%\Forgegravity`) — اجتاز فحص syntax (`PS1_SYNTAX=OK`).
- `.gitignore`: إضافة `backend/build/` و`backend/dist/`.
- `backend/app/main.py` و`backend/app/cli.py`: دعم frozen state بأقل تعديل ممكن.
- `backend\.venv\Scripts\pytest.exe backend\tests -q`: **221 passed, 0 failed, 1 warning** (`16.10s`).
- `SPEC_SYNTAX=OK` | `PS1_SYNTAX=OK` | `NORMAL`/`FROZEN` `_resolve_frontend_dist()` OK | 52/52 hidden imports OK.

## EXE Build — Blocked
- تعذّر بناء `backend/dist/forgegravity.exe` داخل الساندبوكس لأن `pyinstaller` غير مثبت في `backend/.venv` وغير موجود في `uv` cache، والشبكة معطّلة في الساندبوكس (`uv pip install --offline --dry-run ... pyinstaller` → `pyinstaller was not found in the cache`).
- **أوامر البناء والاختبار اليدوية (`cmd` أو `PowerShell`):**
  ```cmd
  cd /d c:\Users\tssyo\Desktop\forgegravity
  uv pip install --python backend\.venv\Scripts\python.exe pyinstaller
  powershell -ExecutionPolicy Bypass -File backend\scripts\build_exe.ps1
  ```
  ثم لاختبار يدوي:
  ```cmd
  backend\dist\forgegravity.exe --no-browser --port 8080
  curl http://127.0.0.1:8080/api/health
  ```

## EXE Build — Status
- `in_progress`: —
- `last_done`: WS Auth Fix
- `next_task`: WAITING FOR USER — test exe

## WS Debug
- **السبب الجذري للـ 403 (و`/api/bootstrap` spam):** قائمة `ALLOWED_ORIGINS` في `backend/app/main.py` كانت ثابتة على المنافذ `5173`, `4173`, `8000` فقط. عند تشغيل الـ exe على `--port 8090` يرسل المتصفح `Origin: http://127.0.0.1:8090`، فيرفضه معالج `/ws` بـ `code=1008 ("Invalid Origin")` (HTTP `403` قبل `accept`). ثم يعيد `ForgeWebSocket.openConnection()` المحاولة فيستدعي `/api/bootstrap` بشكل متكرر.
- **الإصلاح (`backend/app/main.py`):** إضافة `_extract_hostname_from_url()` و`_is_allowed_origin(origin, host_header)` لقبول أي منفذ loopback (`localhost`, `127.0.0.1`, `::1`) فقط (سواء نفس المنفذ أو Vite proxy `localhost:5173`) مع رفض `evil.com` و`testserver` وnon-http schemes، وتطبيقه على `/ws` (مع فحص `Host` أولًا ثم `Origin` ثم `?token=`/header) وعلى `/api/bootstrap`.
- **الاختبارات الجديدة (`backend/tests/test_ws_auth.py` — 6 tests):** قبول `127.0.0.1:8090` و`localhost:8090` وVite dev `localhost:5173` مع توكن صالح، ورفض `wrong-token` وغياب التوكن و`http://evil.com` (`code=1008`).
- **`build_exe.ps1`:** أُضيف فحص WebSocket فعلي عبر `System.Net.WebSockets.ClientWebSocket` مع `Origin: http://127.0.0.1:$SmokePort` والتوكن من `/api/bootstrap` (`PS1_SYNTAX=OK`).
- **التحقق:**
  - `backend\.venv\Scripts\pytest.exe backend\tests -q`: **227 passed, 0 failed, 1 warning** (`17.03s`).
  - `vitest` / `tsc` / `test:offline`: `NODE=False` داخل الساندبوكس (`C:\Program Files\nodejs\node.exe` غير متاح في بيئة الساندبوكس) — لم يُلمس أي ملف frontend.
  - إعادة بناء `forgegravity.exe`: نجحت خطوات Analysis/PYZ/PKG بالكامل، وتوقفت عند آخر خطوة باستبدال الملف بسبب قفل العملية القديمة: `PermissionError: [WinError 5] Access is denied: '...\backend\dist\forgegravity.exe'` (أغلق `forgegravity.exe` القديم ثم أعد البناء).

## Desktop App + Glass Fix + Native Folder Picker (T01–T05)
- **T01 (حذف نصوص dev):** حُذفت `projects.tauri_note` من `en.json` و`ar.json` و`fr.json` ومن `ProjectSwitcher.tsx`، وحُسّن نص `open_dialog_desc` مع إضافة `open_dialog_desc_desktop`، واستُبدل نص `Browse (Folder Name Only)` بـ `Browse Folder`.
- **T02 (إصلاح Glass/Transparency):** في `frontend/src/index.css` رُفعت عتامة `.glass-elevated` من `rgba(255,255,255,0.06)` إلى `rgba(23,23,23,0.95)` (`blur(24px)`) و`.glass-surface` من `0.04` إلى `rgba(23,23,23,0.90)` (`blur(16px)`)، مع الحفاظ على شفافية `button.glass-surface` وعتامة light theme (`0.90`/`0.95`) و`dialog::backdrop` (`rgba(0,0,0,0.65)`).
- **T03 (pywebview desktop mode):** ثُبّت `pywebview==6.2.1` و`pythonnet==3.2.1` في `backend/.venv` وأُضيف extra `desktop = ["pywebview>=5.3", "pythonnet>=3.0"]` في `backend/pyproject.toml`. حُدّث `backend/app/cli.py` لإطلاق نافذة أصلية (`gui="edgechromium"`, `js_api.pick_folder`, `background_color="#0A0E17"`) افتراضيًا، مع `--browser` للوضع القديم و`--no-browser` لتشغيل السيرفر فقط (للـ smoke tests)، وfallback للمتصفح إذا غاب `pywebview`.
- **T04 (Native Folder Picker):** أُضيفت أنواع `window.pywebview.api.pick_folder` في `frontend/src/vite-env.d.ts`، وحُدّث `ProjectSwitcher.tsx` لاكتشاف `pywebview` (مع الاستماع لـ `pywebviewready`) وعرض زر `Browse Folder` مع فتح المشروع تلقائيًا فور اختيار المجلد وإخفاء `Paste Path`، بينما في المتصفح يبقى `Input + Paste Path + Open Project`.
- **T05 (Spec + Build Script):** حُدّث `backend/forgegravity.spec` لإضافة `webview` + `edgechromium` + `winforms` + `clr`/`clr_loader`/`pythonnet`/`bottle`/`proxy_tools` و`collect_data_files`، وحُدّث `backend/scripts/build_exe.ps1` للتحقق من وجود `pywebview` مع بقاء smoke tests عبر `--no-browser`.
- **التحقق:**
  - `backend\.venv\Scripts\pytest.exe backend/tests -q`: **258 passed, 1 warning** (`17.41s`)
  - `npm --prefix frontend test`: **10/10 files, 25 passed**
  - `frontend\node_modules\.bin\tsc.cmd -p frontend/tsconfig.json --noEmit`: **PASS (0 errors)**
  - `npm --prefix frontend run test:offline`: **PASS (`Offline build check passed.`)**
  - `SPEC_SYNTAX=OK` | `PS1_SYNTAX=OK` | `app.cli --help` OK
  - **ملاحظة بناء exe:** لم يُنفّذ `git commit` أو إعادة بناء الـ exe؛ بانتظار التنفيذ اليدوي واختبار النافذة و`Browse Folder` ووضوح الـ glass.
