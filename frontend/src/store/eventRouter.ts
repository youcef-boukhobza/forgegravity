import type { WsIncomingEvent } from "@/api/ws";

export interface RoutedChatState {
  messages: unknown[];
  isStreaming: boolean;
  agentStatus: "idle" | "thinking" | "waiting_permission" | "running_command" | "loading_model";
  agentStatusDetail: string | null;
  pendingApprovals: unknown[];
  terminalEntries: unknown[];
}

export interface RouterState {
  chats: Record<number, RoutedChatState>;
  activeChatId: number | null;
  toasts: string[];
  systemMessages: unknown[];
}

const ensureChat = (state: RouterState, chatId: number): RoutedChatState => {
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

export function routeEvent(evt: WsIncomingEvent, state: RouterState): RouterState {
  const chatId = "chat_id" in evt ? evt.chat_id : undefined;
  if (chatId === undefined || chatId === null) {
    if (evt.type === "error" && "message" in evt) {
      state.toasts.push(evt.message);
      if (state.activeChatId !== null) {
        const chat = ensureChat(state, state.activeChatId);
        chat.messages.push({
          id: `system-${Date.now()}`,
          role: "system",
          content: evt.message,
          isError: true,
        });
      }
    }
    return state;
  }

  const chat = ensureChat(state, chatId);
  if (evt.type === "token") {
    chat.isStreaming = true;
  } else if (evt.type === "done") {
    chat.isStreaming = false;
  } else if (evt.type === "agent_status") {
    chat.agentStatus = evt.status;
    chat.agentStatusDetail = evt.detail ?? null;
  } else if (evt.type === "approval_request") {
    chat.pendingApprovals.push(evt);
  } else if (evt.type === "terminal_output" || evt.type === "terminal_chunk") {
    chat.terminalEntries.push(evt);
  } else if ("message" in evt && typeof evt.message === "string") {
    chat.messages.push({
      id: `system-${Date.now()}`,
      role: "system",
      content: evt.message,
      isError: evt.type === "error",
    });
  }
  return state;
}
