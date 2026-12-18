# PROJECT_REPORT — Forgegravity

> تقرير معماري وتقني مضغوط (حُلِّل **111** ملف مشروع / **21,894** سطرًا، مع استبعاد `node_modules`, `.git`, `dist`, `.venv`, `__pycache__`, `.pytest_cache`, `*.egg-info`, `package-lock.json`, `tsconfig.tsbuildinfo`).

## 1. نظرة عامة على المشروع
- **الهدف:** مساعد برمجة محلي (Local AI Coding Agent) بنمط chat-first يعمل بالكامل عبر **Ollama** بدون سحابة أو حسابات أو telemetry، مع أدوات ملفات وأوامر sandboxed وموافقات HITL وSnapshots via Git.
- **نوع التطبيق:** Local full-stack web app (FastAPI backend + React SPA frontend) يُشغَّل عبر CLI (`fg` / `forgegravity`) أو dev servers.
- **الحالة الحالية:** MVP متقدم / Release-hardening (الفرع الحالي `release-hardening` يتجاوز `main` بـ 4 مراحل تقسية أمنية وموثوقية وUX).

## 2. Tech Stack
- **اللغات:** Python `3.13.17` (`>=3.11` في `pyproject.toml`) | TypeScript `^5.6.3` (المثبت `tsc 5.9.3`) | Node.js `v24.20.0` (`>=20` في README).
- **Backend Frameworks & Libraries (المثبّتة فعليًا في `.venv`):**
  - `fastapi==0.165.2`, `uvicorn==0.55.0`, `websockets==17.4`
  - `ollama==0.6.5`, `httpx==0.29.0`
  - `sqlmodel==0.0.50`, `sqlalchemy==2.1.10`, `pydantic==2.14.4`, `pydantic-settings==2.16.4`
  - `nvidia-ml-py==13.615.71`, `psutil==7.2.2`
  - `alembic`: غير مثبّت (اختياري ضمن extra `database`), `amdsmi`: غير مثبّت (اختياري ضمن extra `hardware-amd`)
- **Frontend Frameworks & Libraries (`frontend/package.json`):**
  - `react ^18.3.1`, `react-dom ^18.3.1`, `zustand ^5.0.1`, `@tanstack/react-query ^5.60.0`
  - `tailwindcss ^4.0.0` (`@tailwindcss/vite`), `framer-motion ^11.11.0`, `lucide-react ^0.460.0`, `sonner ^1.7.0`, `cmdk ^1.1.1`, `@radix-ui/react-popover ^1.1.2`
  - `monaco-editor ^0.52.2`, `@monaco-editor/react ^4.7.0`, `react-diff-viewer-continued ^4.4.0`
  - `react-markdown ^10.1.0`, `remark-gfm ^4.0.1`, `rehype-highlight ^7.0.2`
  - `i18next ^27.2.11`, `react-i18next ^18.0.3`
  - خطوط محلية (offline): `@fontsource/inter ^5.1.0`, `@fontsource/jetbrains-mono ^5.1.0`
- **الأدوات (Build / Test / Lint / Package Manager):**
  - Backend: `setuptools>=68.0`, `pytest==9.2.0`, `pytest-asyncio==1.5.0`, بيئة `.venv` (بدون `pip` مثبّت داخلها، غالبًا `uv`)
  - Frontend: `npm 11.19.0`, `vite ^6.0.0`, `vitest ^5.1.2`, `@playwright/test ^1.65.2`, `jsdom ^31.0.1`
  - Linter / Formatter / Type-check CLI (مثل Ruff/MyPy/ESLint/Prettier): **غير موجود** (يُستخدم `tsc -b` فقط في `npm run build`).
- **قواعد البيانات / الخدمات الخارجية / APIs:**
  - SQLite محلي (`WAL` mode, `foreign_keys=ON`, `busy_timeout=5000`) داخل مجلد بيانات نظام التشغيل.
  - Ollama Local API (`http://localhost:11434`: `/api/version`, `/api/tags`, `/api/show`, SDK `chat`).
  - Git CLI محلي للـ snapshots و`undo`.
  - خدمات سحابية أو APIs خارجية: **غير موجود**.

## 3. هيكل المشروع
```text
forgegravity/
├── README.md                          # توثيق المتطلبات والتشغيل وأنماط الموافقة
├── .gitignore / .gitattributes        # قواعد Git ونهايات الأسطر
├── ntent backendteststest_round2...   # ⚠️ ملف عرضي مضاف بالخطأ (staged) في الجذر
├── backend/
│   ├── pyproject.toml                 # تعريف الحزمة والاعتماديات وأمرَي CLI (fg/forgegravity)
│   ├── alembic.ini & alembic/         # إعدادات migrations (0001_baseline, 0002_message_thinking)
│   ├── app/
│   │   ├── main.py                    # تطبيق FastAPI، middleware الأمان، WebSocket `/ws`، تقديم SPA
│   │   ├── cli.py                     # نقطة دخول CLI (`forgegravity` / `fg`)
│   │   ├── config.py                  # الإعدادات وحل مسار البيانات حسب OS
│   │   ├── db.py                      # محرك SQLite، WAL pragmas، migrations يدوية، seed
│   │   ├── models.py                  # جداول SQLModel (7 نماذج)
│   │   ├── security.py                # path sandbox، command denylist/allowlist، `SESSION_TOKEN`
│   │   ├── ollama_client.py           # عميل Ollama async للاكتشاف والبث وفحص `tools`/`num_ctx`
│   │   ├── hardware.py                # كشف GPU/VRAM/RAM (NVML, PyTorch, AMD, Metal, CPU)
│   │   ├── recommender.py             # تقدير VRAM وتصنيف النماذج واقتراح `num_ctx`
│   │   ├── routes/api.py              # جميع مسارات REST تحت `/api`
│   │   └── agent/
│   │       ├── loop.py                # حلقة ReAct اليدوية، smart routing، parsing، approvals، streaming
│   │       ├── tools.py               # أدوات الملفات والأوامر sandboxed وإدارة العمليات الخلفية
│   │       ├── prompts.py             # system prompts ومخططات الأدوات (native + text fallback)
│   │       └── git_snapshots.py       # snapshots عبر `refs/forgegravity/*` و`undo` الآمن
│   └── tests/                         # 15 ملف اختبار pytest (186 اختبارًا)
└── frontend/
    ├── package.json / vite.config.ts / tsconfig.json / playwright.config.ts
    ├── scripts/check-offline-build.mjs # فحص خلو `dist/` من روابط خارجية
    ├── e2e/smoke.spec.ts              # اختبار E2E وحيد (Playwright) بـ mocked APIs
    └── src/
        ├── App.tsx                    # غلاف التطبيق، bootstrap، hotkeys، مستمع WebSocket
        ├── i18n.ts & locales/{ar,en,fr}.json # دعم العربية (افتراضي RTL) والإنجليزية والفرنسية
        ├── api/{client,ws}.ts         # عميل REST مع token bootstrap + WebSocket مع reconnect
        ├── store/{appStore,eventRouter,eventDispatch}.ts # حالة Zustand + توجيه أحداث chat-scoped
        ├── components/chat/           # الشات، الشريط الجانبي، الإدخال، الموافقة، diff، markdown، thinking
        ├── components/ide/            # مستعرض الملفات، Monaco viewer، لوحة الطرفية
        ├── components/mascot/         # الشخصية التفاعلية Forge (SVG/animations/speech bubble)
        ├── components/models/         # ModelPickerPanel + HardwareCard
        ├── components/onboarding/     # معالج الإعداد الأولي (OnboardingWizard)
        ├── components/settings/       # ModelSettingsDialog (نماذج، وكيل، مظهر)
        ├── components/ui/             # CommandPalette, ErrorBoundary, KeyboardShortcuts, GlassButton
        ├── lib/                       # fuzzy, motion, sanitizeToolText, sound, vram, utils
        └── styles/{tokens.ts,animations.css}
```

## 4. المعمارية وتدفق البيانات
- **الاتصال العام:** `React SPA (Vite/dist)` ↔ `REST /api/*` (للـ CRUD والاكتشاف) + `WebSocket /ws` (للبث المباشر والأدوات والموافقات) ↔ `FastAPI` ↔ `SQLite` + `Ollama HTTP/SDK` + `Git/Subprocess (sandboxed)`.
- **المصادقة المحلية:** يجلب الـ frontend رمز `session_token` مؤقتًا من `GET /api/bootstrap` ويخزّنه في `sessionStorage`، ويرسله في `X-Forgegravity-Token` لطلبات التعديل (`POST/PATCH/DELETE`) وفي `?token=` لـ `/ws`.
- **دورة تنفيذ الوكيل (`run_react_loop`):**
  1. `main.py:/ws` يستقبل `send_message`، يحفظ رسالة المستخدم، يختار الوضع (`general` | `native` | `text_based`)، ويطلق task باسم `forge-agent:<chat_id>`.
  2. `loop.py` يبني `messages` (system + history + pinned files + attachments)، يُقلّم السياق (`_trim_context_messages`)، وينفّذ حتى `max_agent_iterations` (20) + دورة ملخص نهائية.
  3. أثناء البث: تصفية `<think>` عبر `_ThoughtTagFilter`، تجميع `token` (coalescing)، مهلة أول token (`180s`) ومهلة الخمول (`60s`).
  4. عند استدعاء أداة: تحقق من المعاملات (`validate_tool_arguments`) → فحص السياسة (`should_request_approval` + `tainted` + `command_whitelist`) → عند الحاجة إرسال `approval_request` والانتظار بـ `asyncio.Future` (مهلة `900s`) → إنشاء Git snapshot قبل أول كتابة في الدور → التنفيذ عبر `asyncio.to_thread` → بث `tool_result` أو `terminal_output`.
  5. الحفظ التدريجي للرسائل المولدة يتم عبر callback `persist_generated` ثم يُرسل `done`.
- **الأنماط المعمارية المستعملة:** Manual ReAct Loop (بدون LangChain/CrewAI)، Human-in-the-Loop (HITL) Async Futures، Chat-scoped Event Routing، Repository-level Path Sandboxing، Atomic File Writes (`mkstemp` + `fsync` + `os.replace`)، Orphan-safe Git Snapshots (`refs/forgegravity/<chat_id>/<turn>`).

## 5. الملفات الحرجة (Top 20)
| المسار | الدور | الحجم (أسطر) | ملاحظات |
|---|---|---:|---|
| `backend/app/agent/loop.py` | قلب الوكيل (ReAct loop، smart routing، parsing، approvals، thinking filter) | 1,488 | ملف ضخم أحادي الكتلة؛ أي خلل يكسر التنفيذ كله |
| `backend/app/routes/api.py` | جميع REST endpoints (26 route) | 816 | يدير الإعدادات، المشاريع، الشات، الملفات، الضغط، التراجع |
| `backend/app/agent/tools.py` | أدوات الملفات والأوامر وإدارة العمليات الخلفية | 809 | يحتوي دوال غير مكشوفة (`delete_file`, `move_file`, `grep`) |
| `frontend/src/store/appStore.ts` | متجر Zustand المركزي للحالة الكاملة | 808 | يحتوي ازدواجًا بين `messages` و`chatStates` |
| `frontend/src/components/models/ModelPickerPanel.tsx` | اختيار النماذج وتصنيف VRAM وبطاقة الهاردوير | 648 | واجهة حرجة في Onboarding وSettings |
| `frontend/src/App.tsx` | bootstrap، إدارة WebSocket، hotkeys، التوجيه بين الشاشات | 634 | يربط `forgeWs` بـ `dispatchWsEvent` و`appStore` |
| `frontend/src/components/settings/ModelSettingsDialog.tsx` | نافذة الإعدادات (نماذج / وكيل / مظهر / whitelist) | 609 | تعدّل الإعدادات المؤثرة على الأمان والوكيل |
| `backend/app/main.py` | FastAPI app، security middleware، `/ws` handler، SPA mount | 598 | نقطة الدخول؛ يدير `active_tasks` و`pending_approvals` |
| `frontend/src/components/chat/ChatSidebar.tsx` | قائمة الشات، التبديل، الحذف الجماعي، `hydrateMessages` | 580 | يحوّل رسائل SQLite إلى `ChatMessageItem` |
| `frontend/src/components/chat/ChatView.tsx` | عرض المحادثة، البث، التمرير، إشارات الحالة، التراجع | 477 | ينسق الإرسال والإلغاء و`ApprovalModal` |
| `frontend/src/components/chat/ProjectSwitcher.tsx` | فتح/تبديل المشاريع وتهيئة Git | 472 | يتعامل مع `confirm_broad_scope` |
| `frontend/src/components/chat/ChatInput.tsx` | إدخال الرسالة، المرفقات، `@file` mentions | 459 | يقيّد حجم المرفقات ويرسلها عبر WS |
| `frontend/src/components/chat/TopBar.tsx` | الشريط العلوي، اختيار النموذج، أزرار IDE والماسكوت | 365 | يظهر حالة WS ووضع الأداة |
| `frontend/src/components/chat/ApprovalModal.tsx` | نافذة الموافقة على الأوامر (Run/Skip/Reject + scope) | 322 | حرجة لأمان HITL وإدخال لوحة المفاتيح |
| `backend/app/hardware.py` | كشف GPU/VRAM/RAM عبر المنصات | 297 | يؤثر على توصيات النماذج و`num_ctx` |
| `frontend/src/api/client.ts` | عميل REST + `apiFetch` + session token + abort registry | 287 | أي خطأ يقطع التواصل مع `/api` |
| `backend/app/recommender.py` | تقدير VRAM وتصنيف النماذج (`perfect/tight/cpu_offload/too_big/no_tools`) | 263 | مرتبط بـ `ollama_client` و`loop.smart_route` |
| `backend/app/agent/prompts.py` | system prompts و`AGENT_TOOL_SCHEMAS` (8 أدوات) | 226 | مصدر الحقيقة لتوقيعات الأدوات |
| `backend/app/agent/git_snapshots.py` | إنشاء وتنظيف واسترجاع snapshots في `refs/forgegravity/` | 187 | يستخدم index مؤقت لتفادي إفساد staging للمستخدم |
| `backend/app/security.py` | `resolve_project_path`, `validate_command`, `is_safe_command`, `SESSION_TOKEN` | 189 | خط الدفاع الأمني الأول للنظام |

*(ملفات أمنية/بنيوية مهمة إضافية: `backend/app/ollama_client.py` (190)، `frontend/src/api/ws.ts` (186)، `backend/app/db.py` (155)، `frontend/src/store/eventRouter.ts` (124)، `backend/app/models.py` (91).)*

## 6. قاعدة البيانات / Models / Schema
- **المحرك:** SQLite عبر SQLModel (`PRAGMA foreign_keys=ON`, `journal_mode=WAL`, `busy_timeout=5000`).
- **الجداول (`backend/app/models.py`):**

| الجدول | المفتاح الأساسي | الحقول الرئيسية | العلاقات / ملاحظات |
|---|---|---|---|
| `projects` | `id` | `name`, `path` (unique, indexed), `last_opened`, `default_model` | أصل لـ `chats` |
| `chats` | `id` | `project_id` (nullable FK → `projects.id`), `title`, `model`, `compressed_backup`, `command_whitelist_json`, `created_at`, `updated_at` | `project_id=NULL` يعني General Chat |
| `messages` | `id` | `chat_id` (FK → `chats.id`), `role`, `content`, `tool_calls_json`, `tool_call_id`, `snapshot_sha`, `thinking`, `thinking_ms`, `tool_mode`, `created_at` | index مركب `(chat_id, id, created_at)` |
| `chat_files` | `(chat_id, path)` | `pinned` (bool) | ملفات `@mentioned` المثبتة لكل شات |
| `settings` | `key` | `value` (text) | key-value (ollama_url، model، approval_mode، language، whitelist، hardware cache) |
| `mascot_state` | `id` (`=1`) | `first_visit_done`, `enabled`, `sounds`, `intensity` | صف مفرد لحالة Forge |
| `models_cache` | `name` | `size_bytes`, `parameter_size`, `quantization`, `estimated_vram_gb`, `fit_class`, `suggested_context`, `supports_tools`, `last_seen` | يُعاد بناؤه عند كل استدعاء لـ `GET /api/models` |

- **Migrations:** نظام مزدوج! `db.py:init_db()` يطبّق تعديلات يدوية (`PRAGMA table_info` + `ALTER TABLE` + إعادة إنشاء جدول `chats` لإزالة `NOT NULL` عن `project_id`)، بينما `backend/alembic/versions/` يحتوي `0001_baseline.py` (فارغ) و`0002_message_thinking.py` (إضافة `thinking`/`thinking_ms` فقط، بدون `downgrade`).

## 7. الـ APIs / Routes / Endpoints
- **أمان عام:** فحص `Host` ضد `{localhost, 127.0.0.1, ::1, testserver}`. الطلبات غير `GET` تحت `/api/*` تتطلب `X-Forgegravity-Token` أو `?token=` (مع تجاوز `testserver`). طلبات `GET` لا تفحص التوكن.

### REST Endpoints (`backend/app/routes/api.py` + `main.py`)
| Method & Path | المدخلات | المخرجات / الدور | Auth |
|---|---|---|---|
| `GET /api/bootstrap` | `Origin` header | `{session_token}` | فحص Origin فقط |
| `GET /api/health` | — | `{status: "ok", app}` | Host فقط |
| `GET /api/hardware` | `?refresh=bool` | `HardwareProfile` + `last_checked` | Host فقط |
| `GET /api/ollama/status` | `?url=` | حالة الاتصال، نسخة Ollama، قائمة النماذج | Host فقط |
| `GET /api/models` | `?url=&refresh_hardware=bool` | `{models, hardware, pull_suggestions, url}` + تحديث `models_cache` | Host فقط |
| `POST /api/smart-route` | `{text, url?}` | `{model, reason, tool_mode}` | Token |
| `GET /api/onboarding` | — | حالة الإعداد والإعدادات وحالة الماسكوت | Host فقط |
| `POST /api/onboarding/complete` | `{ollama_url, selected_model, context_length, language}` | `{ok: true}` | Token |
| `GET /api/settings` | — | كل الإعدادات + `hardware_profile` + `mascot` | Host فقط |
| `PATCH /api/settings` | حقول اختيارية من `SettingsUpdateRequest` | الإعدادات المحدثة | Token |
| `GET /api/projects` | — | قائمة المشاريع مرتبة بـ `last_opened` مع `has_git` | Host فقط |
| `POST /api/projects` و`/open` | `{path, confirm_broad_scope}` | فتح/تسجيل مشروع (يرفض الجذور الواسعة بلا تأكيد) | Token |
| `GET /api/projects/{id}/git-status` | `id` | `{project_id, has_git, needs_git_init}` | Host فقط |
| `POST /api/projects/{id}/git-init` و`/init-git` | `id` | `{ok, has_git, sha}` | Token |
| `GET /api/projects/{id}/files` | `?q=&limit=200` (max 500) | `{project_id, files[]}` | Host فقط |
| `GET /api/projects/{id}/file` | `?path=` | محتوى الملف (مقصوص عند `256 KB`) + `language` + `truncated` | Host فقط |
| `GET /api/chats` | `?project_id=&general_only=bool` | قائمة `Chat` | Host فقط |
| `POST /api/chats` | `{project_id?, general_chat, title, model?}` | `Chat` منشأ | Token |
| `PATCH /api/chats/{id}` | `{model?, title?}` | `Chat` محدث | Token |
| `DELETE /api/chats/{id}` | `id` | `{ok, deleted_id}` + حذف Git snapshot refs | Token |
| `POST /api/chats/bulk-delete` | `{chat_ids[]}` | `{ok, deleted_count}` + تنظيف refs | Token |
| `POST /api/chats/{id}/reset` | `id` | حذف رسائل الشات فقط | Token |
| `POST /api/chats/{id}/undo` | `{sha, confirm_dirty}` | استرجاع snapshot أو `{requires_confirmation, diff}` | Token |
| `GET /api/chats/{id}/files` | `id` | قائمة `ChatFile` المثبتة | Host فقط |
| `POST /api/chats/{id}/files` | `{path, pinned}` | تثبيت/فك تثبيت ملف داخل الشات | Token |
| `POST /api/chats/{id}/compress` | `id` | تلخيص الرسائل القديمة مع حفظ `compressed_backup` | Token |
| `GET /api/chats/{id}/whitelist` | `id` | `{conversation_whitelist, global_whitelist}` | Host فقط |
| `GET /api/chats/{id}/messages` | `id` | قائمة `Message` مرتبة زمنيًا | Host فقط |

### WebSocket `/ws` (`backend/app/main.py`)
- **الحماية:** فحص `Origin` و`Host` + `token` (query أو header) ما عدا `testserver`.
- **Incoming types:** `ping`, `echo`, `send_message` (`chat_id, text, model, project_id, general_chat, attachments[], mentioned_files[], retry`), `approve` (`request_id, decision, scope, reason, edited_content`), `cancel` (`chat_id`), `switch_project` (`project_id`).
- **Outgoing types:** `pong`, `echo`, `chat_meta`, `token`, `thinking_delta`, `thinking_done`, `tool_call`, `tool_result`, `tool_parse_warning`, `approval_request`, `approval_expired`, `snapshot`, `git_warning`, `mascot_state`, `agent_status`, `terminal_output`, `iteration_limit`, `error`, `done`, `project_switched`. (ملاحظة: `terminal_chunk` معرَّف في `ws.ts` لكن لا يُرسل فعليًا من الباكإند.)

## 8. الواجهة الأمامية
- **الشاشات الرئيسية (بدون router URL؛ تبديل شرطي داخل `App.tsx`):**
  - شاشة تحميل أولية (`app.heating_up`).
  - `OnboardingWizard`: خطوات الاتصال بـ Ollama وكشف العتاد واختيار النموذج واللغة.
  - مساحة العمل الرئيسية: `TopBar` + `ChatSidebar` (محادثات / `FileExplorer`) + `ChatView` (مع `TerminalPanel` مدمج) + `CodeViewerPanel` (lazy-loaded مع Monaco) + `MascotController` (lazy-loaded).
  - حوارات/نوافذ: `ModelSettingsDialog` (3 تبويبات: `models`, `agent`, `appearance`), `CommandPalette` (`Ctrl+K`), `KeyboardShortcutsDialog` (`Ctrl+/`), `ApprovalModal`, `ProjectSwitcher`.
- **أهم الـ components:** `MessageBubble`, `StreamingMarkdown`, `ThinkingBlock`, `ToolCallCard`, `DiffViewer`, `ActivityTimeline`, `AgentStatusBar`, `ChatInput`, `ChatActivityIndicator`, `RunCommandModal` (re-export من `ApprovalModal`), `Forge`, `SpeechBubble`, `AppErrorBoundary`.
- **إدارة الحالة والـ Routing:**
  - `Zustand` (`useAppStore`) لحالة الواجهة والشات النشط والإعدادات والمحرر والطرفية والماسكوت.
  - `eventRouter.ts` + `eventDispatch.ts` لتوجيه أحداث WebSocket حسب `chat_id` وتخزين حالات الشات في `routerStateRef` / `chatStates`.
  - `@tanstack/react-query` مهيأ كـ `QueryClientProvider` في `App.tsx`، لكن لا توجد استعلامات `useQuery` رئيسية واضحة (الطلبات تتم عبر `apiFetch` مباشرة).
  - **i18n:** العربية افتراضيًا (`dir="rtl"`) مع الإنجليزية والفرنسية (`ar.json`, `en.json`, `fr.json` — 389 سطرًا لكل ملف).
  - **اختصارات لوحة المفاتيح:** `Ctrl+K` (Command Palette), `Ctrl+O` (Open Project), `Ctrl+,` (Settings), `Ctrl+/` (Shortcuts), `Ctrl+Shift+N` (New Chat), `Esc`.

## 9. الإعدادات والمتغيرات
- **ملفات Config المهمة:**
  - `backend/pyproject.toml` (dependencies, extras, CLI entrypoints, pytest config)
  - `backend/alembic.ini` & `backend/alembic/env.py`
  - `frontend/package.json`, `frontend/vite.config.ts` (proxy `/api`→`:8000` و`/ws`→`:8000`, manualChunks), `frontend/tsconfig.json` (`strict: true`, `noUnusedLocals`, `noUnusedParameters`), `frontend/playwright.config.ts`
- **متغيرات البيئة (أسماء فقط):**
  - `FORGEGRAVITY_DATA_DIR` (اختياري: تحديد مجلد بيانات SQLite)
  - `FORGEGRAVITY_DEFAULT_PROJECT` (يضبطه `cli.py` داخليًا من وسيط المسار)
  - متغيرات نظام يقرأها `config.py`: `APPDATA`, `XDG_DATA_HOME`
  - ملفات `.env` أو مفاتيح API خارجية: **غير موجود**
- **مفاتيح التخزين في المتصفح:**
  - `localStorage`: `forge.language`, `forge.smartForge`, `forge.enabled`, `forge.firstVisit`, `forge.performanceMode`, `forge.showThinking`
  - `sessionStorage`: `forgegravity_session_token`, `forge.dismissed`
- **خطوات التشغيل المختصرة:**
  - Backend: `cd backend` → تفعيل `.venv` → `pip install -e ".[dev]"` → `uvicorn app.main:app --reload` (أو `fg [project_path] [--host] [--port] [--no-browser] [--allow-network-bind]`)
  - Frontend: `cd frontend` → `npm install` → `npm run dev` (منفذ `5173`)
  - Build: `cd frontend` → `npm run build` (يخدمه الباكإند تلقائيًا من `frontend/dist` إن وُجد)
  - Offline check: `cd frontend` → `npm run test:offline`
  - Tests: `backend\.venv\Scripts\pytest.exe backend\tests` | `npm --prefix frontend test` | `npm --prefix frontend run test:e2e`
  - Deploy: **غير موجود** (تطبيق محلي فقط؛ لا يوجد Dockerfile أو إعدادات نشر).

## 10. الحالة الحالية — ما يعمل وما لا يعمل
- **الميزات المكتملة ✅:**
  - معالج الإعداد الأولي، كشف العتاد (GPU/VRAM/RAM)، اكتشاف نماذج Ollama وتصنيف ملاءمتها واقتراح `num_ctx`.
  - حلقة وكيل ReAct يدوية (حتى 20 دورة + ملخص نهائي) مع دعم native tool calling وtext-based fallback (`<tool_call>`, fenced JSON, classic ReAct, raw JSON) ووضع General Chat.
  - 8 أدوات مكشوفة: `list_dir`, `read_file`, `search_files`, `edit_file`, `create_file`, `write_file`, `run_command`, `stop_background_process`.
  - أمان مسارات sandboxed + حماية `.git` عند الكتابة + atomic writes + فحص hash عند `edit_file` + command denylist/allowlist + taint tracking + مسح متغيرات البيئة الحساسة في `run_command`.
  - أنماط موافقة (`ask` / `auto` / `yolo`) + smart approval + نوافذ Diff وCommand approval مع `scope` (once / conversation / global).
  - Git snapshots معزولة في `refs/forgegravity/*` + `undo` بتأكيد عند وجود تعديلات غير محفوظة + pruning (آخر 50) وتنظيف عند حذف الشات.
  - بث WebSocket حي مع thinking block، تجميع tokens، مهلات Ollama، إلغاء فوري، وإعادة اتصال بـ backoff.
  - IDE مدمج: `FileExplorer`، `CodeViewerPanel` (Monaco bundled محليًا بدون CDN)، `TerminalPanel`.
  - تعدد اللغات (AR/EN/FR) مع RTL، شخصيّة Forge التفاعلية، ضغط المحادثات (`compress`) مع backup، مرفقات، ملفات مثبتة (`@mention`).
- **الميزات الناقصة / غير مكتملة ⚠️:**
  - الأدوات `delete_file`, `move_file`, `grep` موجودة في `tools.py` لكن غير مسجلة في `AGENT_TOOL_SCHEMAS` أو `loop.py` (غير متاحة للوكيل).
  - بث الطرفية التدريجي (`terminal_chunk`) معرّف في `ws.ts` و`eventRouter.ts` لكن الباكإند يرسل `terminal_output` فقط بعد انتهاء الأمر.
  - لا يوجد زر أو endpoint لاسترجاع `compressed_backup` رغم حفظه في قاعدة البيانات.
  - لا يوجد إعداد CI/CD أو linter/formatter أو حزمة توزيع (Dockerfile / installer).
  - `alembic` غير مثبّت في `.venv` وملفات migration غير متزامنة مع كل تعديلات `db.py`.
- **Bugs معروفة / ملاحظات 🐞:**
  - 4 اختبارات `pytest` لإنهاء العمليات (`taskkill`) تفشل في بيئة Windows sandbox الحالية بسبب `ERROR: The user name or password is incorrect.` (سبب بيئي في صلاحيات `taskkill`، وليست مرتبطة بالاختبارات الـ 4 القديمة التي كانت في `.pytest_cache/v/cache/lastfailed`).
  - `frontend/src/App.tsx:614`: `<Toaster theme="dark" />` مثبت على الوضع الداكن حتى عند اختيار `light`.
  - `backend/app/main.py:139`: الدالة `emit() -> bool` تُرجع `None` عند `WebSocketDisconnect/RuntimeError`.
  - `frontend/scripts/check-offline-build.mjs:29`: الـ regex مكتوب بـ `https?:\\\\/\\\\/` مضاعفة الهروب، فلا يلتقط روابط `https://` العادية.
  - ملف عرضي غير مقصود staged في جذر المستودع: `ntent backendteststest_round2_regressions.py ...`.

## 11. TODO / FIXME / ملاحظات في الكود
**غير موجود** — لم يُعثر على أي تعليقات `TODO` أو `FIXME` أو `HACK` أو `XXX` في ملفات المشروع المصدرية (بعد استبعاد `backend/.venv` و`node_modules`).

| الملف | السطر | النص |
|---|---|---|
| — | — | غير موجود |

## 12. الاختبارات والجودة
- **Backend (`pytest`):**
  - 15 ملف اختبار، **186** اختبارًا.
  - النتيجة الفعلية الآن: **182 passed, 4 failed** (12.16s). الإخفاقات الأربعة كلها في `_terminate_process_tree` بسبب `taskkill` داخل الساندبوكس:
    - `test_m1_tools_and_approval.py::test_run_command_timeout_terminates_process`
    - `test_round2_regressions.py::test_run_command_timeout_leaves_no_child_process`
    - `test_round2_regressions.py::test_run_command_cancel_stops_child_process`
    - `test_round3_proof.py::test_timeout_kills_spawned_process_and_cleans_up_after_failure`
  - تحذيرات: `PytestDeprecationWarning` (`asyncio_default_fixture_loop_scope` غير مضبوط) + `StarletteDeprecationWarning`.
- **Frontend (`vitest`):**
  - 9 ملفات اختبار، **24/24 passed** (6.82s).
- **Frontend E2E (`playwright`):**
  - ملف واحد (`e2e/smoke.spec.ts`) يفحص تحميل الـ app shell بـ API mocks؛ لم يُشغَّل في هذا الفحص.
- **Type-check:** `tsc -p frontend/tsconfig.json --noEmit` → **نجاح كامل (0 أخطاء)** مع `strict: true`.
- **Coverage:** غير موجود (لا يوجد `pytest-cov` أو إعداد coverage في Vitest).
- **Lint / CI:** **غير موجود** (لا يوجد مجلد `.github/` ولا Ruff/MyPy/ESLint).

## 13. الفجوات والمخاطر (Gaps & Risks)
1. **تضخم `loop.py` (1,488 سطرًا):** يجمع 7 مسؤوليات (routing, approval policy, parsing, thought filtering, context trimming, token batching, loop execution) ما يصعّب الصيانة والاختبار المعزول.
2. **حفظ DB بدون تتبع (`main.py:460-463`):** `persist_generated` ينشئ `asyncio.create_task(asyncio.to_thread(save))` بلا await أو tracking؛ قد يحدث race condition عند استعلام `/messages` فور وصول `done` (اختبار `test_round3_proof.py:546` يضطر لعمل polling!).
3. **ثغرة محتملة عند تفعيل الدوال غير المكشوفة (`tools.py:413-434`):** `delete_file` و`move_file` تستدعيان `resolve_project_path` بدون `for_write=True` (غياب حماية `.git`).
4. **تسريب عملاء HTTP (`routes/api.py:155,176,219,745`):** إنشاء `OllamaClient` جديد في كل طلب REST بدون استدعاء `await client.aclose()`.
5. **سطح SSRF محلي في `?url=`:** مسارات `GET /api/ollama/status` و`GET /api/models` و`POST /api/smart-route` تقبل `url` مخصصًا بلا استدعاء `_validate_ollama_url` (مخفَّف حاليًا بكون الخادم مرتبطًا بـ loopback فقط).
6. **غياب المصادقة على طلبات `GET /api/*`:** تعتمد فقط على فحص `Host` header (وCORS لـ POST/Bootstrap)، ما يسمح بقراءة ملفات المشروع المفتوح من أي عملية محلية أو طلب GET محلي بدون توكن.
7. **ازدواج أنظمة Migrations:** `db.py` يقوم بالترحيل اليدوي بينما `alembic` غير مثبّت ومتخلف عن الـ schema الفعلي.
8. **ازدواج حالة المحادثات في الواجهة:** `appStore.ts` يجمع بين `messages` النشطة و`chatStates` (و`pendingApprovals`/`terminalEntries` من نوع `unknown[]`) مما يزيد هشاشة التبديل أثناء البث المتزامن.
9. **فحص offline معطّل فعليًا:** regex الهروب المزدوج في `check-offline-build.mjs:29` قد يعطي إيجابية كاذبة بنجاح الفحص.
10. **ملف staged عرضي وغياب CI/Lint:** وجود ملف باسم أمر PowerShell في الجذر + عدم وجود Ruff/ESLint/CI workflow + ثبات `command_timeout=60.0` في `loop.py:1390` بدل قراءته من `settings.command_timeout_seconds`.

## 14. آخر التطورات
- **الفروع الحالية:**
  - `* release-hardening` (عند `ebe833d`, متقدم بـ **4 commits** عن `origin/release-hardening`)
  - `main` (عند `152517b`, متزامن مع `origin/main`)
- **حالة working tree:** ملف واحد staged غير مقصود (`ntent backendteststest_round2_regressions.py ...`).
- **آخر 15 commit:**
  - `ebe833d` (2026-12-12) — Assert done events stay chat-scoped
  - `5cc7532` (2026-12-12) — Define repository line endings
  - `e1333c6` (2026-12-12) — Complete chat streaming and approval UX
  - `043a4cc` (2026-12-12) — Harden backend agent reliability
  - `33c2f3b` (2026-12-11) — Phase 3: improve tooling and UI reliability
  - `05839a6` (2026-12-08) — Phase 2: improve runtime reliability and data safety
  - `c567bb9` (2026-12-08) — Phase 1: harden security boundaries
  - `152517b` (2026-12-07) — QA & Stability: Fix Approval Modal, WebSocket Reconnect, Context Trimming, Error Boundary (81/81 tests)
  - `04a1f6f` (2026-12-07) — M5.2: Clean UI, Activity Timeline, Retry logic, 75/75 tests passing
  - `a699123` (2026-12-07) — M5.1: Fix JSON leak, prevent duplicate tools, sleek ToolCards, Monaco integration (72/72 tests)
  - `989d06f` (2026-12-07) — M3.9: Agentic File Creation, Mascot Transitions & Hover Fix (63/63 tests)
  - `2573566` (2026-12-07) — M3.8 complete: Clean UI, General Chat Mode, Mascot fixes, Agent Settings (60/60 tests)
  - `11c3339` (2026-12-07) — M3.5 complete: UI fixes, lucide icons, smart approval, create_file, responsive (58/58 tests)
  - `7ed6040` (2026-12-07) — M1 + M2 + M3 + Text-based Tool Calling complete (52/52 tests)
  - `4e98078` (2026-12-07) — M1 complete: edit_file, run_command, approval flow, diff viewer, git snapshots, undo (39/39 tests)

## 15. أي شيء مهم لم يُذكر أعلاه
- **حدود الأمان والحجم (`backend/app/config.py`):** الكتابة والمرفقات بحد `100 KB`، القراءة `5 MB`، الملفات المثبتة `@mention` بحد `50 KB`، مخرجات الأوامر `16 KB` لكل stream، نتائج البحث `50` نتيجة بمهلة `5s` وحد `10,000` ملف، حد القراءة في عارض IDE هو `256 KB`.
- **تضمين CSP محكم (`main.py:76`):** `default-src 'self'`, `script-src 'self'`, `font-src 'self'`, والسماح فقط بـ `connect-src 'self' ws: wss: http://localhost:11434 http://127.0.0.1:11434`.
- **حماية prompt injection الأساسية (`loop.py:748-758`):** وجود مرفقات يفعّل `tainted=True` تلقائيًا، وكذلك وجود عبارات حقن شائعة (إنجليزية وعربية) في نتائج الأدوات، مما يجبر وضع `auto` على طلب موافقة لكل كتابة/أمر.
- **Monaco workers:** مضمَّنة محليًا عبر Vite `?worker` imports داخل `CodeViewerPanel.tsx` لضمان العمل دون إنترنت.
- **ملاحظة Windows/CLI:** `cli.py` يرفض الربط على غير loopback إلا بتمرير `--allow-network-bind`. أما `run_command` في `tools.py` فيستخدم `taskkill /T /F /PID` على Windows و`killpg` على الأنظمة الشبيهة بـ Unix.
- **بداية سريعة لجلسة التطوير القادمة:** أول خطوتين منطقيتين هما تنظيف الملف العرضي الـ staged وإصلاح regex في `check-offline-build.mjs` + تتبّع `persist_generated` tasks في `main.py` قبل دمج `release-hardening` في `main`.
