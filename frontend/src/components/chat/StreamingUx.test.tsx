import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AgentStatusBar } from "./AgentStatusBar";
import { StreamingMarkdown } from "./StreamingMarkdown";
import { ThinkingBlock } from "./ThinkingBlock";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      if (key === "chat.thought_for") return `Thought for ${values?.seconds}s`;
      return key;
    },
  }),
}));

describe("streaming chat components", () => {
  it("shows elapsed time and crossfades between agent phases", async () => {
    vi.useFakeTimers();
    const { rerender } = render(<AgentStatusBar status="thinking" />);
    expect(screen.getByText("ide.status_thinking")).toBeVisible();
    expect(screen.getByTestId("agent-elapsed")).toHaveTextContent("0s");

    act(() => vi.advanceTimersByTime(1100));
    expect(screen.getByTestId("agent-elapsed")).toHaveTextContent("1s");

    rerender(<AgentStatusBar status="waiting_permission" />);
    vi.useRealTimers();
    expect(screen.getByText("ide.status_waiting_permission")).toBeInTheDocument();
  });

  it("keeps thinking expanded while streaming and collapses with its duration", () => {
    const { rerender } = render(
      <ThinkingBlock thinking="Reasoning text" isStreaming />
    );
    const button = screen.getByRole("button", { name: "chat.thinking" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Reasoning text")).toBeVisible();

    rerender(
      <ThinkingBlock thinking="Reasoning text" durationMs={2300} isStreaming={false} />
    );
    expect(screen.getByRole("button", { name: "Thought for 2s" })).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    expect(screen.queryByText("Reasoning text")).not.toBeInTheDocument();
  });

  it("highlights only closed fences and adds an inline streaming caret", () => {
    const closed = render(
      <StreamingMarkdown text={"```js\nconst answer = 42;\n```"} />
    );
    expect(closed.container.querySelector("code")?.className).toContain("hljs");
    closed.unmount();

    const open = render(
      <StreamingMarkdown text={"```js\nconst answer = 42;"} isStreaming />
    );
    expect(open.container.querySelector("code")?.className).not.toContain("hljs");
    expect(open.container.querySelector(".streaming-caret")).toBeInTheDocument();
  });

  it("batches rapid streaming text changes into the latest animation frame", () => {
    let nextFrame = 0;
    const callbacks = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      nextFrame += 1;
      callbacks.set(nextFrame, callback);
      return nextFrame;
    });
    const cancelFrame = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((frame) => {
        callbacks.delete(frame);
      });

    const { rerender, container } = render(
      <StreamingMarkdown text="a" isStreaming />
    );
    rerender(<StreamingMarkdown text="ab" isStreaming />);
    rerender(<StreamingMarkdown text="abc" isStreaming />);
    expect(container.textContent).not.toContain("abc");
    expect(cancelFrame).toHaveBeenCalled();

    const latestFrame = [...callbacks.values()].at(-1);
    expect(latestFrame).toBeDefined();
    act(() => latestFrame?.(0));
    expect(container.textContent).toContain("abc");
    vi.restoreAllMocks();
  });
});
