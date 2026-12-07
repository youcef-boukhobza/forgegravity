import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Check, CheckCircle2, Columns2, FileCode2, Pencil, Rows2, X, XCircle } from "lucide-react";
import ReactDiffViewer from "react-diff-viewer-continued";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { forgeWs } from "@/api/ws";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { type DiffApprovalEntry, useAppStore } from "@/store/appStore";

interface DiffViewerProps {
  entry: DiffApprovalEntry;
}

const DIFF_STYLES = {
  variables: {
    dark: {
      diffViewerBackground: "#0B0D14",
      diffViewerTitleBackground: "#10131E",
      diffViewerColor: "#E8EAED",
      diffViewerTitleColor: "#E8EAED",
      diffViewerTitleBorderColor: "rgba(255,255,255,0.08)",
      addedBackground: "rgba(255, 122, 69, 0.12)",
      addedColor: "#FFD7C4",
      removedBackground: "rgba(248, 113, 113, 0.12)",
      removedColor: "#FECACA",
      wordAddedBackground: "rgba(255, 122, 69, 0.28)",
      wordRemovedBackground: "rgba(248, 113, 113, 0.28)",
      addedGutterBackground: "rgba(255, 122, 69, 0.18)",
      removedGutterBackground: "rgba(248, 113, 113, 0.18)",
      gutterBackground: "#0E111B",
      gutterBackgroundDark: "#0A0C14",
      highlightBackground: "rgba(255, 122, 69, 0.1)",
      highlightGutterBackground: "rgba(255, 122, 69, 0.15)",
      codeFoldGutterBackground: "#111524",
      codeFoldBackground: "#0E121E",
      emptyLineBackground: "#090B12",
      gutterColor: "#6B7280",
      addedGutterColor: "#FF9E6E",
      removedGutterColor: "#FCA5A5",
      codeFoldContentColor: "#9CA3AF",
    },
  },
  line: {
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
    fontSize: "12px",
    lineHeight: "1.55",
  },
};

function inferHighlightLanguage(path: string): string | undefined {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "py":
      return "python";
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
      return "javascript";
    case "json":
      return "json";
    case "css":
      return "css";
    case "html":
      return "markup";
    case "md":
      return "markdown";
    default:
      return undefined;
  }
}

export function DiffViewer({ entry }: DiffViewerProps) {
  const { t } = useTranslation();
  const resolveDiffApproval = useAppStore((s) => s.resolveDiffApproval);
  const [splitView, setSplitView] = useState(false);
  const [manualEditing, setManualEditing] = useState(false);
  const [editedText, setEditedText] = useState(entry.newContent);

  const lang = useMemo(() => inferHighlightLanguage(entry.path), [entry.path]);
  const displayNewValue = manualEditing ? editedText : entry.newContent;

  const handleDecision = (decision: "apply" | "reject") => {
    if (!entry.requestId) return;
    const override = decision === "apply" && manualEditing ? editedText : undefined;
    const sent = forgeWs.send({
      type: "approve",
      request_id: entry.requestId,
      decision,
      ...(override !== undefined ? { edited_content: override } : {}),
    });
    if (!sent) {
      toast.error(t("errors.approval_send_failed"));
      return;
    }
    resolveDiffApproval(entry.requestId, decision === "apply" ? "applied" : "rejected", override);
    setManualEditing(false);
  };

  return (
    <div className="glass-surface overflow-hidden border border-white/12 !rounded-2xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-white/[0.03] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
          <span dir="ltr" className="truncate font-mono text-[12.5px] font-semibold text-white">
            {entry.path}
          </span>

          {entry.status === "pending" && (
            <span className="rounded-full border border-[#FBBF24]/40 bg-[#FBBF24]/15 px-2 py-0.5 text-[11px] font-medium text-[#FCD34D]">
              {t("diff.pending_edit")}
            </span>
          )}

          {entry.status === "applied" && (
            <motion.span
              {...scaleIn}
              className="inline-flex items-center gap-1 rounded-full border border-[#4ADE80]/40 bg-[#4ADE80]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#86EFAC]"
            >
              <CheckCircle2 className="h-3 w-3" />
              <span>{t("diff.applied_badge")}</span>
            </motion.span>
          )}

          {entry.status === "rejected" && (
            <motion.span
              {...scaleIn}
              className="inline-flex items-center gap-1 rounded-full border border-[#F87171]/40 bg-[#F87171]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#FCA5A5]"
            >
              <XCircle className="h-3 w-3" />
              <span>{t("diff.rejected_badge")}</span>
            </motion.span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSplitView((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-[#D1D5DB] transition hover:bg-white/[0.09] hover:text-white"
        >
          {splitView ? <Rows2 className="h-3.5 w-3.5" /> : <Columns2 className="h-3.5 w-3.5" />}
          <span>{splitView ? t("diff.inline") : t("diff.split")}</span>
        </button>
      </div>

      {/* Diff or manual edit textarea */}
      {manualEditing && entry.status === "pending" ? (
        <div dir="ltr" className="bg-[#0B0D14] p-3">
          <textarea
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            rows={12}
            className="w-full resize-y rounded-xl border border-[#FF7A45]/40 bg-[#08090F] p-3 font-mono text-[12px] leading-relaxed text-[#E8EAED] outline-none focus:border-[#FF7A45]"
          />
        </div>
      ) : (
        <div dir="ltr" className="max-h-96 overflow-auto text-left">
          <ReactDiffViewer
            oldValue={entry.oldContent}
            newValue={displayNewValue}
            splitView={splitView}
            useDarkTheme={true}
            disableWorker={true}
            highlightLanguage={lang}
            styles={DIFF_STYLES}
            extraLinesSurroundingDiff={3}
          />
        </div>
      )}

      {/* Action footer when awaiting user approval */}
      {entry.status === "pending" && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/10 bg-white/[0.025] px-3.5 py-2.5">
          <GlassButton
            variant="ghost"
            size="sm"
            onClick={() => setManualEditing((v) => !v)}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>{manualEditing ? t("diff.cancel_manual_edit") : t("diff.manual_edit")}</span>
          </GlassButton>

          <GlassButton
            variant="glass"
            size="sm"
            onClick={() => handleDecision("reject")}
            className="border-[#F87171]/35 text-[#FCA5A5] hover:bg-[#F87171]/15"
          >
            <X className="h-3.5 w-3.5" />
            <span>{t("diff.reject")}</span>
          </GlassButton>

          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => handleDecision("apply")}
          >
            <Check className="h-3.5 w-3.5" />
            <span>{t("diff.apply")}</span>
          </GlassButton>
        </div>
      )}
    </div>
  );
}
