export interface OllamaModel {
  name: string;
  size_bytes: number;
  size_gb: number;
  parameter_size: string | null;
  family: string | null;
  quantization: string | null;
  recommended: boolean;
}

export interface OllamaStatus {
  connected: boolean;
  url: string;
  version: string | null;
  models: OllamaModel[];
  error?: string;
}

export interface ProjectInfo {
  id: number;
  name: string;
  path: string;
  last_opened: string;
  default_model: string | null;
}

export interface OnboardingState {
  onboarding_completed: boolean;
  ollama_url: string;
  selected_model: string;
  context_length: number;
  mascot: {
    first_visit_done: boolean;
    enabled: boolean;
    sounds: boolean;
    intensity: "low" | "normal" | "high";
  };
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(body || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getOnboarding: () => apiFetch<OnboardingState>("/api/onboarding"),
  checkOllamaStatus: (url?: string) =>
    apiFetch<OllamaStatus>(
      url ? `/api/ollama/status?url=${encodeURIComponent(url)}` : "/api/ollama/status"
    ),
  completeOnboarding: (payload: {
    ollama_url: string;
    selected_model: string;
    context_length: number;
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
    apiFetch<ProjectInfo>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  createChat: (project_id?: number, title = "New Chat") =>
    apiFetch<{ id: number; project_id: number; title: string; model: string | null }>("/api/chats", {
      method: "POST",
      body: JSON.stringify({ project_id, title }),
    }),
};
