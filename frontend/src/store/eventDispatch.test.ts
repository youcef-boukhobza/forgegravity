import { describe, expect, it, vi } from "vitest";
import type { WsIncomingEvent } from "@/api/ws";
import { isEventForChat } from "@/api/ws";
import appSource from "../App.tsx?raw";
import chatViewSource from "../components/chat/ChatView.tsx?raw";
import { dispatchWsEvent } from "./eventDispatch";
import { routeEvent, type RouterState } from "./eventRouter";

const createState = (): RouterState => ({
  chats: {
    7: {
      messages: [],
      isStreaming: false,
      agentStatus: "idle",
      agentStatusDetail: null,
      pendingApprovals: [],
      terminalEntries: [],
    },
  },
  activeChatId: 7,
  toasts: [],
  systemMessages: [],
});

describe("dispatchWsEvent", () => {
  it("routes background tokens and approvals, global errors, and done before active-chat filtering", () => {
    const state = createState();
    state.chats[7].isStreaming = true;
    const routed = vi.fn(routeEvent);
    const events: WsIncomingEvent[] = [
      { type: "token", chat_id: 8, delta: "a" },
      { type: "error", message: "offline" },
      {
        type: "approval_request",
        chat_id: 8,
        request_id: "r1",
        call_id: "c1",
        tool_name: "run_command",
        args: { cmd: "echo hi" },
      },
      { type: "done", chat_id: 8 },
    ];

    for (const event of events) {
      dispatchWsEvent(event, state, 7, routed);
    }

    expect(routed.mock.calls.map(([event]) => event.type)).toEqual([
      "token",
      "error",
      "approval_request",
      "done",
    ]);
    expect(state.chats[8].messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "a",
      isStreaming: false,
    });
    expect(state.chats[8].pendingApprovals).toHaveLength(1);
    expect(state.chats[8].isStreaming).toBe(false);
    expect(state.chats[7].isStreaming).toBe(true);
    expect(state.toasts).toContain("offline");
    expect(state.chats[7].messages.at(-1)).toMatchObject({
      role: "system",
      content: "offline",
      isError: true,
    });
  });

  it("routes background events even when the legacy active-chat predicate rejects them", () => {
    const event: WsIncomingEvent = { type: "token", chat_id: 8, delta: "background" };
    const state = createState();
    const routed = vi.fn(routeEvent);

    expect(isEventForChat(event, 7)).toBe(false);
    expect(dispatchWsEvent(event, state, 7, routed)).toBe(false);
    expect(routed).toHaveBeenCalledWith(event, state);
  });

  it("keeps App wired to the dispatcher and free of legacy event filtering", () => {
    expect(appSource).toContain("dispatchWsEvent(");
    expect(appSource).not.toContain("isEventForChat");
  });

  it("keeps App and ChatView subscriptions behind shallow selectors", () => {
    expect(appSource).toMatch(/useAppStore\(\s*useShallow\(/);
    expect(chatViewSource).toMatch(/useAppStore\(\s*useShallow\(/);
  });
});
