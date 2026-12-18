import { describe, expect, it } from "vitest";
import { useAppStore } from "@/store/appStore";

describe("terminal_chunk streaming state", () => {
  it("appends chunks and replaces with final terminal_output", () => {
    const store = useAppStore.getState();
    store.clearTerminal();

    store.appendTerminalChunk({
      callId: "call_1",
      cmd: "npm test",
      cwd: ".",
      stream: "stdout",
      data: "part 1\n",
    });
    store.appendTerminalChunk({
      callId: "call_1",
      stream: "stdout",
      data: "part 2\n",
    });
    store.appendTerminalChunk({
      callId: "call_1",
      stream: "stderr",
      data: "warn\n",
    });

    let entries = useAppStore.getState().terminalEntries;
    expect(entries).toHaveLength(1);
    expect(entries[0].streaming).toBe(true);
    expect(entries[0].stdout).toBe("part 1\npart 2\n");
    expect(entries[0].stderr).toBe("warn\n");

    store.addTerminalEntry({
      callId: "call_1",
      cmd: "npm test",
      cwd: ".",
      stdout: "part 1\npart 2\n",
      stderr: "warn\n",
      returncode: 0,
    });

    entries = useAppStore.getState().terminalEntries;
    expect(entries).toHaveLength(1);
    expect(entries[0].streaming).toBe(false);
    expect(entries[0].returncode).toBe(0);
  });
});
