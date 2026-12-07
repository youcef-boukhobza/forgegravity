export type WsIncomingEvent =
  | { type: "pong"; echo?: unknown }
  | { type: "echo"; payload?: unknown }
  | { type: "token"; chat_id: number; delta: string }
  | {
      type: "tool_call";
      call_id: string;
      name: string;
      args: Record<string, unknown>;
      tool_mode?: "native" | "text_based";
    }
  | { type: "tool_result"; call_id: string; tool_name?: string; path?: string; result: string | null; error: string | null }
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
      status: "idle" | "thinking" | "waiting_permission" | "running_command";
      detail?: string;
    }
  | {
      type: "terminal_output";
      chat_id: number;
      cmd: string;
      cwd?: string;
      stdout: string;
      stderr: string;
      returncode: number;
    }
  | { type: "error"; message: string }
  | { type: "done"; chat_id: number; snapshot_sha?: string | null; tool_mode?: "native" | "text_based" | "general" }
  | {
      type: "chat_meta";
      chat_id: number;
      title: string;
      model: string | null;
      has_git?: boolean;
      general_chat?: boolean;
      tool_mode?: "native" | "text_based" | "general";
    }
  | { type: "project_switched"; project_id: number | null };

export class ForgeWebSocket {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private listeners = new Set<(event: WsIncomingEvent) => void>();
  private statusListeners = new Set<(connected: boolean) => void>();

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      this.statusListeners.forEach((fn) => fn(true));
    };

    socket.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as WsIncomingEvent;
        this.listeners.forEach((fn) => fn(parsed));
      } catch {
        // Ignore malformed non-JSON frames
      }
    };

    socket.onclose = () => {
      this.statusListeners.forEach((fn) => fn(false));
      if (this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connect();
        }, 1800);
      }
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  disconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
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
