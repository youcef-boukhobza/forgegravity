import type { WsIncomingEvent } from "@/api/ws";
import { routeEvent, type RouterState } from "@/store/eventRouter";

export function dispatchWsEvent(
  event: WsIncomingEvent,
  state: RouterState,
  activeChatId: number | null,
  route: typeof routeEvent = routeEvent
): boolean {
  route(event, state);

  if (event.type === "error" && !("chat_id" in event && event.chat_id != null)) {
    return true;
  }

  const eventChatId = "chat_id" in event ? event.chat_id : undefined;
  return (
    eventChatId === undefined ||
    eventChatId === null ||
    activeChatId === null ||
    activeChatId === 0 ||
    eventChatId === activeChatId
  );
}
