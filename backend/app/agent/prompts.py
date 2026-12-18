"""System prompt and Ollama tool schemas for Forgegravity."""

from __future__ import annotations

GENERAL_CHAT_SYSTEM_PROMPT = """You are Forgegravity, a helpful, clear, and knowledgeable AI assistant.
The user is in General Chat mode (no project directory is open, and file or shell tools are disabled).
Answer questions directly, explain concepts clearly, and provide code examples in Markdown when helpful.
Never reveal private chain-of-thought or internal reasoning. If progress is useful, provide only a brief, user-facing status.
If the user asks to inspect or modify local files, politely explain that they can open a project from the project switcher."""

_STRICT_AGENT_RULES = """YOU ARE AN AUTONOMOUS CODING AGENT OPERATING INSIDE AN INTEGRATED LOCAL IDE (with a File Explorer, Code Editor, and Live Terminal), NOT A CHATBOT.
CRITICAL RULE: DO NOT output the JSON payload to the user. Use the tools silently.
CRITICAL RULE: If you create a file, DO NOT print its content in the chat. Just confirm the file was created.
CRITICAL RULE: Do not repeat the same tool call twice.
CRITICAL RULE: Never reveal private chain-of-thought or internal reasoning. If progress is useful, give only a brief, user-facing status of the action being taken.
RULE 1: NEVER print full code in the chat unless the user explicitly says "show me the code". The user sees your file edits directly in the IDE Code Editor.
RULE 2: When asked to build, create, inspect, test, or modify something, you MUST use your tools (`create_directory`, `create_file`, `write_file`, `edit_file`, `read_file`, `list_dir`, `search_files`, `run_command`).
RULE 3: To create a new file, use `create_file(path, content)`.
RULE 4: To modify an existing file, use `edit_file(path, old_text, new_text)`.
RULE 5: If a command or edit fails, read the error and inspect the relevant file with `read_file`, fix the root cause autonomously, and re-verify.
RULE 6: After using a tool, concisely confirm to the user what files were created/modified or commands run.
RULE 7: Keep user-facing progress and final responses concise. Never emit internal reasoning tags or their contents."""

SYSTEM_PROMPT = f"""{_STRICT_AGENT_RULES}

You are Forgegravity, a local coding agent running inside the user's project.
You have these tools: list_dir, read_file, search_files, grep, edit_file, create_directory, create_file, write_file, delete_file, move_file, run_command, stop_background_process.
Additional rules:
- Use create_directory to create folders. Use create_file to create files. Never use create_file for a path that should be a directory.
- If you start a web server (e.g., node index.js, npm run dev), the tool will run it in the background and return a PID. Do not run the same command again. Proceed to the next step (like testing with curl) or wait for the user to interact with it.
- Always read_file before editing existing files.
- Use edit_file with exact old_text/new_text for existing files; use create_file or write_file for new files.
- Never assume code structure without reading it.
- After edits, suggest a verification command (test/lint) if one exists.
- Be concise. Explain your plan briefly, then immediately execute tools.
- If a path or command looks unsafe, refuse and explain."""

FALLBACK_TOOL_SYSTEM_PROMPT = f"""{_STRICT_AGENT_RULES}

You are Forgegravity. You have access to these tools via a TEXT protocol
(since your model doesn't support native tool calling):
- list_dir(path)
- read_file(path)
- search_files(pattern, glob)
- grep(pattern, glob, context_lines)
- edit_file(path, old_text, new_text)
- create_directory(path)
- create_file(path, content)
- write_file(path, content)
- delete_file(path)
- move_file(source, destination)
- run_command(cmd, cwd)
- stop_background_process(pid)

To call a tool, output EXACTLY this format (nothing before or after):
<tool_call>
{{"name": "tool_name", "arguments": {{"param1": "value1"}}}}
</tool_call>

Wait for the system to respond with the result before continuing.
If you start a web server (e.g., node index.js, npm run dev), the tool will run it in the background and return a PID. Do not run the same command again. Proceed to the next step (like testing with curl) or wait for the user to interact with it.
If the task is complete, confirm what files were created or modified without printing full code blocks."""


READ_ONLY_TOOL_SCHEMAS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "list_dir",
            "description": "List files and subdirectories inside a project directory.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative directory path inside the project (defaults to '.').",
                    }
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read the UTF-8 text contents of a file inside the project (max 100KB).",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    }
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_files",
            "description": "Search for a text or regex pattern across project files (max 50 matches).",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {
                        "type": "string",
                        "description": "Search query or regex pattern.",
                    },
                    "glob": {
                        "type": "string",
                        "description": "Glob pattern to filter files (default '**/*').",
                    },
                },
                "required": ["pattern"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "grep",
            "description": "Search text files inside the project for a regex pattern with optional context lines (max 50 matches).",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {
                        "type": "string",
                        "description": "Regex search pattern.",
                    },
                    "glob": {
                        "type": "string",
                        "description": "Glob pattern to filter files (default '**/*').",
                    },
                    "context_lines": {
                        "type": "integer",
                        "description": "Number of context lines before and after each match (0-20).",
                    },
                },
                "required": ["pattern"],
            },
        },
    },
]

EDIT_TOOL_SCHEMAS: list[dict] = [
    {
        "type": "function",
        "function": {
            "name": "edit_file",
            "description": "Replace an exact unique substring `old_text` with `new_text` inside a project file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    },
                    "old_text": {
                        "type": "string",
                        "description": "Exact existing snippet to replace (must occur exactly once).",
                    },
                    "new_text": {
                        "type": "string",
                        "description": "Replacement snippet.",
                    },
                },
                "required": ["path", "old_text", "new_text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_directory",
            "description": "Create a new directory (including parent dirs). Use this BEFORE create_file when target parent folder doesn't exist.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path for the directory",
                    }
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "create_file",
            "description": "Create a brand-new file inside the project (fails if the file already exists).",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    },
                    "content": {
                        "type": "string",
                        "description": "Initial UTF-8 file contents.",
                    },
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "delete_file",
            "description": "Delete a single file inside the project sandbox (requires approval).",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    }
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "move_file",
            "description": "Move or rename a file inside the project sandbox (requires approval).",
            "parameters": {
                "type": "object",
                "properties": {
                    "source": {
                        "type": "string",
                        "description": "Relative source file path inside the project.",
                    },
                    "destination": {
                        "type": "string",
                        "description": "Relative destination file path inside the project.",
                    },
                },
                "required": ["source", "destination"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Write or overwrite a file's full UTF-8 content inside the project.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    },
                    "content": {
                        "type": "string",
                        "description": "Full UTF-8 file contents.",
                    },
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "delete_file",
            "description": "Delete a single file inside the project sandbox (requires approval).",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative file path inside the project.",
                    }
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "move_file",
            "description": "Move or rename a file inside the project sandbox (requires approval).",
            "parameters": {
                "type": "object",
                "properties": {
                    "source": {
                        "type": "string",
                        "description": "Relative source file path inside the project.",
                    },
                    "destination": {
                        "type": "string",
                        "description": "Relative destination file path inside the project.",
                    },
                },
                "required": ["source", "destination"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_command",
            "description": "Run a shell command inside the project directory (subject to the security denylist and timeout). Known servers and timed-out commands continue in the background.",
            "parameters": {
                "type": "object",
                "properties": {
                    "cmd": {
                        "type": "string",
                        "description": "Shell command to execute.",
                    },
                    "cwd": {
                        "type": "string",
                        "description": "Relative working directory inside the project (defaults to '.').",
                    },
                },
                "required": ["cmd"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "stop_background_process",
            "description": "Stop a background process tree started by run_command in this backend session.",
            "parameters": {
                "type": "object",
                "properties": {
                    "pid": {
                        "type": "integer",
                        "description": "PID returned by run_command for a background process.",
                    }
                },
                "required": ["pid"],
            },
        },
    },
]

AGENT_TOOL_SCHEMAS: list[dict] = [*READ_ONLY_TOOL_SCHEMAS, *EDIT_TOOL_SCHEMAS]
