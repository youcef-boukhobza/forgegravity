/**
 * Strip raw tool-call payloads (<tool_call>, fenced tool JSON, or {"name": ..., "arguments": ...})
 * from assistant text so internal tool invocation syntax never leaks into chat bubbles.
 */
export function stripRawToolJson(rawText: string): string {
  if (!rawText) return "";

  let cleaned = rawText
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, "")
    .replace(/Action\s*:\s*[A-Za-z0-9_-]+\s*(?:\r?\n)+\s*(?:Action\s+)?Input\s*:\s*\{[\s\S]*?\}/gi, "")
    .replace(/```(?:json)?\s*([\s\S]*?)\s*```/gi, (full, inner: string) => {
      if (inner.includes('"name"') && inner.includes('"arguments"')) {
        return "";
      }
      return full;
    });

  // Remove any standalone balanced JSON objects containing "name" and "arguments"
  let out = "";
  let i = 0;
  while (i < cleaned.length) {
    const start = cleaned.indexOf("{", i);
    if (start < 0) {
      out += cleaned.slice(i);
      break;
    }
    out += cleaned.slice(i, start);

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let j = start; j < cleaned.length; j += 1) {
      const ch = cleaned[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = j + 1;
          break;
        }
      }
    }

    if (end < 0) {
      // Unclosed trailing brace (e.g. partial tool JSON while streaming)
      const tail = cleaned.slice(start);
      if (tail.includes('"name"') || tail.includes('"arguments"') || /^\{\s*"name"?/.test(tail)) {
        break;
      }
      out += tail;
      break;
    }

    const candidate = cleaned.slice(start, end);
    let isToolJson = false;
    if (candidate.includes('"name"') && (candidate.includes('"arguments"') || candidate.includes('"args"'))) {
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        if (parsed && typeof parsed.name === "string" && ("arguments" in parsed || "args" in parsed)) {
          isToolJson = true;
        }
      } catch {
        isToolJson = true;
      }
    }

    if (!isToolJson) {
      out += candidate;
    }
    i = end;
  }

  return out.replace(/\n{3,}/g, "\n\n").trim();
}
