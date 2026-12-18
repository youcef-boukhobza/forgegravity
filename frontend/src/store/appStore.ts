import { create } from "zustand";
import type { ChatSummary, HardwareProfile, OllamaModel, ProjectInfo } from "@/api/client";
import type { SupportedLanguage } from "@/i18n";

export type ThemeMode = "dark" | "light" | "system";
export type FontSizeOption = "small" | "medium" | "large";

export function applyThemeToDom(theme: ThemeMode): void {
  const prefersLight =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: light)").matches;
  const effective = theme === "system" ? (prefersLight ? "light" : "dark") : theme;
  document.documentElement.setAttribute("data-theme", effective);
}

export function applyFontSizeToDom(fontSize: FontSizeOption | string): void {
  const px =
    fontSize === "small" || fontSize === "13"
      ? "13px"
      : fontSize === "large" || fontSize === "16"
        ? "16px"
        : "14px";
  document.documentElement.style.setProperty("--forge-font-size", px);
}

export function normalizeFontSize(raw?: string): FontSizeOption {
  if (raw === "small" || raw === "13") return "small";
  if (raw === "large" || raw === "16") return "large";
  return "medium";
}

export type MascotMood =
  | "idle"
  | "wave"
  | "talking"
  | "thinking"
  | "working"
  | "happy"
  | "confused"
  | "laughing"
  | "peek"
  | "hidden";

export type ApprovalMode = "ask" | "auto" | "yolo";

export interface DiffApprovalEntry {
  requestId?: string;
  path: string;
  oldContent: string;
  newContent: string;
  diff: string;
  status: "pending" | "applied" | "rejected";
}

export interface CommandApprovalEntry {
  requestId: string;
  chatId: number;
  callId: string;
  cmd: string;
  cwd: string;
}

export interface ToolCallEntry {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  result: string | null;
  error: string | null;
  status: "running" | "success" | "error";
  diffApproval?: DiffApprovalEntry;
}

export interface AttachedFileItem {
  name: string;
  content: string;
  size: number;
  truncated?: boolean;
}

export type AgentLiveStatus = "idle" | "thinking" | "waiting_permission" | "running_command" | "loading_model";

export interface EditorFileTab {
  path: string;
  content: string;
  language: string;
  loading?: boolean;
}

export interface TerminalEntry {
  id: string;
  callId?: string;
  cmd: string;
  cwd: string;
  stdout: string;
  stderr: string;
  returncode: number;
  background?: boolean;
  streaming?: boolean;
  pid?: number;
  timestamp: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: Array<{ name: string; size: number; content?: string; truncated?: boolean }>;
  toolCalls?: ToolCallEntry[];
  isStreaming?: boolean;
  isError?: boolean;
  snapshotSha?: string | null;
  snapshotUndone?: boolean;
  thinking?: string;
  thinkingMs?: number;
}

export interface ChatRuntimeState {
  messages: ChatMessageItem[];
  isStreaming: boolean;
  agentStatus: AgentLiveStatus;
  agentStatusDetail: string | null;
  pendingApprovals: unknown[];
  terminalEntries: unknown[];
}

interface AppStoreState {
  onboardingCompleted: boolean | null;
  ollamaUrl: string;
  selectedModel: string;
  contextLength: number;
  hardwareProfile: HardwareProfile | null;
  activeProject: { id: number; name: string; path: string; hasGit?: boolean } | null;
  currentProjectId: number | null;
  projects: ProjectInfo[];
  projectFiles: string[];
  pinnedFiles: string[];
  pendingGitInitProject: ProjectInfo | null;
  openProjectModalOpen: boolean;
  commandPaletteOpen: boolean;
  shortcutsOpen: boolean;
  modelDropdownOpen: boolean;
  activeToolMode: "native" | "text_based" | "general";
  theme: ThemeMode;
  fontSize: FontSizeOption;
  mascotSounds: boolean;
  performanceMode: boolean;
  showThinking: boolean;
  activeChatId: number | null;
  chatStates: Record<number, ChatRuntimeState>;
  activeChatModel: string | null;
  chats: ChatSummary[];
  availableModels: OllamaModel[];
  language: SupportedLanguage;
  smartForgeEnabled: boolean;
  approvalMode: ApprovalMode;
  smartApproval: boolean;
  activeCommandApproval: CommandApprovalEntry | null;
  gitWarningVisible: boolean;
  sidebarOpen: boolean;
  wsConnected: boolean;
  isStreaming: boolean;
  messages: ChatMessageItem[];
  agentStatus: AgentLiveStatus;
  agentStatusDetail: string | null;
  editorOpen: boolean;
  openEditorFiles: EditorFileTab[];
  activeEditorPath: string | null;
  terminalOpen: boolean;
  terminalEntries: TerminalEntry[];

  // Mascot state
  mascotMood: MascotMood;
  mascotEnabled: boolean;
  mascotFirstVisit: boolean;
  mascotSessionDismissed: boolean;
  mascotBubble: string | null;
  showWelcomeOverlay: boolean;
  hasSentFirstSessionMessage: boolean;

  setConfig: (patch: {
    onboardingCompleted?: boolean;
    ollamaUrl?: string;
    selectedModel?: string;
    contextLength?: number;
    language?: SupportedLanguage;
    smartForgeEnabled?: boolean;
    approvalMode?: ApprovalMode;
    smartApproval?: boolean;
    theme?: ThemeMode;
    fontSize?: FontSizeOption;
    mascotEnabled?: boolean;
    mascotSounds?: boolean;
    performanceMode?: boolean;
    showThinking?: boolean;
  }) => void;
  setHardwareProfile: (hardware: HardwareProfile | null) => void;
  setActiveProject: (project: { id: number; name: string; path: string; hasGit?: boolean } | null) => void;
  setProjects: (projects: ProjectInfo[]) => void;
  setProjectFiles: (files: string[]) => void;
  setPinnedFiles: (files: string[]) => void;
  addPinnedFile: (path: string) => void;
  removePinnedFile: (path: string) => void;
  setPendingGitInitProject: (project: ProjectInfo | null) => void;
  setOpenProjectModalOpen: (open: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setModelDropdownOpen: (open: boolean) => void;
  setActiveToolMode: (mode: "native" | "text_based" | "general") => void;
  setTheme: (theme: ThemeMode) => void;
  setFontSize: (size: FontSizeOption) => void;
  setMascotSounds: (sounds: boolean) => void;
  setProjectHasGit: (hasGit: boolean) => void;
  setGitWarningVisible: (visible: boolean) => void;
  setActiveChatId: (chatId: number | null) => void;
  setChatStates: (chatStates: Record<number, ChatRuntimeState>) => void;
  setActiveChatModel: (model: string | null) => void;
  setChats: (chats: ChatSummary[]) => void;
  setAvailableModels: (models: OllamaModel[]) => void;
  setLanguage: (language: SupportedLanguage) => void;
  setSmartForgeEnabled: (enabled: boolean) => void;
  setApprovalMode: (mode: ApprovalMode) => void;
  setSmartApproval: (enabled: boolean) => void;
  setActiveCommandApproval: (entry: CommandApprovalEntry | null) => void;
  setSidebarOpen: (open: boolean) => void;
  setMessages: (messages: ChatMessageItem[]) => void;
  clearPendingApprovals: (message: string) => void;
  setWsConnected: (connected: boolean) => void;
  setIsStreaming: (streaming: boolean) => void;
  setAgentStatus: (status: AgentLiveStatus, detail?: string | null) => void;
  setEditorOpen: (open: boolean) => void;
  openEditorFile: (tab: EditorFileTab) => void;
  closeEditorTab: (path: string) => void;
  setActiveEditorPath: (path: string | null) => void;
  clearEditorFiles: () => void;
  setTerminalOpen: (open: boolean) => void;
  appendTerminalChunk: (chunk: {
    callId: string;
    stream: "stdout" | "stderr";
    data: string;
    cmd?: string;
    cwd?: string;
  }) => void;
  addTerminalEntry: (entry: Omit<TerminalEntry, "id" | "timestamp">) => void;
  clearTerminal: () => void;

  addUserMessage: (
    text: string,
    attachments?: Array<{ name: string; size: number; content?: string; truncated?: boolean }>
  ) => void;
  addSystemMessage: (text: string) => void;
  startAssistantMessage: () => void;
  appendToken: (delta: string) => void;
  appendThinkingDelta: (delta: string) => void;
  completeThinking: (durationMs: number) => void;
  addToolCall: (call: { callId: string; name: string; args: Record<string, unknown> }) => void;
  attachDiffApproval: (callId: string, diffApproval: DiffApprovalEntry) => void;
  resolveDiffApproval: (
    requestId: string,
    status: "applied" | "rejected",
    editedContent?: string
  ) => void;
  resolveToolCall: (callId: string, result: string | null, error: string | null) => void;
  attachSnapshotSha: (sha: string) => void;
  markSnapshotUndone: (sha: string) => void;
  finishAssistantMessage: (snapshotSha?: string | null) => void;
  appendErrorMessage: (message: string) => void;
  clearMessages: () => void;

  setMascotMood: (mood: MascotMood) => void;
  setMascotBubble: (text: string | null) => void;
  setMascotEnabled: (enabled: boolean) => void;
  completeFirstVisitWelcome: () => void;
  replayWelcomeTour: () => void;
  markFirstSessionMessageSent: () => void;
}

const getInitialBool = (storage: Storage, key: string, fallback: boolean): boolean => {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
};

export const useAppStore = create<AppStoreState>((set, get) => {
  const enabled = getInitialBool(localStorage, "forge.enabled", true);
  const firstVisitDone = getInitialBool(localStorage, "forge.firstVisit", false);
  const sessionDismissed = getInitialBool(sessionStorage, "forge.dismissed", false);
  const smartForgeInitial = getInitialBool(localStorage, "forge.smartForge", true);
  const langRaw = (() => {
    try {
      const v = localStorage.getItem("forge.language");
      return v === "en" || v === "fr" ? v : "ar";
    } catch {
      return "ar";
    }
  })() as SupportedLanguage;

  return {
    onboardingCompleted: null,
    ollamaUrl: "http://localhost:11434",
    selectedModel: "",
    contextLength: 32768,
    hardwareProfile: null,
    activeProject: null,
    currentProjectId: null,
    projects: [],
    projectFiles: [],
    pinnedFiles: [],
    pendingGitInitProject: null,
    openProjectModalOpen: false,
    commandPaletteOpen: false,
    shortcutsOpen: false,
    modelDropdownOpen: false,
    activeToolMode: "native",
    theme: "dark",
    fontSize: "medium",
    mascotSounds: false,
    performanceMode: getInitialBool(localStorage, "forge.performanceMode", false),
    showThinking: getInitialBool(localStorage, "forge.showThinking", true),
    activeChatId: null,
    chatStates: {},
    activeChatModel: null,
    chats: [],
    availableModels: [],
    language: langRaw,
    smartForgeEnabled: smartForgeInitial,
    approvalMode: "auto",
    smartApproval: true,
    activeCommandApproval: null,
    gitWarningVisible: false,
    sidebarOpen: true,
    wsConnected: false,
    isStreaming: false,
    messages: [],
    agentStatus: "idle",
    agentStatusDetail: null,
    editorOpen: false,
    openEditorFiles: [],
    activeEditorPath: null,
    terminalOpen: false,
    terminalEntries: [],

    mascotMood: !enabled ? "hidden" : !firstVisitDone ? "wave" : "peek",
    mascotEnabled: enabled,
    mascotFirstVisit: firstVisitDone,
    mascotSessionDismissed: sessionDismissed,
    mascotBubble: null,
    showWelcomeOverlay: enabled && !firstVisitDone,
    hasSentFirstSessionMessage: false,

    setConfig: (patch) => set((s) => ({ ...s, ...patch })),
    setHardwareProfile: (hardwareProfile) => set({ hardwareProfile }),
    setActiveProject: (activeProject) =>
      set({
        activeProject,
        currentProjectId: activeProject?.id ?? null,
        gitWarningVisible: activeProject ? activeProject.hasGit === false : false,
      }),
    setProjects: (projects) => set({ projects }),
    setProjectFiles: (projectFiles) => set({ projectFiles }),
    setPinnedFiles: (pinnedFiles) => set({ pinnedFiles }),
    addPinnedFile: (path) =>
      set((s) => ({
        pinnedFiles: s.pinnedFiles.includes(path) ? s.pinnedFiles : [...s.pinnedFiles, path],
      })),
    removePinnedFile: (path) =>
      set((s) => ({ pinnedFiles: s.pinnedFiles.filter((p) => p !== path) })),
    setPendingGitInitProject: (pendingGitInitProject) => set({ pendingGitInitProject }),
    setOpenProjectModalOpen: (openProjectModalOpen) => set({ openProjectModalOpen }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
    setModelDropdownOpen: (modelDropdownOpen) => set({ modelDropdownOpen }),
    setActiveToolMode: (activeToolMode) => set({ activeToolMode }),
    setTheme: (theme) => {
      applyThemeToDom(theme);
      set({ theme });
    },
    setFontSize: (fontSize) => {
      applyFontSizeToDom(fontSize);
      set({ fontSize });
    },
    setMascotSounds: (mascotSounds) => set({ mascotSounds }),
    setProjectHasGit: (hasGit) =>
      set((s) => ({
        gitWarningVisible: !hasGit,
        activeProject: s.activeProject ? { ...s.activeProject, hasGit } : s.activeProject,
      })),
    setGitWarningVisible: (gitWarningVisible) => set({ gitWarningVisible }),
    setActiveChatId: (activeChatId) => set({ activeChatId }),
    setChatStates: (chatStates) => set({ chatStates }),
    setActiveChatModel: (activeChatModel) => set({ activeChatModel }),
    setChats: (chats) => set({ chats }),
    setAvailableModels: (availableModels) => set({ availableModels }),
    setLanguage: (language) => {
      try {
        localStorage.setItem("forge.language", language);
      } catch {
        // ignore
      }
      set({ language });
    },
    setSmartForgeEnabled: (smartForgeEnabled) => {
      try {
        localStorage.setItem("forge.smartForge", String(smartForgeEnabled));
      } catch {
        // ignore
      }
      set({ smartForgeEnabled });
    },
    setApprovalMode: (approvalMode) => set({ approvalMode }),
    setSmartApproval: (smartApproval) => set({ smartApproval }),
    setActiveCommandApproval: (activeCommandApproval) => set({ activeCommandApproval }),
    setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
    setMessages: (messages) =>
      set({
        messages,
        isStreaming: false,
        activeCommandApproval: null,
        agentStatus: "idle",
        agentStatusDetail: null,
      }),
    setWsConnected: (wsConnected) => set({ wsConnected }),
    setIsStreaming: (isStreaming) => set({ isStreaming }),
    setAgentStatus: (agentStatus, detail = null) => set({ agentStatus, agentStatusDetail: detail }),
    setEditorOpen: (editorOpen) => set({ editorOpen }),
    openEditorFile: (tab) =>
      set((s) => {
        const idx = s.openEditorFiles.findIndex((f) => f.path === tab.path);
        const nextTabs =
          idx >= 0
            ? s.openEditorFiles.map((f, i) => (i === idx ? tab : f))
            : [...s.openEditorFiles, tab];
        return {
          openEditorFiles: nextTabs,
          activeEditorPath: tab.path,
          editorOpen: true,
        };
      }),
    closeEditorTab: (path) =>
      set((s) => {
        const remaining = s.openEditorFiles.filter((f) => f.path !== path);
        const nextActive =
          s.activeEditorPath === path
            ? remaining.length > 0
              ? remaining[remaining.length - 1].path
              : null
            : s.activeEditorPath;
        return {
          openEditorFiles: remaining,
          activeEditorPath: nextActive,
        };
      }),
    setActiveEditorPath: (activeEditorPath) => set({ activeEditorPath }),
    clearEditorFiles: () => set({ openEditorFiles: [], activeEditorPath: null }),
    setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
    appendTerminalChunk: ({ callId, stream, data, cmd, cwd }) =>
      set((s) => {
        const idx = s.terminalEntries.findIndex((e) => e.callId === callId);
        if (idx >= 0) {
          const next = [...s.terminalEntries];
          const existing = next[idx];
          next[idx] = {
            ...existing,
            streaming: true,
            ...(stream === "stdout"
              ? { stdout: existing.stdout + data }
              : { stderr: existing.stderr + data }),
          };
          return { terminalOpen: true, terminalEntries: next };
        }
        return {
          terminalOpen: true,
          terminalEntries: [
            ...s.terminalEntries.slice(-49),
            {
              id: `term_${Date.now()}_${Math.random()}`,
              callId,
              cmd: cmd ?? "",
              cwd: cwd ?? ".",
              stdout: stream === "stdout" ? data : "",
              stderr: stream === "stderr" ? data : "",
              returncode: -1,
              streaming: true,
              timestamp: new Date().toLocaleTimeString(),
            },
          ],
        };
      }),
    addTerminalEntry: (entry) =>
      set((s) => {
        if (entry.callId) {
          const idx = s.terminalEntries.findIndex((e) => e.callId === entry.callId);
          if (idx >= 0) {
            const next = [...s.terminalEntries];
            next[idx] = {
              ...next[idx],
              ...entry,
              streaming: false,
            };
            return { terminalOpen: true, terminalEntries: next };
          }
        }
        return {
          terminalOpen: true,
          terminalEntries: [
            ...s.terminalEntries.slice(-49),
            {
              ...entry,
              streaming: false,
              id: `term_${Date.now()}_${Math.random()}`,
              timestamp: new Date().toLocaleTimeString(),
            },
          ],
        };
      }),
    clearTerminal: () => set({ terminalEntries: [] }),

    addUserMessage: (text, attachments) =>
      set((s) => ({
        messages: [
          ...s.messages,
          {
            id: `u_${Date.now()}_${Math.random()}`,
            role: "user",
            content: text,
            ...(attachments && attachments.length > 0 ? { attachments } : {}),
          },
        ],
      })),

    addSystemMessage: (text) =>
      set((s) => ({
        messages: [
          ...s.messages,
          { id: `sys_${Date.now()}_${Math.random()}`, role: "system", content: text },
        ],
      })),

    startAssistantMessage: () =>
      set((s) => ({
        isStreaming: true,
        messages: [
          ...s.messages,
          {
            id: `a_${Date.now()}_${Math.random()}`,
            role: "assistant",
            content: "",
            toolCalls: [],
            isStreaming: true,
          },
        ],
      })),

    appendToken: (delta) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant") {
          next.push({
            id: `a_${Date.now()}`,
            role: "assistant",
            content: delta,
            toolCalls: [],
            isStreaming: true,
          });
        } else {
          next[next.length - 1] = { ...last, content: last.content + delta };
        }
        return { messages: next };
      }),

    appendThinkingDelta: (delta) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant") {
          next.push({
            id: `a_${Date.now()}`,
            role: "assistant",
            content: "",
            thinking: delta,
            toolCalls: [],
            isStreaming: true,
          });
        } else {
          next[next.length - 1] = {
            ...last,
            thinking: (last.thinking ?? "") + delta,
          };
        }
        return { messages: next };
      }),

    completeThinking: (durationMs) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant") return s;
        next[next.length - 1] = { ...last, thinkingMs: durationMs };
        return { messages: next };
      }),

    addToolCall: ({ callId, name, args }) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant") return s;
        const toolCalls = [
          ...(last.toolCalls ?? []),
          { callId, name, args, result: null, error: null, status: "running" as const },
        ];
        next[next.length - 1] = { ...last, toolCalls };
        return { messages: next };
      }),

    attachDiffApproval: (callId, diffApproval) =>
      set((s) => {
        const next = [...s.messages];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          const msg = next[i];
          if (msg.role === "assistant" && msg.toolCalls?.some((tc) => tc.callId === callId)) {
            next[i] = {
              ...msg,
              toolCalls: msg.toolCalls.map((tc) =>
                tc.callId === callId ? { ...tc, diffApproval } : tc
              ),
            };
            break;
          }
        }
        return { messages: next };
      }),

    resolveDiffApproval: (requestId, status, editedContent) =>
      set((s) => {
        const next = s.messages.map((msg) => {
          if (msg.role !== "assistant" || !msg.toolCalls) return msg;
          let changed = false;
          const toolCalls = msg.toolCalls.map((tc) => {
            if (tc.diffApproval?.requestId === requestId) {
              changed = true;
              return {
                ...tc,
                diffApproval: {
                  ...tc.diffApproval,
                  status,
                  ...(editedContent !== undefined ? { newContent: editedContent } : {}),
                },
              };
            }
            return tc;
          });
          return changed ? { ...msg, toolCalls } : msg;
        });
        return { messages: next };
      }),

    resolveToolCall: (callId, result, error) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (!last || last.role !== "assistant" || !last.toolCalls) return s;
        const toolCalls = last.toolCalls.map((tc) => {
          if (tc.callId !== callId) return tc;
          let diffApproval = tc.diffApproval;
          if (!error && result && tc.name === "edit_file" && !diffApproval) {
            try {
              const parsed = JSON.parse(result) as {
                path?: string;
                old_content?: string;
                new_content?: string;
                diff?: string;
                applied?: boolean;
              };
              if (parsed.path && parsed.old_content !== undefined && parsed.new_content !== undefined) {
                diffApproval = {
                  path: parsed.path,
                  oldContent: parsed.old_content,
                  newContent: parsed.new_content,
                  diff: parsed.diff ?? "",
                  status: parsed.applied ? "applied" : "rejected",
                };
              }
            } catch {
              // ignore non-JSON
            }
          }
          return {
            ...tc,
            result,
            error,
            status: error ? ("error" as const) : ("success" as const),
            diffApproval,
          };
        });
        next[next.length - 1] = { ...last, toolCalls };
        return { messages: next };
      }),

    attachSnapshotSha: (sha) =>
      set((s) => {
        const next = [...s.messages];
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (next[i].role === "assistant") {
            next[i] = { ...next[i], snapshotSha: sha, snapshotUndone: false };
            break;
          }
        }
        return { messages: next };
      }),

    markSnapshotUndone: (sha) =>
      set((s) => ({
        messages: s.messages.map((m) =>
          m.snapshotSha === sha ? { ...m, snapshotUndone: true } : m
        ),
      })),

    finishAssistantMessage: (snapshotSha) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (last && last.role === "assistant") {
          next[next.length - 1] = {
            ...last,
            isStreaming: false,
            ...(snapshotSha ? { snapshotSha: last.snapshotSha ?? snapshotSha } : {}),
          };
        }
        return {
          isStreaming: false,
          messages: next,
          activeCommandApproval: null,
        };
      }),

    appendErrorMessage: (message) =>
      set((s) => {
        const next = [...s.messages];
        const last = next[next.length - 1];
        if (last && last.role === "assistant" && last.isStreaming) {
          next[next.length - 1] = {
            ...last,
            content: last.content ? `${last.content}\n\n${message}` : message,
            isStreaming: false,
            isError: true,
          };
        } else {
          next.push({
            id: `err_${Date.now()}`,
            role: "assistant",
            content: message,
            isStreaming: false,
            isError: true,
          });
        }
        return { isStreaming: false, messages: next };
      }),

    clearPendingApprovals: (message) =>
      set((s) => {
        const commandCallId = s.activeCommandApproval?.callId;
        const messages = s.messages.map((msg) => {
          if (msg.role !== "assistant" || !msg.toolCalls) return msg;
          let changed = false;
          const toolCalls = msg.toolCalls.map((toolCall) => {
            if (
              toolCall.diffApproval?.status !== "pending" &&
              toolCall.callId !== commandCallId &&
              toolCall.status !== "running"
            ) {
              return toolCall;
            }
            changed = true;
            return {
              ...toolCall,
              status: "error" as const,
              error: message,
              diffApproval: undefined,
            };
          });
          return changed ? { ...msg, toolCalls } : msg;
        });
        return { messages, activeCommandApproval: null };
      }),

    clearMessages: () =>
      set({
        messages: [],
        isStreaming: false,
        activeCommandApproval: null,
        agentStatus: "idle",
        agentStatusDetail: null,
      }),

    setMascotMood: (mascotMood) => {
      if (!get().mascotEnabled && mascotMood !== "hidden") return;
      set({ mascotMood });
    },
    setMascotBubble: (mascotBubble) => set({ mascotBubble }),

    setMascotEnabled: (enabled) => {
      try {
        localStorage.setItem("forge.enabled", String(enabled));
      } catch {
        // ignore storage failure
      }
      set({
        mascotEnabled: enabled,
        mascotMood: enabled ? "peek" : "hidden",
        showWelcomeOverlay: false,
        mascotBubble: null,
      });
    },

    completeFirstVisitWelcome: () => {
      try {
        localStorage.setItem("forge.firstVisit", "true");
        sessionStorage.setItem("forge.dismissed", "true");
      } catch {
        // ignore storage failure
      }
      set({
        mascotFirstVisit: true,
        mascotSessionDismissed: true,
        showWelcomeOverlay: false,
        mascotMood: get().mascotEnabled ? "peek" : "hidden",
        mascotBubble: null,
      });
    },

    replayWelcomeTour: () => {
      try {
        localStorage.setItem("forge.enabled", "true");
        localStorage.setItem("forge.firstVisit", "false");
      } catch {
        // ignore
      }
      set({
        mascotEnabled: true,
        mascotFirstVisit: false,
        showWelcomeOverlay: true,
        mascotMood: "wave",
        mascotBubble: null,
      });
    },

    markFirstSessionMessageSent: () => {
      if (get().hasSentFirstSessionMessage) return;
      try {
        sessionStorage.setItem("forge.dismissed", "true");
      } catch {
        // ignore
      }
      set((s) => ({
        hasSentFirstSessionMessage: true,
        mascotSessionDismissed: true,
        mascotMood: s.mascotEnabled ? "peek" : "hidden",
      }));
    },
  };
});
