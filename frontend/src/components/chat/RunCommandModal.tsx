import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Play, Terminal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { forgeWs } from "@/api/ws";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

export function RunCommandModal() {
  const { t } = useTranslation();
  const activeCommandApproval = useAppStore((s) => s.activeCommandApproval);
  const setActiveCommandApproval = useAppStore((s) => s.setActiveCommandApproval);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (activeCommandApproval) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [activeCommandApproval]);

  const sendDecision = (decision: "apply" | "reject") => {
    if (!activeCommandApproval) return;
    forgeWs.send({
      type: "approve",
      request_id: activeCommandApproval.requestId,
      decision,
    });
    setActiveCommandApproval(null);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="run-command-approval-title"
      onCancel={(e) => {
        e.preventDefault();
        sendDecision("reject");
      }}
      className="m-auto w-full max-w-md border-none bg-transparent p-4 text-[#E8EAED] outline-none"
    >
      {activeCommandApproval && (
        <motion.div
          {...scaleIn}
          className="glass-elevated border-[#FF7A45]/35 p-5 !rounded-2xl"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FF7A45]/15 text-[#FF7A45]">
              <Terminal className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1 text-start">
              <h1 id="run-command-approval-title" className="text-[16px] font-semibold text-white">
                {t("approval.run_title")}
              </h1>
              <p className="mt-1 text-[13px] text-[#9CA3AF]">
                {t("approval.run_subtitle")}
              </p>
            </div>
          </div>

          <div
            dir="ltr"
            className="mt-3.5 rounded-xl border border-white/10 bg-[#0B0D14] p-3 text-left"
          >
            <code className="block break-all font-mono text-[12.5px] text-[#FF9E6E]">
              {activeCommandApproval.cmd}
            </code>
          </div>

          <p className="mt-2 text-[12px] text-[#9CA3AF]">
            {t("approval.run_cwd")}{" "}
            <span dir="ltr" className="font-mono text-[#D1D5DB]">
              {activeCommandApproval.cwd || "."}
            </span>
          </p>

          <div className="mt-5 flex justify-end gap-2.5">
            <GlassButton
              variant="glass"
              autoFocus
              onClick={() => sendDecision("reject")}
            >
              <X className="h-3.5 w-3.5" />
              <span>{t("approval.cancel_btn")}</span>
            </GlassButton>
            <GlassButton
              variant="primary"
              onClick={() => sendDecision("apply")}
            >
              <Play className="h-3.5 w-3.5" />
              <span>{t("approval.run_btn")}</span>
            </GlassButton>
          </div>
        </motion.div>
      )}
    </dialog>
  );
}
