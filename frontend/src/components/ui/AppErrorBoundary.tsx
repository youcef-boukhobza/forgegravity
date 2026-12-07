import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

interface BoundaryProps {
  children: ReactNode;
  title: string;
  message: string;
  reloadLabel: string;
}

interface BoundaryState {
  hasError: boolean;
}

class Boundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Forgegravity interface error", error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <main
        role="alert"
        className="flex min-h-screen items-center justify-center bg-[#0A0B10] px-6 text-center text-[#E8EAED]"
      >
        <div className="glass-surface max-w-lg rounded-2xl p-8">
          <h1 className="text-xl font-semibold">{this.props.title}</h1>
          <p className="mt-3 text-sm text-[#9CA3AF]">{this.props.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 rounded-xl bg-[#FF7A45] px-4 py-2 text-sm font-medium text-[#0A0B10] hover:bg-[#FF9E6E]"
          >
            {this.props.reloadLabel}
          </button>
        </div>
      </main>
    );
  }
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Boundary
      title={t("errors.app_error_title")}
      message={t("errors.app_error_message")}
      reloadLabel={t("errors.reload_app")}
    >
      {children}
    </Boundary>
  );
}
