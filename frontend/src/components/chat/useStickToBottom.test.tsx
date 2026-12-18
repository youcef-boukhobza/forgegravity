import { act, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { useStickToBottom } from "./useStickToBottom";

function Harness({ version }: { version: number }) {
  const { scrollRef, isAtBottom, jumpToLatest } = useStickToBottom(version);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    Object.defineProperties(element, {
      scrollHeight: { configurable: true, value: 500 },
      clientHeight: { configurable: true, value: 100 },
      scrollTop: { configurable: true, writable: true, value: 400 },
      scrollTo: {
        configurable: true,
        value: vi.fn((options?: ScrollToOptions) => {
          element.scrollTop = options?.top ?? 0;
        }),
      },
    });
  }, [scrollRef]);

  return (
    <>
      <div ref={scrollRef} data-testid="viewport" />
      <span>{isAtBottom ? "at-bottom" : "away-from-bottom"}</span>
      <button onClick={jumpToLatest}>Jump to latest</button>
    </>
  );
}

describe("useStickToBottom", () => {
  it("sticks while pinned and resumes after Jump to latest", () => {
    let nextFrame = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      nextFrame += 1;
      frames.set(nextFrame, callback);
      return nextFrame;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frame) => {
      frames.delete(frame);
    });

    const { rerender } = render(<Harness version={1} />);
    const viewport = screen.getByTestId("viewport");
    const flushFrame = () => {
      const callback = [...frames.values()].at(-1);
      frames.clear();
      act(() => callback?.(0));
    };

    flushFrame();
    expect(viewport.scrollTop).toBe(500);
    expect(screen.getByText("at-bottom")).toBeInTheDocument();

    act(() => {
      viewport.scrollTop = 0;
      fireEvent.scroll(viewport);
    });
    expect(screen.getByText("away-from-bottom")).toBeInTheDocument();

    rerender(<Harness version={2} />);
    expect(frames.size).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(screen.getByText("at-bottom")).toBeInTheDocument();
    rerender(<Harness version={3} />);
    flushFrame();
    expect(viewport.scrollTop).toBe(500);

    vi.restoreAllMocks();
  });
});
