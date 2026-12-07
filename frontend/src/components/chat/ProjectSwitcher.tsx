import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  ClipboardPaste,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  MessageSquare,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api, cancelAllRequests, type ProjectInfo } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { GlassButton } from "@/components/ui/GlassButton";
import { scaleIn } from "@/lib/motion";
import { useAppStore } from "@/store/appStore";

export function ProjectSwitcher() {
  const { t } = useTranslation();
  const {
    activeProject,
    activeChatId,
    isStreaming,
    projects,
    openProjectModalOpen,
    pendingGitInitProject,
    setActiveProject,
    setProjects,
    setChats,
    setActiveChatId,
    setActiveChatModel,
    setProjectFiles,
    setPinnedFiles,
    setIsStreaming,
    clearMessages,
    clearEditorFiles,
    clearTerminal,
    setOpenProjectModalOpen,
    setPendingGitInitProject,
    setProjectHasGit,
    setMascotMood,
    setMascotBubble,
  } = useAppStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [pathInput, setPathInput] = useState("");
  const [pickedFolderHint, setPickedFolderHint] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [initializingGit, setInitializingGit] = useState(false);

  const openDialogRef = useRef<HTMLDialogElement>(null);
  const gitDialogRef = useRef<HTMLDialogElement>(null);
  const folderPickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const dialog = openDialogRef.current;
    if (!dialog) return;
    if (openProjectModalOpen) {
      setPickedFolderHint(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [openProjectModalOpen]);

  useEffect(() => {
    const dialog = gitDialogRef.current;
    if (!dialog) return;
    if (pendingGitInitProject) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingGitInitProject]);

  const activateGeneralChat = async () => {
    setMenuOpen(false);
    if (isStreaming || activeChatId) {
      forgeWs.send({ type: "cancel", chat_id: activeChatId ?? 0 });
    }
    cancelAllRequests();
    setIsStreaming(false);
    setActiveProject(null);
    setActiveChatId(null);
    setActiveChatModel(null);
    setProjectFiles([]);
    setPinnedFiles([]);
    clearEditorFiles();
    clearTerminal();
    clearMessages();
    forgeWs.send({ type: "switch_project", project_id: 0 });
    try {
      const chatList = await api.listChats(null);
      setChats(chatList);
    } catch {
      setChats([]);
    }
    toast.success(t("projects.switched_general_toast"));
  };

  const activateProject = async (proj: ProjectInfo, checkGitPrompt = false) => {
    const id = proj.project_id ?? proj.id;
    setActiveProject({
      id,
      name: proj.name,
      path: proj.path,
      hasGit: proj.has_git,
    });
    setActiveChatId(null);
    setActiveChatModel(null);
    setPinnedFiles([]);
    setProjectFiles([]);
    clearEditorFiles();
    clearTerminal();
    clearMessages();
    forgeWs.send({ type: "switch_project", project_id: id });

    const [projList, chatList, filesRes] = await Promise.allSettled([
      api.getProjects(),
      api.listChats(id),
      api.getProjectFiles(id),
    ]);
    if (projList.status === "fulfilled") setProjects(projList.value);
    if (chatList.status === "fulfilled") setChats(chatList.value);
    if (filesRes.status === "fulfilled") setProjectFiles(filesRes.value.files);

    setMascotMood("wave");
    setMascotBubble(t("mascot.welcome_project", { name: proj.name }));
    window.setTimeout(() => {
      const cur = useAppStore.getState();
      if (cur.mascotEnabled && !cur.isStreaming && cur.mascotMood === "wave") {
        cur.setMascotMood("peek");
      }
    }, 3200);

    toast.success(t("projects.switched_toast", { name: proj.name }));
    if (checkGitPrompt && proj.needs_git_init) {
      setPendingGitInitProject({ ...proj, id });
    }
  };

  const handleSelectProject = async (proj: ProjectInfo) => {
    setMenuOpen(false);
    try {
      const opened = await api.openProject(proj.path);
      await activateProject(opened, false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    }
  };

  const handleOpenProjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = pathInput.trim();
    if (!target || opening) return;
    setOpening(true);
    try {
      const opened = await api.openProject(target);
      setOpenProjectModalOpen(false);
      setPathInput("");
      await activateProject(opened, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setOpening(false);
    }
  };

  const handleFolderPickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || "";
    const topFolder = rel.split("/")[0] || file.name;
    setPickedFolderHint(topFolder);
    const maybeNativePath = (file as File & { path?: string }).path;
    if (maybeNativePath) {
      const idx = maybeNativePath.lastIndexOf(topFolder);
      setPathInput(idx >= 0 ? maybeNativePath.slice(0, idx + topFolder.length) : maybeNativePath);
    }
  };

  const handlePastePath = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip && clip.trim()) {
        setPathInput(clip.trim());
      } else {
        toast.info(t("projects.paste_failed"));
      }
    } catch {
      toast.info(t("projects.paste_failed"));
    }
  };

  const handleConfirmGitInit = async () => {
    if (!pendingGitInitProject || initializingGit) return;
    setInitializingGit(true);
    try {
      await api.initProjectGit(pendingGitInitProject.project_id ?? pendingGitInitProject.id);
      setProjectHasGit(true);
      setPendingGitInitProject(null);
      toast.success(t("git.init_success"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("errors.generic"));
    } finally {
      setInitializingGit(false);
    }
  };

  return (
    <>
      <div className="inline-flex min-w-0 items-center gap-1">
        <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              title={activeProject?.path ?? t("projects.general_chat")}
              className="inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-[12.5px] leading-none text-[#D1D5DB] transition hover:border-[#FF7A45]/50 hover:bg-white/[0.08]"
            >
              {activeProject ? (
                <Folder className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
              ) : (
                <MessageSquare className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
              )}
              <span className="forge-btn-label max-w-[140px] truncate font-mono">
                {activeProject ? activeProject.name : t("projects.general_chat_short")}
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={8}
              className="glass-elevated z-50 w-72 p-1.5 !rounded-2xl shadow-2xl outline-none"
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setOpenProjectModalOpen(true);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-xl bg-[#FF7A45]/15 px-3 py-2 text-start text-[12.5px] font-medium text-[#FFB088] transition hover:bg-[#FF7A45]/25"
              >
                <FolderPlus className="h-4 w-4 shrink-0" />
                <span>{t("projects.open_project")}</span>
              </button>

              <button
                type="button"
                data-testid="general-chat-option"
                onClick={() => void activateGeneralChat()}
                className={`mt-1 flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-start text-[12.5px] transition ${
                  activeProject === null
                    ? "bg-white/[0.09] text-white"
                    : "text-[#D1D5DB] hover:bg-white/[0.06]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <MessageSquare className="h-4 w-4 shrink-0 text-[#FF9E6E]" />
                  <span className="truncate">{t("projects.general_chat")}</span>
                </span>
                {activeProject === null && <Check className="h-4 w-4 shrink-0 text-[#FF7A45]" />}
              </button>

              <div className="mt-2 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {t("projects.recent_projects")}
              </div>

              <div className="max-h-60 space-y-0.5 overflow-y-auto">
                {projects.map((proj) => {
                  const isActive = activeProject?.id === proj.id;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => void handleSelectProject(proj)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-[12.5px] transition ${
                        isActive ? "bg-white/[0.09] text-white" : "text-[#D1D5DB] hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono font-medium">{proj.name}</p>
                        <p dir="ltr" className="truncate text-[11px] text-[#9CA3AF]">
                          {proj.path}
                        </p>
                      </div>
                      {isActive && <Check className="h-4 w-4 shrink-0 text-[#FF7A45]" />}
                    </button>
                  );
                })}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        {activeProject !== null && (
          <button
            type="button"
            data-testid="close-project-button"
            aria-label={t("projects.close_project")}
            title={t("projects.close_project")}
            onClick={() => void activateGeneralChat()}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#9CA3AF] transition hover:border-[#FF7A45]/50 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Open Project Native Modal */}
      <dialog
        ref={openDialogRef}
        aria-labelledby="open-project-title"
        onCancel={(e) => {
          e.preventDefault();
          setOpenProjectModalOpen(false);
        }}
        className="m-auto w-full max-w-md border-none bg-transparent p-4 text-[#E8EAED] outline-none"
      >
        {openProjectModalOpen && (
          <motion.form
            {...scaleIn}
            onSubmit={(e) => void handleOpenProjectSubmit(e)}
            className="glass-elevated p-5 !rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FF7A45]/15 text-[#FF7A45]">
                  <FolderOpen className="h-4 w-4" />
                </span>
                <div className="text-start">
                  <h1 id="open-project-title" className="text-[16px] font-semibold text-white">
                    {t("projects.open_dialog_title")}
                  </h1>
                  <p className="text-[12.5px] text-[#9CA3AF]">{t("projects.open_dialog_desc")}</p>
                </div>
              </div>
              <GlassButton
                variant="icon"
                type="button"
                aria-label={t("common.close")}
                onClick={() => setOpenProjectModalOpen(false)}
              >
                <X className="h-4 w-4" />
              </GlassButton>
            </div>

            <div className="mt-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder={t("projects.path_placeholder")}
                  autoFocus
                  className="h-10 min-w-0 flex-1 rounded-xl border border-white/15 bg-white/[0.04] px-3 font-mono text-[12.5px] text-white outline-none focus:border-[#FF7A45]"
                />
                <GlassButton
                  type="button"
                  variant="glass"
                  size="sm"
                  onClick={() => void handlePastePath()}
                  title={t("projects.paste_path")}
                >
                  <ClipboardPaste className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("projects.paste_path")}</span>
                </GlassButton>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={folderPickerRef}
                  type="file"
                  className="hidden"
                  // @ts-expect-error webkitdirectory is standard in Chromium/WebKit browsers
                  webkitdirectory=""
                  directory=""
                  onChange={handleFolderPickerChange}
                />
                <GlassButton
                  type="button"
                  variant="glass"
                  size="sm"
                  onClick={() => folderPickerRef.current?.click()}
                >
                  <Folder className="h-4 w-4 text-[#FF9E6E]" />
                  <span>{t("projects.browse_folder")}</span>
                </GlassButton>
                {pickedFolderHint && (
                  <span className="text-[11.5px] text-[#FCD34D]">
                    {t("projects.folder_hint", { name: pickedFolderHint })}
                  </span>
                )}
              </div>

              <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11.5px] text-[#9CA3AF]">
                {t("projects.tauri_note")}
              </p>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <GlassButton
                type="button"
                variant="ghost"
                onClick={() => setOpenProjectModalOpen(false)}
              >
                {t("common.cancel")}
              </GlassButton>
              <GlassButton type="submit" variant="primary" disabled={!pathInput.trim() || opening}>
                {t("projects.open_btn")}
              </GlassButton>
            </div>
          </motion.form>
        )}
      </dialog>

      {/* Git Init Prompt Modal */}
      <dialog
        ref={gitDialogRef}
        aria-labelledby="git-init-prompt-title"
        onCancel={(e) => {
          e.preventDefault();
          setPendingGitInitProject(null);
        }}
        className="m-auto w-full max-w-sm border-none bg-transparent p-4 text-[#E8EAED] outline-none"
      >
        {pendingGitInitProject && (
          <motion.div {...scaleIn} className="glass-elevated border-[#FBBF24]/35 p-5 !rounded-2xl">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FBBF24]/15 text-[#FBBF24]">
                <GitBranch className="h-4 w-4" />
              </span>
              <div>
                <h1 id="git-init-prompt-title" className="text-[15px] font-semibold text-white">
                  {t("projects.git_prompt_title")}
                </h1>
                <p className="mt-1 text-[13px] text-[#D1D5DB]">
                  {t("projects.git_prompt_body", { name: pendingGitInitProject.name })}
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <GlassButton
                variant="ghost"
                onClick={() => setPendingGitInitProject(null)}
              >
                {t("projects.git_prompt_skip")}
              </GlassButton>
              <GlassButton
                variant="primary"
                disabled={initializingGit}
                onClick={() => void handleConfirmGitInit()}
              >
                {t("projects.git_prompt_init")}
              </GlassButton>
            </div>
          </motion.div>
        )}
      </dialog>
    </>
  );
}
