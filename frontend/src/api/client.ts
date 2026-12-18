export interface HardwareProfile {
  os: string;
  gpu_name: string | null;
  gpu_vendor: "nvidia" | "amd" | "apple" | null;
  vram_total_gb: number | null;
  vram_free_gb: number | null;
  ram_total_gb: number;
  ram_free_gb: number;
  backend: "cuda" | "rocm" | "metal" | "cpu";
  detection_source: string;
  last_checked?: string;
}

export type FitClass = "perfect" | "tight" | "cpu_offload" | "too_big" | "no_tools";

export interface OllamaModel {
  name: string;
  size_bytes: number;
  size_gb: number;
  parameter_size: string | null;
  family: string | null;
  quantization: string | null;
  modified_at?: string | null;
  modelfile_num_ctx?: number | null;
  suggested_context: number;
  estimated_vram_gb: number;
  fit_class: FitClass;
  fit_reason: string;
  recommended: boolean;
  supports_tools: boolean;
  supports_native_tools?: boolean;
  tool_mode?: "native" | "text_based";
  recommended_tool_mode?: "native" | "text_based";
  vram_fit_class?: FitClass;
}

export interface PullSuggestion {
  command: string;
  note: string;
}

export interface ModelsDiscoveryResponse {
  models: OllamaModel[];
  hardware: HardwareProfile;
  pull_suggestions: PullSuggestion[];
  url: string;
}

export interface OllamaStatus {
  connected: boolean;
  url: string;
  version: string | null;
  models: Array<{
    name: string;
    size_bytes: number;
    size_gb: number;
    parameter_size: string | null;
    family: string | null;
    quantization: string | null;
  }>;
  error?: string;
}

export interface ProjectInfo {
  id: number;
  project_id?: number;
  name: string;
  path: string;
  last_opened: string;
  default_model: string | null;
  has_git?: boolean;
  needs_git_init?: boolean;
}

export interface OnboardingState {
  onboarding_completed: boolean;
  ollama_url: string;
  selected_model: string;
  context_length: number;
  language: "ar" | "en" | "fr";
  smart_forge_enabled: boolean;
  approval_mode?: "ask" | "auto" | "yolo";
  smart_approval?: boolean;
  theme?: "dark" | "light" | "system";
  font_size?: "small" | "medium" | "large" | string;
  mascot: {
    first_visit_done: boolean;
    enabled: boolean;
    sounds: boolean;
    intensity: "low" | "normal" | "high";
  };
}

export interface ChatSummary {
  id: number;
  project_id: number | null;
  title: string;
  model: string | null;
  compressed_backup?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackendMessage {
  id: number;
  chat_id: number;
  role: string;
  content: string;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  snapshot_sha?: string | null;
  thinking?: string | null;
  thinking_ms?: number | null;
  created_at: string;
}

const activeAbortControllers = new Set<AbortController>();

export function cancelAllRequests(): void {
  for (const ctrl of activeAbortControllers) {
    ctrl.abort();
  }
  activeAbortControllers.clear();
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  activeAbortControllers.add(controller);
  if (init?.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
  }
  let sessionToken = sessionStorage.getItem("forgegravity_session_token");
  const isPublicEndpoint = url === "/api/health" || url === "/api/bootstrap";
  if (!sessionToken && !isPublicEndpoint) {
    try {
      const bootstrap = await fetch("/api/bootstrap", { credentials: "same-origin" });
      if (bootstrap.ok) {
        const data = await bootstrap.json() as { session_token: string };
        sessionToken = data.session_token;
        sessionStorage.setItem("forgegravity_session_token", data.session_token);
      }
    } catch {
      // The request below will return the backend's explicit auth error.
    }
  }
  try {
    const res = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        ...(sessionToken ? { "X-Forgegravity-Token": sessionToken } : {}),
      },
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(body || `HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    activeAbortControllers.delete(controller);
  }
}

export const api = {
  getOnboarding: () => apiFetch<OnboardingState>("/api/onboarding"),
  getHardware: (refresh = false) =>
    apiFetch<HardwareProfile>(`/api/hardware?refresh=${refresh ? "true" : "false"}`),
  checkOllamaStatus: (url?: string) =>
    apiFetch<OllamaStatus>(
      url ? `/api/ollama/status?url=${encodeURIComponent(url)}` : "/api/ollama/status"
    ),
  getModels: (url?: string, refreshHardware = false) => {
    const params = new URLSearchParams();
    if (url) params.set("url", url);
    if (refreshHardware) params.set("refresh_hardware", "true");
    const qs = params.toString();
    return apiFetch<ModelsDiscoveryResponse>(qs ? `/api/models?${qs}` : "/api/models");
  },
  smartRoute: (text: string, url?: string) =>
    apiFetch<{ model: string | null; reason: string; tool_mode?: "native" | "text_based" }>(
      "/api/smart-route",
      {
        method: "POST",
        body: JSON.stringify({ text, url }),
      }
    ),
  completeOnboarding: (payload: {
    ollama_url: string;
    selected_model: string;
    context_length: number;
    language?: string;
  }) =>
    apiFetch<{ ok: boolean }>("/api/onboarding/complete", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSettings: (payload: Record<string, unknown>) =>
    apiFetch("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getProjects: () => apiFetch<ProjectInfo[]>("/api/projects"),
  openProject: (path: string) =>
    apiFetch<ProjectInfo>("/api/projects/open", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  getProjectFiles: (projectId: number, q = "") => {
    const qs = q ? `?q=${encodeURIComponent(q)}` : "";
    return apiFetch<{ project_id: number; files: string[] }>(
      `/api/projects/${projectId}/files${qs}`
    );
  },
  getProjectFile: (projectId: number, path: string) =>
    apiFetch<{
      project_id: number;
      path: string;
      content: string;
      language: string;
      truncated: boolean;
    }>(`/api/projects/${projectId}/file?path=${encodeURIComponent(path)}`),
  listChats: (project_id?: number | null) =>
    apiFetch<ChatSummary[]>(
      project_id === null
        ? "/api/chats?general_only=true"
        : project_id !== undefined
          ? `/api/chats?project_id=${project_id}`
          : "/api/chats"
    ),
  createChat: (project_id?: number | null, title = "New Chat", model?: string) =>
    apiFetch<ChatSummary>("/api/chats", {
      method: "POST",
      body: JSON.stringify({
        project_id: project_id ?? null,
        general_chat: project_id === null,
        title,
        model,
      }),
    }),
  updateChat: (chatId: number, patch: { model?: string; title?: string }) =>
    apiFetch<ChatSummary>(`/api/chats/${chatId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteChat: (chatId: number) =>
    apiFetch<{ ok: boolean; deleted_id: number }>(`/api/chats/${chatId}`, {
      method: "DELETE",
    }),
  bulkDeleteChats: (chatIds: number[]) =>
    apiFetch<{ ok: boolean; deleted_count: number }>("/api/chats/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ chat_ids: chatIds }),
    }),
  resetChatContext: (chatId: number) =>
    apiFetch<{ ok: boolean; chat_id: number }>(`/api/chats/${chatId}/reset`, {
      method: "POST",
    }),
  getChatMessages: (chatId: number) =>
    apiFetch<BackendMessage[]>(`/api/chats/${chatId}/messages`),
  getProjectGitStatus: (projectId: number) =>
    apiFetch<{ project_id: number; has_git: boolean }>(`/api/projects/${projectId}/git-status`),
  initProjectGit: (projectId: number) =>
    apiFetch<{ ok: boolean; has_git: boolean; sha: string | null }>(
      `/api/projects/${projectId}/init-git`,
      { method: "POST" }
    ),
  listChatFiles: (chatId: number) =>
    apiFetch<Array<{ chat_id: number; path: string; pinned: boolean }>>(`/api/chats/${chatId}/files`),
  pinChatFile: (chatId: number, path: string, pinned = true) =>
    apiFetch<{ chat_id: number; path: string; pinned: boolean }>(`/api/chats/${chatId}/files`, {
      method: "POST",
      body: JSON.stringify({ path, pinned }),
    }),
  compressChat: (chatId: number) =>
    apiFetch<{ ok: boolean; compressed: boolean; summary: string; message_count: number }>(
      `/api/chats/${chatId}/compress`,
      { method: "POST" }
    ),
  uncompressChat: (chatId: number) =>
    apiFetch<{ ok: boolean; uncompressed: boolean; message_count: number }>(
      `/api/chats/${chatId}/uncompress`,
      { method: "POST" }
    ),
  undoChatSnapshot: (chatId: number, sha: string) =>
    apiFetch<{ ok: boolean; sha: string }>(`/api/chats/${chatId}/undo`, {
      method: "POST",
      body: JSON.stringify({ sha }),
    }),
};
