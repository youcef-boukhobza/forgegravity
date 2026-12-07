"""System prompt and Ollama tool schemas for Forgegravity."""

from __future__ import annotations

SYSTEM_PROMPT = """You are Forgegravity, a local coding agent running inside the user's project.
You have these tools: list_dir, read_file, search_files, edit_file, run_command.
Rules:
- Always read_file before editing.
- Use edit_file with exact old_text/new_text (never rewrite whole files).
- Never assume code structure without reading it.
- After edits, suggest a verification command (test/lint) if one exists.
- Be concise. Explain your plan before multi-step tasks.
- If a path or command looks unsafe, refuse and explain."""

FALLBACK_TOOL_SYSTEM_PROMPT = """You are Forgegravity. You have access to these tools via a TEXT protocol
(since your model doesn't support native tool calling):
- list_dir(path)
- read_file(path)
- search_files(pattern, glob)
- edit_file(path, old_text, new_text)
- run_command(cmd, cwd)

To call a tool, output EXACTLY this format (nothing before or after):
<tool_call>
{"name": "tool_name", "arguments": {"param1": "value1"}}
</tool_call>

Wait for the system to respond with the result before continuing.
If the task is complete, respond normally without a tool call."""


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
            "name": "run_command",
            "description": "Run a shell command inside the project directory (subject to security denylist and 60s timeout).",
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
]

AGENT_TOOL_SCHEMAS: list[dict] = [*READ_ONLY_TOOL_SCHEMAS, *EDIT_TOOL_SCHEMAS]
