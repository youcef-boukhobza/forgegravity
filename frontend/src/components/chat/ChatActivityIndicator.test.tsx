import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChatActivityIndicator } from "./ChatActivityIndicator";

describe("ChatActivityIndicator", () => {
  it("shows a spinner while running and an approval count when waiting", () => {
    const { rerender } = render(
      <ChatActivityIndicator isRunning pendingApprovals={0} />
    );
    expect(screen.getByRole("status", { name: "Chat running" })).toBeVisible();

    rerender(<ChatActivityIndicator isRunning pendingApprovals={2} />);
    expect(screen.getByRole("status", { name: "2 pending approvals" })).toBeVisible();
    expect(screen.queryByRole("status", { name: "Chat running" })).not.toBeInTheDocument();
  });
});
