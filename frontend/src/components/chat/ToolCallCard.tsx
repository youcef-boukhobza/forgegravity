import { lazy, Suspense, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, ChevronDown, Eye, FileCode2, Loader2, Terminal, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
const DiffViewer = lazy(() => import("@/components/chat/DiffViewer").then((m) => ({ default: m.DiffViewer })));
import { type ToolCallEntry, useAppStore } from "@/store/appStore";

interface ToolCallCardProps {
  toolCall: ToolCallEntry;
}

function inferLanguageFromPath(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    py: "python",
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    json: "json",
    html: "html",
    css: "css",
    md: "markdown",
    yml: "yaml",
    yaml: "yaml",
    sh: "shell",
    sql: "sql",
  };
  return map[ext] ?? "plaintext";
}

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  const { t } = useTranslation();
  const activeProject = useAppStore((s) => s.activeProject);
  const openEditorFile = useAppStore((s) => s.openEditorFile);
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

  const contentForCount =
    typeof toolCall.args.content === "string"
      ? toolCall.args.content
      : toolCall.diffApproval?.newContent ??
        (typeof toolCall.args.new_text === "string" ? toolCall.args.new_text : "");
  const lineCount = contentForCount ? contentForCount.split(/\r?\n/).length : 0;

  const friendlyLabel = isCreateOrWrite
    ? toolCall.status === "running"
      ? t("tools.creating_file", { path: filePath })
      : toolCall.status === "success"
        ? lineCount > 0
          ? t("tools.created_file_lines", { path: filePath, lines: lineCount })
          : t("tools.created_file", { path: filePath })
        : t("tools.create_failed", { path: filePath })
    : isEdit
      ? toolCall.status === "running"
        ? t("tools.editing_file", { path: filePath })
        : toolCall.status === "success"
          ? lineCount > 0
            ? t("tools.edited_file_lines", { path: filePath, lines: lineCount })
            : t("tools.edited_file", { path: filePath })
          : t("tools.edit_failed", { path: filePath })
      : null;

  const argsPreview = isFileWriteTool
    ? ""
    : Object.entries(toolCall.args)
        .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
        .join(" ");

  const handleViewInEditor = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!filePath) return;
    if (activeProject) {
      try {
        const data = await api.getProjectFile(activeProject.id, filePath);
        openEditorFile({
          path: data.path,
          content: data.content,
          language: data.language,
        });
        return;
      } catch {
        // fallback to local args content if file fetch fails
      }
    }
    if (contentForCount) {
      openEditorFile({
        path: filePath,
        content: contentForCount,
        language: inferLanguageFromPath(filePath),
      });
    }
  };

  // Single sleek row for file creations/edits (opens in Monaco Editor instead of expanding raw content in chat)
  if (isFileWriteTool) {
    const hasPendingDiff = toolCall.diffApproval?.status === "pending";
    return (
      <div
        data-testid="compact-file-tool-card"
        className={`glass-surface overflow-hidden border-s-[3px] ${borderColor} !rounded-xl`}
      >
        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            {toolCall.status === "running" ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#60A5FA]" />
            ) : toolCall.status === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
            )}
            <FileCode2 className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
            <span className="truncate text-[12.5px] font-medium text-[#E8EAED]">
              {friendlyLabel}
            </span>
          </div>

          {toolCall.status === "success" && filePath && (
            <button
              type="button"
              onClick={(e) => void handleViewInEditor(e)}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-white/12 bg-white/[0.04] px-2 text-[11px] font-medium whitespace-nowrap leading-none text-[#93C5FD] transition hover:border-[#60A5FA]/50 hover:bg-[#60A5FA]/15 hover:text-white"
            >
              <Eye className="h-3 w-3 shrink-0" />
              <span className="forge-btn-label">{t("tools.view_in_editor")}</span>
            </button>
          )}
        </div>

        {hasPendingDiff && toolCall.diffApproval && (
          <div className="border-t border-white/[0.08] p-2.5">
            <Suspense fallback={<div className="p-3 text-[12px] text-[#9CA3AF]">Loading diff...</div>}><DiffViewer entry={toolCall.diffApproval} /></Suspense>
          </div>
        )}

        {toolCall.status === "error" && toolCall.error && (
          <div className="border-t border-white/[0.08] bg-[#0B0D14]/80 px-3 py-2 font-mono text-[11.5px] text-[#FCA5A5]">
            {toolCall.error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`glass-surface overflow-hidden border-s-[3px] ${borderColor} !rounded-xl`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-start transition hover:bg-white/[0.04]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {toolCall.status === "running" ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#60A5FA]" />
          ) : toolCall.status === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
          )}

          <Terminal className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
          <span className="font-mono text-[12.5px] font-semibold text-[#E8EAED]">
            {toolCall.name}
          </span>
          {argsPreview && (
            <span className="truncate font-mono text-[12px] text-[#9CA3AF]">
              {argsPreview}
            </span>
          )}
        </div>

        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#9CA3AF] transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>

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
