import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BackendMessage } from "@/api/client";
import { hydrateMessages } from "./ChatSidebar";
import { ThinkingBlock } from "./ThinkingBlock";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      key === "chat.thought_for" ? `Thought for ${values?.seconds}s` : key,
  }),
}));

describe("reloaded thinking messages", () => {
  it("hydrates persisted thinking and renders it collapsed with its duration", () => {
    const messages = hydrateMessages([
      {
        id: 12,
        chat_id: 7,
        role: "assistant",
        content: "Visible answer",
        thinking: "Persisted private reasoning",
        thinking_ms: 2300,
      } as BackendMessage,
    ]);

    const message = messages[0];
    expect(message.thinking).toBe("Persisted private reasoning");
    expect(message.thinkingMs).toBe(2300);
    expect(message.isStreaming).toBe(false);

    render(
      <ThinkingBlock
        thinking={message.thinking ?? ""}
        durationMs={message.thinkingMs}
        isStreaming={message.isStreaming ?? false}
      />
    );

    expect(screen.getByRole("button", { name: "Thought for 2s" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.queryByText("Persisted private reasoning")).not.toBeInTheDocument();
  });
});
