export type WsIncomingEvent =
  | { type: "pong"; echo?: unknown }
  | { type: "echo"; payload?: unknown }
  | { type: "token"; chat_id: number; delta: string }
  | { type: "tool_call"; call_id: string; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; call_id: string; result: string | null; error: string | null }
  | { type: "mascot_state"; state: string }
  | { type: "error"; message: string }
  | { type: "done"; chat_id: number }
  | { type: "chat_meta"; chat_id: number; title: string; model: string | null }
  | { type: "project_switched"; project_id: number };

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
