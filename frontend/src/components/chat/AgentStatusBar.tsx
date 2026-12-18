import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, ShieldAlert, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AgentLiveStatus } from "@/store/appStore";

interface AgentStatusBarProps {
  status: Exclude<AgentLiveStatus, "idle">;
  detail?: string | null;
}

const STATUS_LABELS: Record<Exclude<AgentLiveStatus, "idle">, string> = {
  thinking: "ide.status_thinking",
  waiting_permission: "ide.status_waiting_permission",
  running_command: "ide.status_running_command",
  loading_model: "ide.status_loading_model",
};

export function AgentStatusBar({ status, detail }: AgentStatusBarProps) {
  const { t } = useTranslation();
  const startedAtRef = useRef(Date.now());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const Icon =
    status === "waiting_permission"
      ? ShieldAlert
      : status === "running_command"
        ? Terminal
        : Loader2;

  return (
    <div
      role="status"
      data-testid="agent-live-status"
      className="mx-auto mb-1 flex w-full max-w-[820px] items-center justify-center px-4"
    >
      <span className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-[#141926]/90 px-3 py-1 text-[12px] text-[#E8EAED] shadow-lg backdrop-blur-md">
        <Icon
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 ${
            status === "waiting_permission"
              ? "text-[#FBBF24]"
              : status === "running_command"
                ? "text-[#FF7A45]"
                : "animate-spin text-[#FF9E6E]"
          }`}
        />
        <AnimatePresence initial={false}>
          <motion.span
            key={status}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.14 }}
          >
            {t(STATUS_LABELS[status])}
          </motion.span>
        </AnimatePresence>
        {detail && <span className="max-w-40 truncate text-[#9CA3AF]">{detail}</span>}
        <span data-testid="agent-elapsed" className="font-mono text-[10px] text-[#9CA3AF]">
          {Math.floor((now - startedAtRef.current) / 1000)}s
        </span>
      </span>
    </div>
  );
}
