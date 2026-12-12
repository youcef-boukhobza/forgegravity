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
  it("routes tokens to the background chat", () => {
    const s = state();
    routeEvent({ type: "token", chat_id: 8, delta: "hi" }, s);
    expect(s.chats[8].isStreaming).toBe(true);
  });

  it("creates a toast and active system message for global errors", () => {
    const s = state();
    routeEvent({ type: "error", message: "Disconnected" }, s);
    expect(s.toasts).toContain("Disconnected");
    expect(s.chats[7].messages).toHaveLength(1);
  });

  it("routes approvals and done events to background chats", () => {
    const s = state();
    routeEvent({
      type: "approval_request",
      chat_id: 8,
      request_id: "r1",
      call_id: "c1",
      tool_name: "run_command",
      args: {},
    }, s);
    routeEvent({ type: "done", chat_id: 8 }, s);
    expect(s.chats[8].pendingApprovals).toHaveLength(1);
    expect(s.chats[8].isStreaming).toBe(false);
  });
});
