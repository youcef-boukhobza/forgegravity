import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalModal } from "./ApprovalModal";
import { useAppStore } from "@/store/appStore";
import { forgeWs } from "@/api/ws";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/ws", () => ({
  forgeWs: { send: vi.fn(() => true) },
}));

beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({
    activeCommandApproval: {
      requestId: "request-1",
      chatId: 7,
      callId: "call-1",
      cmd: "echo safe",
      cwd: ".",
    },
  });
});

afterEach(cleanup);

describe("ApprovalModal keyboard behavior", () => {
  it("lets Enter activate the focused Reject option after the open guard", async () => {
    const user = userEvent.setup();
    render(<ApprovalModal />);

    await user.click(screen.getByTestId("approval-option-4"));
    await new Promise((resolve) => window.setTimeout(resolve, 625));
    screen.getByRole("button", { name: "approval.reject_btn" }).focus();
    await user.keyboard("{Enter}");

    expect(forgeWs.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "approve", decision: "reject" })
    );
  });

  it("ignores Enter during the first 600 ms after opening", async () => {
    const user = userEvent.setup();
    const onWindowKeydown = vi.fn();
    window.addEventListener("keydown", onWindowKeydown);
    render(<ApprovalModal />);

    await user.click(screen.getByTestId("approval-option-4"));
    screen.getByRole("button", { name: "approval.reject_btn" }).focus();
    await user.keyboard("{Enter}");

    expect(forgeWs.send).not.toHaveBeenCalled();
    expect(onWindowKeydown).not.toHaveBeenCalled();
    window.removeEventListener("keydown", onWindowKeydown);
  });

  it("sends skip when Escape is pressed", async () => {
    const user = userEvent.setup();
    render(<ApprovalModal />);
    screen.getByTestId("approval-skip-btn").focus();

    await user.keyboard("{Escape}");

    expect(forgeWs.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "approve", decision: "skip" })
    );
  });

  it("allows number shortcuts without an interactive control focused", async () => {
    const user = userEvent.setup();
    render(<ApprovalModal />);
    const dialog = document.querySelector("dialog");
    if (!dialog) throw new Error("Approval dialog was not rendered");
    dialog.setAttribute("tabindex", "-1");
    dialog.focus();

    await user.keyboard("3");

    expect(screen.getByTestId("approval-option-3")).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });

  it("ignores number shortcuts while an interactive control is focused", async () => {
    const user = userEvent.setup();
    render(<ApprovalModal />);
    const selected = screen.getByTestId("approval-option-1");
    const other = screen.getByTestId("approval-option-3");
    expect(selected).toHaveAttribute("aria-checked", "true");

    selected.focus();
    await user.keyboard("3");

    expect(selected).toHaveAttribute("aria-checked", "true");
    expect(other).toHaveAttribute("aria-checked", "false");
  });
});
