import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LayoutGroup, MotionConfig } from "framer-motion";
import { useTranslation } from "react-i18next";
import { Toaster, toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { api } from "@/api/client";
import { forgeWs } from "@/api/ws";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { ChatView } from "@/components/chat/ChatView";
import { TopBar } from "@/components/chat/TopBar";
const CodeViewerPanel = lazy(() => import("@/components/ide/CodeViewerPanel").then((m) => ({ default: m.CodeViewerPanel })));
const MascotController = lazy(() => import("@/components/mascot/MascotController").then((m) => ({ default: m.MascotController })));
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";
import { ModelSettingsDialog } from "@/components/settings/ModelSettingsDialog";
import { AmbientBackground } from "@/components/ui/AmbientBackground";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { KeyboardShortcutsDialog } from "@/components/ui/KeyboardShortcutsDialog";
import { AppErrorBoundary } from "@/components/ui/AppErrorBoundary";
import {
  applyFontSizeToDom,
  applyThemeToDom,
  normalizeFontSize,
  type ThemeMode,
  useAppStore,
} from "@/store/appStore";
import { dispatchWsEvent } from "@/store/eventDispatch";
import type { RouterState } from "@/store/eventRouter";

const queryClient = new QueryClient();

function ForgeAppShell() {
  const { t, i18n } = useTranslation();
  const {
    onboardingCompleted,
    language,
    theme,
    setConfig,
    setLanguage,
    setTheme,
    setFontSize,
    setMascotSounds,
    setHardwareProfile,
    setActiveProject,
    setProjects,
    setProjectFiles,
    setProjectHasGit,
    setGitWarningVisible,
    setActiveChatId,
    setChatStates,
    setActiveChatModel,
    setActiveToolMode,
    setChats,
    setAvailableModels,
    setWsConnected,
    setActiveCommandApproval,
    setAgentStatus,
    openEditorFile,
    appendTerminalChunk,
    addTerminalEntry,
    setPinnedFiles,
    clearMessages,
    appendToken,
    appendThinkingDelta,
    completeThinking,
    addToolCall,
    attachDiffApproval,
    resolveToolCall,
    attachSnapshotSha,
    finishAssistantMessage,
    appendErrorMessage,
    setCommandPaletteOpen,
    setOpenProjectModalOpen,
    setShortcutsOpen,
  } = useAppStore(
    useShallow((s) => ({
      onboardingCompleted: s.onboardingCompleted,
      language: s.language,
      theme: s.theme,
      setConfig: s.setConfig,
      setLanguage: s.setLanguage,
      setTheme: s.setTheme,
      setFontSize: s.setFontSize,
      setMascotSounds: s.setMascotSounds,
      setHardwareProfile: s.setHardwareProfile,
      setActiveProject: s.setActiveProject,
      setProjects: s.setProjects,
      setProjectFiles: s.setProjectFiles,
      setProjectHasGit: s.setProjectHasGit,
      setGitWarningVisible: s.setGitWarningVisible,
      setActiveChatId: s.setActiveChatId,
      setChatStates: s.setChatStates,
      setActiveChatModel: s.setActiveChatModel,
      setActiveToolMode: s.setActiveToolMode,
      setChats: s.setChats,
      setAvailableModels: s.setAvailableModels,
      setWsConnected: s.setWsConnected,
      setActiveCommandApproval: s.setActiveCommandApproval,
      setAgentStatus: s.setAgentStatus,
      openEditorFile: s.openEditorFile,
      appendTerminalChunk: s.appendTerminalChunk,
      addTerminalEntry: s.addTerminalEntry,
      setPinnedFiles: s.setPinnedFiles,
      clearMessages: s.clearMessages,
      appendToken: s.appendToken,
      appendThinkingDelta: s.appendThinkingDelta,
      completeThinking: s.completeThinking,
      addToolCall: s.addToolCall,
      attachDiffApproval: s.attachDiffApproval,
      resolveToolCall: s.resolveToolCall,
      attachSnapshotSha: s.attachSnapshotSha,
      finishAssistantMessage: s.finishAssistantMessage,
      appendErrorMessage: s.appendErrorMessage,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      setOpenProjectModalOpen: s.setOpenProjectModalOpen,
      setShortcutsOpen: s.setShortcutsOpen,
    }))
  );

  const [forceWizard, setForceWizard] = useState(false);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"models" | "agent" | "appearance">("models");
  const recoveryTimerRef = useRef<number | null>(null);
  const interruptedMessageIdRef = useRef<string | null>(null);
  const routerStateRef = useRef<RouterState>({
    chats: {},
    activeChatId: null,
    toasts: [],
    systemMessages: [],
  });

  const openSettings = (tab: "models" | "agent" | "appearance" = "models") => {
    setSettingsTab(tab);
    setModelSettingsOpen(true);
  };

  // Initial bootstrap: fetch onboarding status + projects + hardware profile
  // Always opens on a fresh empty chat (never auto-opens an old chat)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [onboarding, projects, hardware] = await Promise.all([
          api.getOnboarding(),
          api.getProjects(),
          api.getHardware(false),
        ]);
        if (!active) return;

        const lang = onboarding.language || "ar";
        if (i18n.language !== lang) {
          await i18n.changeLanguage(lang);
        }
        setLanguage(lang);

        const themeVal: ThemeMode = onboarding.theme ?? "dark";
        const fontVal = normalizeFontSize(onboarding.font_size);
        setTheme(themeVal);
        setFontSize(fontVal);
        applyThemeToDom(themeVal);
        applyFontSizeToDom(fontVal);
        setMascotSounds(Boolean(onboarding.mascot?.sounds));

        setConfig({
          onboardingCompleted: onboarding.onboarding_completed,
          ollamaUrl: onboarding.ollama_url,
          selectedModel: onboarding.selected_model,
          contextLength: onboarding.context_length,
          language: lang,
          smartForgeEnabled: onboarding.smart_forge_enabled ?? true,
          approvalMode: onboarding.approval_mode ?? "auto",
          smartApproval: onboarding.smart_approval ?? true,
          theme: themeVal,
          fontSize: fontVal,
          mascotEnabled: onboarding.mascot?.enabled ?? true,
          mascotSounds: Boolean(onboarding.mascot?.sounds),
        });
        setHardwareProfile(hardware);
        setProjects(projects);

        let projectId: number | undefined;
        if (projects.length > 0) {
          projectId = projects[0].id;
          setActiveProject({
            id: projects[0].id,
            name: projects[0].name,
            path: projects[0].path,
            hasGit: projects[0].has_git,
          });
        }

        const [chatList, modelDiscovery, filesRes] = await Promise.allSettled([
          api.listChats(projectId),
          api.getModels(onboarding.ollama_url, false),
          projectId ? api.getProjectFiles(projectId) : Promise.resolve({ project_id: 0, files: [] }),
        ]);
        if (!active) return;

        if (chatList.status === "fulfilled") {
          setChats(chatList.value);
        }
        if (filesRes.status === "fulfilled") {
          setProjectFiles(filesRes.value.files);
        }
        if (modelDiscovery.status === "fulfilled") {
          setAvailableModels(modelDiscovery.value.models);
          const currentSelected = onboarding.selected_model;
          const selectedMeta = modelDiscovery.value.models.find(
            (m) => m.name === currentSelected
          );
          if (!selectedMeta && modelDiscovery.value.models.length > 0) {
            const bestModel =
              modelDiscovery.value.models.find((m) => m.recommended && m.supports_tools !== false) ??
              modelDiscovery.value.models.find((m) => m.supports_tools !== false) ??
              modelDiscovery.value.models[0];
            if (bestModel) {
              setConfig({
                selectedModel: bestModel.name,
                contextLength: bestModel.suggested_context,
              });
              setActiveToolMode(bestModel.tool_mode ?? (bestModel.supports_tools ? "native" : "text_based"));
            }
          } else if (selectedMeta) {
            setActiveToolMode(
              selectedMeta.tool_mode ?? (selectedMeta.supports_tools ? "native" : "text_based")
            );
          }
        }
      } catch {
        if (!active) return;
        setConfig({ onboardingCompleted: false });
      }
    })();

    return () => {
      active = false;
    };
  }, [
    i18n,
    setLanguage,
    setTheme,
    setFontSize,
    setMascotSounds,
    setConfig,
    setHardwareProfile,
    setActiveProject,
    setProjects,
    setProjectFiles,
    setChats,
    setAvailableModels,
    setActiveToolMode,
  ]);

  // Global Hotkeys: Ctrl+K, Ctrl+Shift+N, Ctrl+O, Ctrl+,, Ctrl+/, Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const open = useAppStore.getState().commandPaletteOpen;
        setCommandPaletteOpen(!open);
        return;
      }
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        setOpenProjectModalOpen(true);
        return;
      }
      if (mod && e.key === ",") {
        e.preventDefault();
        openSettings("models");
        return;
      }
      if (mod && e.key === "/") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        const st = useAppStore.getState();
        void api
          .createChat(st.activeProject?.id ?? null, t("sidebar.untitled"), st.selectedModel || undefined)
          .then(async (created) => {
            setActiveChatId(created.id);
            setActiveChatModel(created.model);
            setPinnedFiles([]);
            clearMessages();
            const list = await api.listChats(st.activeProject?.id ?? null);
            setChats(list);
          })
          .catch(() => {});
        return;
      }
      if (e.key === "Escape") {
        if (useAppStore.getState().commandPaletteOpen) {
          setCommandPaletteOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    t,
    setCommandPaletteOpen,
    setOpenProjectModalOpen,
    setShortcutsOpen,
    setActiveChatId,
    setActiveChatModel,
    setPinnedFiles,
    clearMessages,
    setChats,
  ]);

  // Refresh chats, files, and models when wizard finishes
  const handleWizardComplete = async () => {
    setForceWizard(false);
    const state = useAppStore.getState();
    try {
      const [chatList, modelDiscovery, filesRes] = await Promise.allSettled([
        api.listChats(state.activeProject?.id),
        api.getModels(state.ollamaUrl, false),
        state.activeProject?.id
          ? api.getProjectFiles(state.activeProject.id)
          : Promise.resolve({ project_id: 0, files: [] }),
      ]);
      if (chatList.status === "fulfilled") {
        setChats(chatList.value);
      }
      if (filesRes.status === "fulfilled") {
        setProjectFiles(filesRes.value.files);
      }
      if (modelDiscovery.status === "fulfilled") {
        setAvailableModels(modelDiscovery.value.models);
      }
    } catch {
      // ignore
    }
  };

  // Connect WebSocket once onboarding is done
  useEffect(() => {
    if (!onboardingCompleted || forceWizard) return;

    forgeWs.connect();
    const recoverInterruptedTurn = () => {
      const interruptedMessageId = interruptedMessageIdRef.current;
      if (!interruptedMessageId) return;
      const state = useAppStore.getState();
      const lastMessage = state.messages[state.messages.length - 1];
      if (!state.isStreaming || lastMessage?.id !== interruptedMessageId) return;
      const error = t("errors.ws_interrupted");
      state.clearPendingApprovals(error);
      state.setAgentStatus("idle", null);
      state.appendErrorMessage(error);
    };
    const unsubStatus = forgeWs.onStatus((connected) => {
      setWsConnected(connected);
      if (!connected) {
        const state = useAppStore.getState();
        const lastMessage = state.messages[state.messages.length - 1];
        if (!state.isStreaming || !lastMessage) return;
        if (interruptedMessageIdRef.current !== lastMessage.id) {
          if (recoveryTimerRef.current !== null) {
            window.clearTimeout(recoveryTimerRef.current);
          }
          interruptedMessageIdRef.current = lastMessage.id;
          recoveryTimerRef.current = window.setTimeout(() => {
            recoveryTimerRef.current = null;
            recoverInterruptedTurn();
            interruptedMessageIdRef.current = null;
          }, 10000);
        }
      } else if (interruptedMessageIdRef.current) {
        if (recoveryTimerRef.current !== null) {
          window.clearTimeout(recoveryTimerRef.current);
          recoveryTimerRef.current = null;
        }
        recoverInterruptedTurn();
        interruptedMessageIdRef.current = null;
      }
    });
    const unsubEvents = forgeWs.onEvent((evt) => {
      const state = useAppStore.getState();
      const currentActiveChatId = state.activeChatId;
      routerStateRef.current.activeChatId = currentActiveChatId;
      const shouldHandleActiveEvent = dispatchWsEvent(
        evt,
        routerStateRef.current,
        currentActiveChatId
      );
      setChatStates({ ...routerStateRef.current.chats });

      if (evt.type === "error" && !("chat_id" in evt && evt.chat_id != null)) {
        toast.error(evt.message);
        appendErrorMessage(evt.message);
        return;
      }

      if (!shouldHandleActiveEvent) return;
      switch (evt.type) {
        case "chat_meta":
          if (
            currentActiveChatId !== null &&
            currentActiveChatId !== 0 &&
            evt.chat_id !== currentActiveChatId
          ) {
            break;
          }
          setActiveChatId(evt.chat_id);
          setActiveChatModel(evt.model);
          if (!evt.general_chat && typeof evt.has_git === "boolean") {
            setProjectHasGit(evt.has_git);
          }
          if (evt.tool_mode) {
            setActiveToolMode(evt.tool_mode);
          }
          void api
            .listChats(useAppStore.getState().activeProject?.id ?? null)
            .then((list) => setChats(list))
            .catch(() => {});
          break;
        case "token":
          setAgentStatus("idle", null);
          appendToken(evt.delta);
          break;
        case "thinking_delta":
          appendThinkingDelta(evt.delta);
          break;
        case "thinking_done":
          completeThinking(evt.duration_ms);
          break;
        case "tool_call":
          setAgentStatus("idle", null);
          addToolCall({ callId: evt.call_id, name: evt.name, args: evt.args });
          break;
        case "approval_request":
          if (evt.tool_name === "edit_file" || evt.tool_name === "create_file" || evt.tool_name === "write_file") {
            attachDiffApproval(evt.call_id, {
              requestId: evt.request_id,
              path: evt.path ?? String(evt.args.path ?? ""),
              oldContent: evt.old_content ?? "",
              newContent: evt.new_content ?? "",
              diff: evt.diff ?? "",
              status: "pending",
            });
          } else if (evt.tool_name === "run_command") {
            setActiveCommandApproval({
              requestId: evt.request_id,
              chatId: evt.chat_id,
              callId: evt.call_id,
              cmd: evt.cmd ?? String(evt.args.cmd ?? ""),
              cwd: evt.cwd ?? String(evt.args.cwd ?? "."),
            });
          }
          break;
        case "tool_result": {
          setAgentStatus("thinking", null);
          resolveToolCall(evt.call_id, evt.result, evt.error);
          if (
            !evt.error &&
            evt.path &&
            (evt.tool_name === "create_file" ||
              evt.tool_name === "write_file" ||
              evt.tool_name === "edit_file")
          ) {
            const projId = useAppStore.getState().activeProject?.id;
            if (projId) {
              void api
                .getProjectFile(projId, evt.path)
                .then((fileData) => {
                  openEditorFile({
                    path: fileData.path,
                    content: fileData.content,
                    language: fileData.language,
                  });
                })
                .catch((err) => {
                  toast.error(err instanceof Error ? err.message : t("errors.generic"));
                });
              void api
                .getProjectFiles(projId)
                .then((res) => setProjectFiles(res.files))
                .catch(() => {});
            }
          }
          break;
        }
        case "agent_status":
          setAgentStatus(evt.status, evt.detail ?? null);
          break;
        case "terminal_chunk":
          setAgentStatus("running_command", evt.cmd ?? null);
          appendTerminalChunk({
            callId: evt.call_id,
            stream: evt.stream,
            data: evt.data,
            cmd: evt.cmd,
            cwd: evt.cwd,
          });
          break;
        case "terminal_output":
          setAgentStatus("running_command", evt.cmd);
          addTerminalEntry({
            callId: evt.call_id,
            cmd: evt.cmd,
            cwd: evt.cwd ?? ".",
            stdout: evt.stdout,
            stderr: evt.stderr,
            returncode: evt.returncode,
            background: evt.background,
            pid: evt.pid,
          });
          break;
        case "tool_parse_warning":
          toast.warning(t("chat.tool_parse_warning"));
          break;
        case "snapshot":
          attachSnapshotSha(evt.sha);
          break;
        case "git_warning":
          setProjectHasGit(false);
          setGitWarningVisible(true);
          toast.warning(t("git.not_initialized"));
          break;
        case "error":
          if (recoveryTimerRef.current !== null) {
            window.clearTimeout(recoveryTimerRef.current);
            recoveryTimerRef.current = null;
          }
          interruptedMessageIdRef.current = null;
          setAgentStatus("idle", null);
          appendErrorMessage(evt.message);
          break;
        case "done":
          if (recoveryTimerRef.current !== null) {
            window.clearTimeout(recoveryTimerRef.current);
            recoveryTimerRef.current = null;
          }
          interruptedMessageIdRef.current = null;
          useAppStore.getState().clearPendingApprovals(t("errors.approval_closed"));
          setAgentStatus("idle", null);
          setActiveChatId(evt.chat_id);
          finishAssistantMessage(evt.snapshot_sha);
          void api
            .listChats(useAppStore.getState().activeProject?.id)
            .then((list) => setChats(list))
            .catch(() => {});
          break;
      }
    });

    return () => {
      unsubStatus();
      unsubEvents();
    };
  }, [
    onboardingCompleted,
    forceWizard,
    t,
    setWsConnected,
    setActiveChatId,
    setChatStates,
    setActiveChatModel,
    setActiveToolMode,
    setProjectHasGit,
    setGitWarningVisible,
    setActiveCommandApproval,
    setAgentStatus,
    openEditorFile,
    appendTerminalChunk,
    addTerminalEntry,
    setProjectFiles,
    setChats,
    appendToken,
    appendThinkingDelta,
    completeThinking,
    addToolCall,
    attachDiffApproval,
    resolveToolCall,
    attachSnapshotSha,
    finishAssistantMessage,
    appendErrorMessage,
  ]);

  const showOnboarding = onboardingCompleted === false || forceWizard;

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden">
      <AmbientBackground />

      {onboardingCompleted === null ? (
        <div className="relative z-10 flex min-h-screen items-center justify-center">
          <div className="glass-surface px-5 py-3 text-[13.5px] text-[#9CA3AF]">
            {t("app.heating_up")}
          </div>
        </div>
      ) : showOnboarding ? (
        <OnboardingWizard onComplete={() => void handleWizardComplete()} />
      ) : (
        <LayoutGroup>
          <TopBar
            onOpenSetup={() => setForceWizard(true)}
            onOpenModelSettings={() => openSettings("models")}
          />
          <div className="relative flex flex-1 overflow-hidden">
            <ChatSidebar />
            <ChatView onOpenModelSettings={() => openSettings("models")} />
            <Suspense fallback={null}><CodeViewerPanel /></Suspense>
          </div>
          <Suspense fallback={null}><MascotController onOpenSettings={() => openSettings("models")} /></Suspense>
          <ModelSettingsDialog
            open={modelSettingsOpen}
            initialTab={settingsTab}
            onClose={() => setModelSettingsOpen(false)}
            onOpenSetup={() => {
              setModelSettingsOpen(false);
              setForceWizard(true);
            }}
          />
          <CommandPalette
            onOpenSettings={openSettings}
            onOpenSetup={() => setForceWizard(true)}
          />
          <KeyboardShortcutsDialog />
        </LayoutGroup>
      )}

      <Toaster
        theme={theme}
        position={language === "ar" ? "top-left" : "top-right"}
        toastOptions={{
          className:
            theme === "light"
              ? "border border-black/10 bg-white/95 text-[#111827] shadow-lg"
              : "glass-elevated !text-[#E8EAED] !border-white/15",
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <AppErrorBoundary>
          <ForgeAppShell />
        </AppErrorBoundary>
      </MotionConfig>
    </QueryClientProvider>
  );
}
