import type { WsIncomingEvent } from "@/api/ws";
import type { ChatMessageItem, ChatRuntimeState } from "@/store/appStore";

export interface RouterState {
  chats: Record<number, ChatRuntimeState>;
  activeChatId: number | null;
  toasts: string[];
  systemMessages: unknown[];
}

const ensureChat = (state: RouterState, chatId: number): ChatRuntimeState => {
  if (!state.chats[chatId]) {
    state.chats[chatId] = {
      messages: [],
      isStreaming: false,
      agentStatus: "idle",
      agentStatusDetail: null,
      pendingApprovals: [],
      terminalEntries: [],
    };
  }
  return state.chats[chatId];
};

function currentAssistantMessage(chat: ChatRuntimeState): ChatMessageItem {
  const last = chat.messages.at(-1);
  if (last?.role === "assistant" && last.isStreaming) return last;
  const message: ChatMessageItem = {
    id: `routed-${Date.now()}-${Math.random()}`,
    role: "assistant",
    content: "",
    isStreaming: true,
  };
  chat.messages.push(message);
  return message;
}

export function routeEvent(evt: WsIncomingEvent, state: RouterState): RouterState {
  const chatId = "chat_id" in evt ? evt.chat_id : undefined;
  if (chatId === undefined || chatId === null) {
    if (evt.type === "error") {
      state.toasts.push(evt.message);
      if (state.activeChatId !== null) {
        const chat = ensureChat(state, state.activeChatId);
        chat.messages.push({
          id: `system-${Date.now()}-${Math.random()}`,
          role: "system",
          content: evt.message,
          isError: true,
        });
      }
    }
    return state;
  }

  const chat = ensureChat(state, chatId);
  switch (evt.type) {
    case "token": {
      chat.isStreaming = true;
      const message = currentAssistantMessage(chat);
      message.content += evt.delta;
      break;
    }
    case "thinking_delta": {
      const message = currentAssistantMessage(chat);
      message.thinking = (message.thinking ?? "") + evt.delta;
      break;
    }
    case "thinking_done": {
      const message = currentAssistantMessage(chat);
      message.thinkingMs = evt.duration_ms;
      break;
    }
    case "done":
      chat.isStreaming = false;
      chat.agentStatus = "idle";
      chat.agentStatusDetail = null;
      if (chat.messages.at(-1)?.role === "assistant") {
        chat.messages.at(-1)!.isStreaming = false;
      }
      break;
    case "tool_result":
      chat.pendingApprovals = chat.pendingApprovals.filter(
        (approval) =>
          typeof approval !== "object" ||
          approval === null ||
          !("call_id" in approval) ||
          approval.call_id !== evt.call_id
      );
      break;
    case "agent_status":
      chat.agentStatus = evt.status;
      chat.agentStatusDetail = evt.detail ?? null;
      chat.isStreaming = evt.status !== "idle";
      break;
    case "approval_request":
      chat.pendingApprovals.push(evt);
      chat.agentStatus = "waiting_permission";
      chat.agentStatusDetail = evt.tool_name;
      break;
    case "approval_expired":
      chat.pendingApprovals = chat.pendingApprovals.filter(
        (approval) =>
          typeof approval !== "object" ||
          approval === null ||
          !("request_id" in approval) ||
          approval.request_id !== evt.request_id
      );
      break;
    case "terminal_output":
    case "terminal_chunk":
      chat.terminalEntries.push(evt);
      break;
    case "error":
      chat.messages.push({
        id: `system-${Date.now()}-${Math.random()}`,
        role: "system",
        content: evt.message,
        isError: true,
      });
      break;
  }
  return state;
}
