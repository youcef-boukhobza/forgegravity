/// <reference types="vite/client" />

declare module "*?worker" {
  const WorkerConstructor: { new (): Worker };
  export default WorkerConstructor;
}

interface Window {
  pywebview?: {
    api: {
      pick_folder: () => Promise<string | null>;
    };
  };
}
