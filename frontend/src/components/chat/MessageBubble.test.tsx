import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MessageBubble } from "./MessageBubble";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => {
    if (key === "chat.code_hidden_in_project") return key;
    return values ? `${values.count} lines hidden, Show` : key;
  } }),
}));

describe("MessageBubble project code hiding", () => {
  it("keeps prose visible and collapses only a long fenced code block", () => {
    const code = Array.from({ length: 30 }, (_, index) => `line-${index + 1}`).join("\n");
    render(
      <MessageBubble
        message={{
          id: "assistant-1",
          role: "assistant",
          content: `Visible explanation before.\n\n\`\`\`text\n${code}\n\`\`\`\n\nVisible explanation after.`,
        }}
        hideCodeBlocks
      />
    );

    expect(screen.getByText("Visible explanation before.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Visible explanation after.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("30 lines hidden, Show")).toBeInTheDocument();
    expect(screen.queryByText("line-1")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /show/i }));
    expect(screen.getByRole("code")).toHaveTextContent("line-1");
  });
});
