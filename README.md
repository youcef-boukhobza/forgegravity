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

- **M0-M3:** Backend/SQLite foundation, tool calling, approval flow, chat history, project switching, settings and command palette.
- **Security pass:** Sandboxed writes, `.git` protection, atomic file writes, bounded search, secure Git snapshots and explicit-confirmation Undo.
- **Reliability pass:** Ollama stream timeouts, cancellable commands, tool argument validation, per-chat WebSocket routing and reconnect handling.
- **Premium UI:** Framer Motion transitions, reasoning display, per-chat state, responsive RTL-safe layouts and accessibility improvements.

## Approval modes

- **Ask:** Every `create_file`, `edit_file`, `write_file`, and `run_command` call requires approval.
- **Auto:** Smart approval applies; tainted turns require approval for write/command tools, and sensitive files/commands require review.
- **YOLO:** Writes and commands execute without approval, except the project `.git` write guard always remains enforced.
# forgegravity
