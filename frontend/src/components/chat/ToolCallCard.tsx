import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, ChevronDown, FileCode2, Loader2, Terminal, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DiffViewer } from "@/components/chat/DiffViewer";
import type { ToolCallEntry } from "@/store/appStore";

interface ToolCallCardProps {
  toolCall: ToolCallEntry;
}

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(toolCall.status === "error");

  const borderColor =
    toolCall.status === "error"
      ? "border-s-[#F87171]"
      : toolCall.status === "success"
        ? "border-s-[#FF7A45]"
        : "border-s-[#60A5FA]";

  const isCreateOrWrite = toolCall.name === "create_file" || toolCall.name === "write_file";
  const isEdit = toolCall.name === "edit_file";
  const isFileWriteTool = isCreateOrWrite || isEdit;
  const filePath = typeof toolCall.args.path === "string" ? toolCall.args.path : "";

  const friendlyLabel = isCreateOrWrite
    ? toolCall.status === "running"
      ? t("tools.creating_file", { path: filePath })
      : toolCall.status === "success"
        ? t("tools.created_file", { path: filePath })
        : t("tools.create_failed", { path: filePath })
    : isEdit
      ? toolCall.status === "running"
        ? t("tools.editing_file", { path: filePath })
        : toolCall.status === "success"
          ? t("tools.edited_file", { path: filePath })
          : t("tools.edit_failed", { path: filePath })
      : null;

  const argsPreview = isFileWriteTool
    ? ""
    : Object.entries(toolCall.args)
        .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
        .join(" ");

  return (
    <div className={`glass-surface overflow-hidden border-s-[3px] ${borderColor} !rounded-xl`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-start transition hover:bg-white/[0.04]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {toolCall.status === "running" ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#60A5FA]" />
          ) : toolCall.status === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
          )}

          {isFileWriteTool ? (
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
          ) : (
            <Terminal className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
          )}

          {friendlyLabel ? (
            <span className="truncate text-[12.5px] font-medium text-[#E8EAED]">
              {friendlyLabel}
            </span>
          ) : (
            <>
              <span className="font-mono text-[12.5px] font-semibold text-[#E8EAED]">
                {toolCall.name}
              </span>
              {argsPreview && (
                <span className="truncate font-mono text-[12px] text-[#9CA3AF]">
                  {argsPreview}
                </span>
              )}
            </>
          )}
        </div>

        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#9CA3AF] transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

      {toolCall.diffApproval && (
        <div className="border-t border-white/[0.08] p-2.5">
          <DiffViewer entry={toolCall.diffApproval} />
        </div>
      )}

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="border-t border-white/[0.08] bg-[#0B0D14]/80"
          >
            <pre
              dir="ltr"
              className="max-h-72 overflow-auto p-3.5 text-left font-mono text-[12px] leading-relaxed text-[#D1D5DB]"
            >
              {toolCall.error ?? toolCall.result ?? t("common.running")}
            </pre>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
