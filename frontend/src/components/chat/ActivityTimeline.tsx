import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  Eye,
  FileCode2,
  Loader2,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { ToolCallCard } from "@/components/chat/ToolCallCard";
import { useAppStore, type ToolCallEntry } from "@/store/appStore";

interface ActivityTimelineProps {
  toolCalls: ToolCallEntry[];
}

function isFileTool(toolCall: ToolCallEntry): boolean {
  return ["create_file", "write_file", "edit_file"].includes(toolCall.name);
}

function fileActionLabel(toolCall: ToolCallEntry, t: ReturnType<typeof useTranslation>["t"]): string {
  const path = typeof toolCall.args.path === "string" ? toolCall.args.path : "";
  const action = toolCall.name === "edit_file" ? "edit" : "create";

  if (toolCall.status === "running") {
    return t(action === "edit" ? "tools.editing_file" : "tools.creating_file", { path });
  }
  if (toolCall.status === "error") {
    return t(action === "edit" ? "tools.edit_failed" : "tools.create_failed", { path });
  }

  const content =
    typeof toolCall.args.content === "string"
      ? toolCall.args.content
      : typeof toolCall.args.new_text === "string"
        ? toolCall.args.new_text
        : toolCall.diffApproval?.newContent ?? "";
  const lineCount = content ? content.split(/\r?\n/).length : 0;
  const key =
    action === "edit"
      ? lineCount > 0
        ? "tools.edited_file_lines"
        : "tools.edited_file"
      : lineCount > 0
        ? "tools.created_file_lines"
        : "tools.created_file";

  return t(key, lineCount > 0 ? { path, lines: lineCount } : { path });
}

export function ActivityTimeline({ toolCalls }: ActivityTimelineProps) {
  const { t } = useTranslation();
  const activeProject = useAppStore((state) => state.activeProject);
  const openEditorFile = useAppStore((state) => state.openEditorFile);
  const [expanded, setExpanded] = useState(false);
  const fileCalls = toolCalls.filter(isFileTool);
  const hasPendingApproval = fileCalls.some(
    (toolCall) => toolCall.diffApproval?.status === "pending"
  );
  const isExpanded = expanded || hasPendingApproval;

  useEffect(() => {
    if (hasPendingApproval) setExpanded(true);
  }, [hasPendingApproval]);

  if (fileCalls.length === 0) return null;

  const handleOpenFile = async (filePath: string) => {
    if (!activeProject || !filePath) return;
    try {
      const file = await api.getProjectFile(activeProject.id, filePath);
      openEditorFile({ path: file.path, content: file.content, language: file.language });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("errors.generic"));
    }
  };

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="absolute start-[17px] top-8 bottom-4 w-px bg-white/12"
      />
      <button
        type="button"
        aria-expanded={isExpanded}
        aria-disabled={hasPendingApproval}
        onClick={() => {
          if (!hasPendingApproval) setExpanded((value) => !value);
        }}
        className="relative flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-start text-[12.5px] text-[#D1D5DB] transition hover:bg-white/[0.04]"
      >
        <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#FF7A45]/25 bg-[#141926] text-[#FF9E6E]">
          <Activity className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          {t("chat.activity_count", { count: fileCalls.length })}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#9CA3AF] transition-transform duration-200 ${
            isExpanded ? "rotate-180" : ""
          }`}
        />
      </button>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <ol className="relative ms-[13px] space-y-1 border-s border-white/12 pb-2 ps-5">
              {fileCalls.map((toolCall) => (
                <li key={toolCall.callId} className="relative min-w-0">
                  <span className="absolute -start-[25px] top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#141926]">
                    {toolCall.status === "running" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#60A5FA]" />
                    ) : toolCall.status === "error" ? (
                      <XCircle className="h-3.5 w-3.5 text-[#F87171]" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#4ADE80]" />
                    )}
                  </span>
                  <div className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-[#D1D5DB]">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
                    <span className="min-w-0 flex-1 truncate">{fileActionLabel(toolCall, t)}</span>
                    {toolCall.status === "success" && activeProject && (
                      <button
                        type="button"
                        title={t("tools.view_in_editor")}
                        aria-label={t("tools.view_in_editor")}
                        onClick={() =>
                          void handleOpenFile(
                            typeof toolCall.args.path === "string" ? toolCall.args.path : ""
                          )
                        }
                        className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 text-[#93C5FD] transition hover:bg-[#60A5FA]/15 hover:text-white"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {toolCall.error && (
                    <p className="break-words px-2 pb-1 text-[11px] text-[#FCA5A5]">
                      {toolCall.error}
                    </p>
                  )}
                  {toolCall.diffApproval?.status === "pending" && (
                    <div className="px-1 pb-1">
                      <ToolCallCard toolCall={toolCall} />
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
