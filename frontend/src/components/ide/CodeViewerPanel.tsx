import { useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

self.MonacoEnvironment = {
  getWorker(_: unknown, label: string) {
    if (label === "json") return new jsonWorker();
    if (label === "css" || label === "scss" || label === "less") return new cssWorker();
    if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
    if (label === "typescript" || label === "javascript") return new tsWorker();
    return new editorWorker();
  },
};

loader.config({ monaco });
import { Code2, FileCode2, RefreshCw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import { useAppStore } from "@/store/appStore";

export function CodeViewerPanel() {
  const { t } = useTranslation();
  const {
    activeProject,
    editorOpen,
    openEditorFiles,
    activeEditorPath,
    theme,
    setEditorOpen,
    openEditorFile,
    closeEditorTab,
    setActiveEditorPath,
  } = useAppStore();

  const [refreshing, setRefreshing] = useState(false);
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const activeTab = openEditorFiles.find((f) => f.path === activeEditorPath) ?? null;

  useEffect(() => {
    if (!activeEditorPath) return;
    const el = tabRefs.current.get(activeEditorPath);
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeEditorPath]);

  if (!editorOpen) return null;

  const effectiveDark =
    theme === "light"
      ? false
      : theme === "dark"
        ? true
        : !window.matchMedia?.("(prefers-color-scheme: light)").matches;

  const handleRefresh = async () => {
    if (!activeProject || !activeTab || refreshing) return;
    setRefreshing(true);
    try {
      const fileData = await api.getProjectFile(activeProject.id, activeTab.path);
      openEditorFile({
        path: fileData.path,
        content: fileData.content,
        language: fileData.language,
      });
    } catch {
      // ignore read failure
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <aside
      data-testid="ide-code-viewer"
      aria-label={t("ide.editor_title")}
      className="glass-surface hidden w-[38%] max-w-[580px] min-w-[300px] shrink-0 flex-col overflow-hidden !rounded-2xl lg:sticky lg:top-[76px] lg:me-3 lg:mb-3 lg:flex lg:h-[calc(100vh-88px)]"
    >
      {/* Header + Single-row Scrollable Tabs */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#0D111A]/80 px-2.5 pt-1.5">
        <div
          role="tablist"
          aria-label={t("ide.editor_title")}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5"
        >
          {openEditorFiles.length === 0 ? (
            <div className="inline-flex items-center gap-2 px-2 py-2 text-[12px] font-medium text-[#9CA3AF]">
              <Code2 className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
              <span className="whitespace-nowrap">{t("ide.editor_title")}</span>
            </div>
          ) : (
            openEditorFiles.map((tab) => {
              const isSelected = tab.path === activeEditorPath;
              const shortName = tab.path.split("/").pop() || tab.path;
              return (
                <div
                  key={tab.path}
                  className="flex shrink-0 items-center"
                >
                  <button
                    ref={(el) => {
                      if (el) tabRefs.current.set(tab.path, el);
                      else tabRefs.current.delete(tab.path);
                    }}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    title={tab.path}
                    onClick={() => setActiveEditorPath(tab.path)}
                    className={`inline-flex max-w-[170px] cursor-pointer items-center gap-1.5 px-2.5 py-2 font-mono text-[12px] whitespace-nowrap transition ${
                      isSelected ? "text-white" : "text-[#9CA3AF] hover:text-[#E8EAED]"
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
                    <span dir="ltr" className="truncate">
                      {shortName}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t("chat.remove_pin", { path: shortName })}
                    onClick={() => closeEditorTab(tab.path)}
                    className="me-1 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-[#6B7280] transition hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 pb-1">
          {activeTab && activeProject && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              aria-label={t("models.refresh")}
              title={t("models.refresh")}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setEditorOpen(false)}
            aria-label={t("common.close")}
            title={t("common.close")}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[#9CA3AF] transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Path breadcrumb */}
      {activeTab && (
        <div
          dir="ltr"
          className="border-b border-white/[0.06] bg-[#0B0E16] px-3 py-1.5 text-left font-mono text-[11px] text-[#9CA3AF]"
        >
          {activeTab.path}
        </div>
      )}

      {/* Monaco Editor Surface */}
      <div className="min-h-0 flex-1 bg-[#0B0E16]">
        {activeTab ? (
          <Editor
            height="100%"
            path={activeTab.path}
            language={activeTab.language || "plaintext"}
            value={activeTab.content}
            theme={effectiveDark ? "vs-dark" : "vs"}
            options={{
              readOnly: true,
              minimap: { enabled: false },
              fontSize: 13,
              fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
              lineNumbers: "on",
              scrollBeyondLastLine: false,
              wordWrap: "on",
              automaticLayout: true,
              padding: { top: 10, bottom: 10 },
            }}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-[#FF9E6E]">
              <Code2 className="h-6 w-6" />
            </span>
            <p className="max-w-xs text-[13px] leading-relaxed text-[#9CA3AF]">
              {t("ide.editor_empty")}
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
