# Forgegravity

A local, chat-first AI coding assistant powered entirely by **Ollama**. No cloud, no accounts, no telemetry.

## Requirements

- **Python 3.11+**
- **Node.js 20+**
- **[Ollama](https://ollama.com/)** running locally (`http://localhost:11434`) with a tool-calling coding model pulled.

### Recommended Models (Tool Calling Supported)
Forgegravity requires models with Ollama **tool calling** support (`capabilities: tools`):
- `qwen2.5-coder:7b` (`ollama pull qwen2.5-coder:7b`)
- `qwen3:*` (e.g. `qwen3:8b`, `qwen3:14b`)
- `llama3.1:8b` (`ollama pull llama3.1:8b`)
- `mistral-nemo` (`ollama pull mistral-nemo`)

> Note: Models without tool calling (such as `deepseek-coder:6.7b`, `starcoder2:7b`, `codegemma:7b`, `yi-coder:9b`) are automatically flagged as unsupported (`no_tools`) in Forgegravity.

## Development Setup (M0)

### 1. Backend
```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
# source .venv/bin/activate

pip install -e ".[dev]"
pytest
uvicorn app.main:app --reload
```

Or launch with the CLI command after installing (`pipx install ./backend` or inside venv):
```bash
fg
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

## Milestones

- **M0 (Current):** Backend skeleton, SQLite persistence, sandboxed read-only tools (`list_dir`, `read_file`, `search_files`), manual ReAct loop, Glassmorphism + Molten design system, Onboarding screens 1–2, Forge mascot (idle, wave, thinking + Welcome overlay → peek), and streaming Chat UI.
- **M1 (Next):** `edit_file` + `run_command`, approval flow, diff viewer, git snapshots + Undo, full Forge mascot states.
- **M2:** Sidebar chats + SQLite history, project switcher + onboarding screen 3, Settings modal, Command palette (`Ctrl+K`).
- **M3:** Optional sounds, context warning + compaction, Tauri 2 desktop packaging.
# forgegravity
