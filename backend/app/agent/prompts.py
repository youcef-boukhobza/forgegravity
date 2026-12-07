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
