import { describe, expect, it } from "vitest";
import { routeEvent, type RouterState } from "./eventRouter";

const state = (): RouterState => ({
  chats: {
    7: { messages: [], isStreaming: false, agentStatus: "idle", agentStatusDetail: null, pendingApprovals: [], terminalEntries: [] },
  },
  activeChatId: 7,
  toasts: [],
  systemMessages: [],
});

describe("routeEvent", () => {
  it("routes an interleaved background-chat sequence without changing the active chat", () => {
    const s = state();
    s.chats[7].isStreaming = true;
    routeEvent({ type: "token", chat_id: 8, delta: "hello " }, s);
    routeEvent({ type: "token", chat_id: 8, delta: "world" }, s);
    routeEvent({
      type: "approval_request",
      chat_id: 8,
      request_id: "r1",
      call_id: "c1",
      tool_name: "run_command",
      args: {},
    }, s);
    routeEvent({ type: "done", chat_id: 8 }, s);

    expect(s.activeChatId).toBe(7);
    expect(s.chats[8].messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "hello world",
      isStreaming: false,
    });
    expect(s.chats[8].isStreaming).toBe(false);
    expect(s.chats[8].pendingApprovals).toHaveLength(1);
    expect(s.chats[7].isStreaming).toBe(true);
  });

  it("creates a toast and active system message for global errors", () => {
    const s = state();
    routeEvent({ type: "error", message: "Disconnected" }, s);
    expect(s.toasts).toContain("Disconnected");
    expect(s.chats[7].messages).toHaveLength(1);
    expect(s.chats[7].messages[0]).toMatchObject({
      role: "system",
      content: "Disconnected",
      isError: true,
    });
  });
});
