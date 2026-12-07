import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/api/client";
import { useAppStore } from "@/store/appStore";

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", isDir: true, children: [] };

  for (const rel of paths) {
    const parts = rel.split("/").filter(Boolean);
    let current = root;
    let accum = "";
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      accum = accum ? `${accum}/${part}` : part;
      const isDir = i < parts.length - 1;
      let existing = current.children.find((c) => c.name === part && c.isDir === isDir);
      if (!existing) {
        existing = { name: part, path: accum, isDir, children: [] };
        current.children.push(existing);
      }
      current = existing;
    }
  }

  const sortTree = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => ({ ...n, children: sortTree(n.children) }))
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

  return sortTree(root.children);
}

export function FileExplorer() {
  const { t } = useTranslation();
  const { activeProject, projectFiles, activeEditorPath, openEditorFile } = useAppStore();
  const [filter, setFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [loadingPath, setLoadingPath] = useState<string | null>(null);

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projectFiles;
    return projectFiles.filter((p) => p.toLowerCase().includes(q));
  }, [projectFiles, filter]);

  const tree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles]);

  if (!activeProject) {
    return (
      <div className="py-10 text-center text-[12.5px] text-[#6B7280]">
        {t("ide.explorer_empty")}
      </div>
    );
  }

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const handleOpenFile = async (filePath: string) => {
    if (!activeProject) return;
    setLoadingPath(filePath);
    try {
      const data = await api.getProjectFile(activeProject.id, filePath);
      openEditorFile({
        path: data.path,
        content: data.content,
        language: data.language,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setLoadingPath(null);
    }
  };

  const renderNode = (node: TreeNode, depth: number) => {
    if (node.isDir) {
      const isExpanded = Boolean(filter.trim()) || expandedDirs.has(node.path) || depth === 0;
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => toggleDir(node.path)}
            style={{ paddingInlineStart: `${8 + depth * 12}px` }}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-lg pe-2 py-1 text-start text-[12px] text-[#D1D5DB] transition hover:bg-white/[0.06]"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#9CA3AF]" />
            )}
            {isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[#FF9E6E]" />
            )}
            <span dir="ltr" className="truncate font-mono">
              {node.name}
            </span>
          </button>
          {isExpanded && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isSelected = activeEditorPath === node.path;
    return (
      <button
        key={node.path}
        type="button"
        onClick={() => void handleOpenFile(node.path)}
        style={{ paddingInlineStart: `${22 + depth * 12}px` }}
        className={`flex w-full cursor-pointer items-center gap-1.5 rounded-lg pe-2 py-1 text-start text-[12px] transition ${
          isSelected
            ? "bg-[#FF7A45]/18 text-white"
            : "text-[#D1D5DB] hover:bg-white/[0.06]"
        } ${loadingPath === node.path ? "opacity-60" : ""}`}
      >
        <FileCode2
          className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-[#FF7A45]" : "text-[#60A5FA]"}`}
        />
        <span dir="ltr" className="truncate font-mono">
          {node.name}
        </span>
      </button>
    );
  };

  return (
    <div data-testid="ide-file-explorer" className="flex min-h-0 flex-1 flex-col">
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("ide.explorer_search")}
          aria-label={t("ide.explorer_search")}
          className="h-8 w-full rounded-xl border border-white/10 bg-white/[0.04] ps-8 pe-2.5 text-[12px] text-[#E8EAED] placeholder:text-[#6B7280] outline-none focus:border-[#FF7A45]/60"
        />
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pe-1">
        {tree.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-[#6B7280]">
            {t("chat.mention_empty")}
          </div>
        ) : (
          tree.map((node) => renderNode(node, 0))
        )}
      </div>
    </div>
  );
}
