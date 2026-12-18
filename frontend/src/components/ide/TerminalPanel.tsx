import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, Loader2, Terminal, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/store/appStore";

export function TerminalPanel() {
  const { t } = useTranslation();
  const {
    terminalOpen,
    terminalEntries,
    agentStatus,
    setTerminalOpen,
    clearTerminal,
  } = useAppStore();

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (terminalOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [terminalEntries, terminalOpen]);

  if (!terminalOpen) {
    return null;
  }

  return (
    <section
      data-testid="ide-terminal-panel"
      aria-label={t("ide.terminal_title")}
      className="mx-auto mb-2 w-full max-w-[820px] px-4"
    >
      <div className="glass-surface overflow-hidden border border-white/12 bg-[#080B12]/95 !rounded-2xl shadow-2xl">
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-3.5 py-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
            <span className="text-[12.5px] font-semibold text-[#E8EAED]">
              {t("ide.terminal_title")}
            </span>
            {agentStatus === "running_command" && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FF7A45]/35 bg-[#FF7A45]/15 px-2 py-0.5 text-[11px] text-[#FFB088]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t("ide.status_running_command")}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {terminalEntries.length > 0 && (
              <button
                type="button"
                onClick={clearTerminal}
                className="inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-[11.5px] whitespace-nowrap leading-none text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span className="forge-btn-label">{t("ide.terminal_clear")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTerminalOpen(false)}
              aria-label={t("common.close")}
              title={t("common.close")}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
            >
              {terminalOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setTerminalOpen(false)}
              aria-label={t("common.close")}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#9CA3AF] transition hover:bg-white/10 hover:text-white sm:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Live Scrollback Output */}
        <div
          ref={scrollRef}
          dir="ltr"
          className="max-h-48 overflow-y-auto p-3 text-left font-mono text-[12px] leading-relaxed"
        >
          {terminalEntries.length === 0 ? (
            <p className="py-3 text-center font-sans text-[12.5px] text-[#6B7280]">
              {t("ide.terminal_empty")}
            </p>
          ) : (
            <div className="space-y-3">
              {terminalEntries.map((entry) => (
                <div key={entry.id} className="space-y-1 border-b border-white/[0.06] pb-2 last:border-b-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#60A5FA]">
                      <span className="text-[#FF7A45]">$</span> {entry.cmd}
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10.5px] ${
                        entry.streaming
                          ? "bg-[#FF7A45]/15 text-[#FFB088]"
                          : entry.returncode === 0
                            ? "bg-[#4ADE80]/15 text-[#86EFAC]"
                            : "bg-[#F87171]/15 text-[#FCA5A5]"
                      }`}
                    >
                      {entry.streaming
                        ? "running..."
                        : entry.background
                          ? `running · PID ${entry.pid}`
                          : `exit ${entry.returncode}`}
                    </span>
                  </div>
                  {entry.stdout && (
                    <pre className="whitespace-pre-wrap break-words text-[#D1D5DB]">{entry.stdout}</pre>
                  )}
                  {entry.stderr && (
                    <pre className="whitespace-pre-wrap break-words text-[#FCA5A5]">{entry.stderr}</pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
