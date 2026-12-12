import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Check, CornerDownLeft, ShieldAlert, SkipForward, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { forgeWs } from "@/api/ws";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

type ApprovalChoice = 1 | 2 | 3 | 4;

function highlightCommandTokens(cmd: string) {
  const parts = cmd.split(/(\s+)/);
  let seenVerb = false;
  return parts.map((part, idx) => {
    if (!part || /^\s+$/.test(part)) {
      return <span key={idx}>{part}</span>;
    }
    if (part === "&&" || part === "||" || part === "|" || part === ";" || part === ">") {
      seenVerb = false;
      return (
        <span key={idx} className="font-semibold text-[#FF7A45]">
          {part}
        </span>
      );
    }
    if (!seenVerb) {
      seenVerb = true;
      return (
        <span key={idx} className="font-semibold text-[#60A5FA]">
          {part}
        </span>
      );
    }
    if (part.startsWith("-")) {
      return (
        <span key={idx} className="text-[#FBBF24]">
          {part}
        </span>
      );
    }
    if (part.startsWith('"') || part.startsWith("'") || part.includes("/") || part.includes(".")) {
      return (
        <span key={idx} className="text-[#86EFAC]">
          {part}
        </span>
      );
    }
    return (
      <span key={idx} className="text-[#E8EAED]">
        {part}
      </span>
    );
  });
}

export function ApprovalModal() {
  const { t } = useTranslation();
  const activeCommandApproval = useAppStore((s) => s.activeCommandApproval);
  const setActiveCommandApproval = useAppStore((s) => s.setActiveCommandApproval);
  const setAgentStatus = useAppStore((s) => s.setAgentStatus);

  const [selectedChoice, setSelectedChoice] = useState<ApprovalChoice>(1);
  const [reason, setReason] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const reasonInputRef = useRef<HTMLInputElement>(null);
  const openedAtRef = useRef(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (activeCommandApproval) {
      setSelectedChoice(1);
      setReason("");
      if (!dialog.open) {
        openedAtRef.current = Date.now();
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [activeCommandApproval]);

  const sendPayload = useCallback(
    (payload: {
      decision: "apply" | "reject" | "skip";
      scope?: "once" | "conversation" | "global";
      reason?: string;
    }) => {
      if (!activeCommandApproval) return;
      const sent = forgeWs.send({
        type: "approve",
        request_id: activeCommandApproval.requestId,
        decision: payload.decision,
        scope: payload.scope ?? "once",
        reason: payload.reason ?? "",
      });
      if (!sent) {
        toast.error(t("errors.approval_send_failed"));
        return;
      }
      setActiveCommandApproval(null);
      if (payload.decision === "apply") {
        setAgentStatus("running_command", activeCommandApproval.cmd);
      } else {
        setAgentStatus("thinking", null);
      }
    },
    [activeCommandApproval, setActiveCommandApproval, setAgentStatus, t]
  );

  const submitChoice = useCallback(
    (choice: ApprovalChoice = selectedChoice) => {
      if (choice === 1) {
        sendPayload({ decision: "apply", scope: "once" });
      } else if (choice === 2) {
        sendPayload({ decision: "apply", scope: "conversation" });
      } else if (choice === 3) {
        sendPayload({ decision: "apply", scope: "global" });
      } else {
        sendPayload({
          decision: "reject",
          reason: reason.trim() || "User declined command execution.",
        });
      }
    },
    [reason, selectedChoice, sendPayload]
  );

  const options: Array<{
    num: ApprovalChoice;
    label: string;
    tone: "allow" | "warn" | "reject";
  }> = [
    { num: 1, label: t("approval.opt_allow_once"), tone: "allow" },
    { num: 2, label: t("approval.opt_allow_conversation"), tone: "allow" },
    { num: 3, label: t("approval.opt_allow_global"), tone: "warn" },
    { num: 4, label: t("approval.opt_reject_reason"), tone: "reject" },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="run-command-approval-title"
      onKeyDownCapture={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          sendPayload({ decision: "skip" });
          return;
        }
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          !e.nativeEvent.isComposing &&
          e.keyCode !== 229 &&
          Date.now() - openedAtRef.current < 600
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const target = e.target as HTMLElement | null;
        const hasInteractiveFocus = Boolean(
          target?.closest(
            "button, input, textarea, select, a[href], [contenteditable='true'], [role='button'], [role='radio']"
          )
        );
        if (!hasInteractiveFocus && ["1", "2", "3", "4"].includes(e.key)) {
          e.preventDefault();
          const choice = Number(e.key) as ApprovalChoice;
          setSelectedChoice(choice);
          if (choice === 4) {
            window.setTimeout(() => reasonInputRef.current?.focus(), 20);
          }
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        sendPayload({ decision: "skip" });
      }}
      className="m-auto w-full max-w-lg border-none bg-transparent p-4 text-[#E8EAED] outline-none"
    >
      {activeCommandApproval && (
        <motion.div
          {...scaleIn}
          data-testid="hitl-approval-modal"
          className="rounded-2xl border border-white/12 bg-[#1e1e24] p-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]"
        >
          {/* Header */}
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#FF7A45]/30 bg-[#FF7A45]/12 text-[#FF9E6E]">
              <ShieldAlert className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1 text-start">
              <h1
                id="run-command-approval-title"
                className="text-[15.5px] font-semibold tracking-tight text-white"
              >
                {t("approval.antigravity_title")}
              </h1>
              <p className="mt-0.5 text-[12px] text-[#9CA3AF]">
                {t("approval.run_cwd")}{" "}
                <span dir="ltr" className="font-mono text-[#D1D5DB]">
                  {activeCommandApproval.cwd || "."}
                </span>
              </p>
            </div>
          </div>

          {/* Syntax-colored Command Code Block */}
          <div
            dir="ltr"
            className="mt-3.5 flex items-start gap-2.5 rounded-xl border border-white/10 bg-[#12131a] px-3.5 py-3 text-left"
          >
            <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-[#9CA3AF]" />
            <code className="block flex-1 break-all font-mono text-[13px] leading-relaxed">
              {highlightCommandTokens(activeCommandApproval.cmd)}
            </code>
          </div>

          {/* 4 Numbered HITL Options */}
          <div className="mt-4 space-y-1.5" role="radiogroup" aria-labelledby="run-command-approval-title">
            {options.map((opt) => {
              const isSelected = selectedChoice === opt.num;
              const accentClass =
                opt.tone === "reject"
                  ? isSelected
                    ? "border-[#F87171]/60 bg-[#F87171]/12 text-white"
                    : "border-white/8 bg-white/[0.02] text-[#D1D5DB] hover:border-white/18 hover:bg-white/[0.05]"
                  : opt.tone === "warn"
                    ? isSelected
                      ? "border-[#FBBF24]/60 bg-[#FBBF24]/12 text-white"
                      : "border-white/8 bg-white/[0.02] text-[#D1D5DB] hover:border-white/18 hover:bg-white/[0.05]"
                    : isSelected
                      ? "border-[#FF7A45]/70 bg-[#FF7A45]/14 text-white"
                      : "border-white/8 bg-white/[0.02] text-[#D1D5DB] hover:border-white/18 hover:bg-white/[0.05]";

              return (
                <button
                  key={opt.num}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`approval-option-${opt.num}`}
                  onClick={() => {
                    setSelectedChoice(opt.num);
                    if (opt.num === 4) {
                      window.setTimeout(() => reasonInputRef.current?.focus(), 20);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-start text-[13px] transition ${accentClass}`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-semibold ${
                        isSelected
                          ? opt.tone === "reject"
                            ? "bg-[#F87171] text-[#0A0E17]"
                            : "bg-[#FF7A45] text-[#0A0E17]"
                          : "bg-white/10 text-[#9CA3AF]"
                      }`}
                    >
                      {opt.num}
                    </span>
                    <span className="truncate font-medium">{opt.label}</span>
                  </span>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-[#FF9E6E]" />}
                </button>
              );
            })}
          </div>

          {/* Rejection reason text input shown when Option 4 is selected */}
          {selectedChoice === 4 && (
            <div className="mt-3">
              <input
                ref={reasonInputRef}
                type="text"
                data-testid="approval-reject-reason-input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t("approval.reason_placeholder")}
                className="h-10 w-full rounded-xl border border-[#F87171]/45 bg-[#12131a] px-3 text-[13px] text-white placeholder:text-[#6B7280] outline-none focus:border-[#F87171]"
              />
            </div>
          )}

          {/* Footer: Shortcut hint + Skip / Submit */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3.5">
            <span className="text-[11px] text-[#9CA3AF]">{t("approval.shortcut_hint")}</span>

            <div className="flex items-center gap-2">
              <GlassButton
                variant="ghost"
                size="sm"
                autoFocus
                data-testid="approval-skip-btn"
                onClick={() => sendPayload({ decision: "skip" })}
              >
                <SkipForward className="h-4 w-4 shrink-0" />
                <span className="forge-btn-label whitespace-nowrap">{t("approval.skip_btn")}</span>
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                data-testid="approval-submit-btn"
                aria-label={selectedChoice === 4 ? t("approval.reject_btn") : t("approval.submit_btn")}
                onClick={() => submitChoice(selectedChoice)}
              >
                <CornerDownLeft className="h-4 w-4 shrink-0" />
                <span className="forge-btn-label whitespace-nowrap">
                  {selectedChoice === 4 ? t("approval.reject_btn") : t("approval.submit_btn")}
                </span>
              </GlassButton>
            </div>
          </div>
        </motion.div>
      )}
    </dialog>
  );
}
