import { Loader2 } from "lucide-react";

interface ChatActivityIndicatorProps {
  isRunning: boolean;
  pendingApprovals: number;
}

export function ChatActivityIndicator({
  isRunning,
  pendingApprovals,
}: ChatActivityIndicatorProps) {
  if (pendingApprovals > 0) {
    return (
      <span
        role="status"
        aria-label={`${pendingApprovals} pending approvals`}
        className="inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-full bg-[#FBBF24]/12 px-1.5 text-[10px] font-semibold text-[#FBBF24]"
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#FBBF24]" />
        {pendingApprovals}
      </span>
    );
  }
  if (isRunning) {
    return (
      <span role="status" aria-label="Chat running" className="inline-flex h-5 w-5 items-center justify-center">
        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-[#FF9E6E]" />
      </span>
    );
  }
  return null;
}
