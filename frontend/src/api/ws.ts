export type WsIncomingEvent =
  | { type: "pong"; echo?: unknown }
  | { type: "echo"; payload?: unknown }
  | { type: "token"; chat_id: number; delta: string }
  | { type: "terminal_chunk"; chat_id: number; call_id: string; cmd?: string; cwd?: string; stream: "stdout" | "stderr"; data: string }
  | { type: "thinking_delta"; chat_id: number; delta: string }
  | { type: "thinking_done"; chat_id: number; duration_ms: number }
  | { type: "approval_expired"; chat_id: number; request_id: string }
  | { type: "iteration_limit"; chat_id: number; message?: string }
  | {
      type: "tool_call";
      chat_id?: number;
      call_id: string;
      name: string;
      args: Record<string, unknown>;
      tool_mode?: "native" | "text_based";
    }
  | { type: "tool_result"; chat_id?: number; call_id: string; tool_name?: string; path?: string; result: string | null; error: string | null }
  | { type: "tool_parse_warning"; chat_id: number; message: string }
  | {
      type: "approval_request";
      chat_id: number;
      request_id: string;
      call_id: string;
      tool_name: string;
      args: Record<string, unknown>;
      path?: string;
      diff?: string;
      old_content?: string;
      new_content?: string;
      cmd?: string;
      cwd?: string;
    }
  | { type: "snapshot"; chat_id: number; sha: string }
  | { type: "git_warning"; chat_id: number; message: string }
  | { type: "mascot_state"; state: string }
  | {
      type: "agent_status";
      chat_id: number;
      status: "idle" | "thinking" | "waiting_permission" | "running_command" | "loading_model";
      detail?: string;
    }
  | {
      type: "terminal_output";
      chat_id: number;
      call_id?: string;
      cmd: string;
      cwd?: string;
      stdout: string;
      stderr: string;
      returncode: number;
      background?: boolean;
      pid?: number;
    }
  | { type: "error"; chat_id?: number; message: string; code?: string }
  | { type: "done"; chat_id: number; snapshot_sha?: string | null; tool_mode?: "native" | "text_based" | "general"; cancelled?: boolean }
  | {
      type: "chat_meta";
      chat_id: number;
      title: string;
      model: string | null;
      has_git?: boolean;
      general_chat?: boolean;
      tool_mode?: "native" | "text_based" | "general";
      client_request_id?: string;
    }
  | { type: "project_switched"; project_id: number | null };

export function isEventForChat(event: WsIncomingEvent, activeChatId: number | null): boolean {
  if (!("chat_id" in event) || event.chat_id === undefined) {
    return event.type === "pong" || event.type === "echo" || event.type === "mascot_state";
  }
  return activeChatId === null || event.chat_id === activeChatId;
}

export class ForgeWebSocket {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private shouldReconnect = true;
  private listeners = new Set<(event: WsIncomingEvent) => void>();
  private statusListeners = new Set<(connected: boolean) => void>();

  async refreshSessionToken(): Promise<string | null> {
    try {
      const response = await fetch("/api/bootstrap", { credentials: "same-origin" });
      if (!response.ok) return null;
      const data = await response.json() as { session_token?: string };
      if (!data.session_token) return null;
      sessionStorage.setItem("forgegravity_session_token", data.session_token);
      return data.session_token;
    } catch {
      return null;
    }
  }

  connect(): void {
    this.shouldReconnect = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    void this.openConnection();
  }

  private async openConnection(): Promise<void> {
    if (!this.shouldReconnect) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    let token = await this.refreshSessionToken();
    if (!token) token = sessionStorage.getItem("forgegravity_session_token");
    const params = new URLSearchParams();
    if (token) params.set("token", token);
    const wsUrl = `${protocol}//${window.location.host}/ws${params.size ? `?${params.toString()}` : ""}`;
    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempt = 0;
      this.statusListeners.forEach((fn) => fn(true));
    };

    socket.onmessage = (evt) => {
      if (this.ws !== socket) return;
      try {
        const parsed = JSON.parse(evt.data) as WsIncomingEvent;
        this.listeners.forEach((fn) => fn(parsed));
      } catch {
        // Ignore malformed non-JSON frames
      }
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.statusListeners.forEach((fn) => fn(false));
      if (this.shouldReconnect && this.reconnectTimer === null) {
        const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 15000) +
          Math.floor(Math.random() * 250);
        this.reconnectAttempt += 1;
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, delay);
      }
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.statusListeners.forEach((fn) => fn(false));
  }

  send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  onEvent(handler: (event: WsIncomingEvent) => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  onStatus(handler: (connected: boolean) => void): () => void {
    this.statusListeners.add(handler);
    return () => this.statusListeners.delete(handler);
  }
}

export const forgeWs = new ForgeWebSocket();
