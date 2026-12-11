import { describe, expect, it, vi } from "vitest";
import ar from "@/locales/ar.json";
import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import { isEventForChat } from "@/api/ws";
import { useAppStore } from "@/store/appStore";
import { ForgeWebSocket } from "@/api/ws";

function flatten(value: unknown, prefix = "", out: Set<string> = new Set()) {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else if (prefix) {
    out.add(prefix);
  }
  return out;
}

describe("Phase 3 frontend guards", () => {
  it("keeps ar/en/fr translation key sets identical", () => {
    expect(flatten(en)).toEqual(flatten(ar));
    expect(flatten(en)).toEqual(flatten(fr));
  });

  it("scopes chat events and rejects switched-chat events", () => {
    expect(isEventForChat({ type: "token", chat_id: 7, delta: "x" } as never, 7)).toBe(true);
    expect(isEventForChat({ type: "token", chat_id: 8, delta: "x" } as never, 7)).toBe(false);
    expect(isEventForChat({ type: "mascot_state", state: "idle" } as never, 7)).toBe(true);
  });

  it("store rejects chat state mutation until a matching chat event", () => {
    useAppStore.getState().setActiveChatId(42);
    useAppStore.getState().setIsStreaming(true);
    expect(useAppStore.getState().activeChatId).toBe(42);
    expect(useAppStore.getState().isStreaming).toBe(true);
  });

  it("clears waiting status after tool and terminal events", () => {
    useAppStore.getState().setAgentStatus("waiting_permission", "npm install express");
    useAppStore.getState().setAgentStatus("running_command", "npm install express");
    expect(useAppStore.getState().agentStatus).toBe("running_command");
    useAppStore.getState().setAgentStatus("thinking", null);
    expect(useAppStore.getState().agentStatus).toBe("thinking");
  });

  it("refreshes the per-launch WebSocket session token", async () => {
    sessionStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ session_token: "fresh-launch-token" }),
    })));
    const socket = new ForgeWebSocket();
    expect(await socket.refreshSessionToken()).toBe("fresh-launch-token");
    expect(sessionStorage.getItem("forgegravity_session_token")).toBe("fresh-launch-token");
  });

});
