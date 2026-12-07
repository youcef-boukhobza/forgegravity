import { useEffect, useState } from "react";

export interface MouseOffset {
  x: number;
  y: number;
}

/**
 * Tracks cursor position normalized around viewport center, clamped to [-maxDelta, maxDelta].
 */
export function useMousePosition(maxDelta = 3): MouseOffset {
  const [offset, setOffset] = useState<MouseOffset>({ x: 0, y: 0 });

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      if (cx === 0 || cy === 0) return;
      const nx = Math.max(-1, Math.min(1, (event.clientX - cx) / cx));
      const ny = Math.max(-1, Math.min(1, (event.clientY - cy) / cy));
      setOffset({
        x: Number((nx * maxDelta).toFixed(2)),
        y: Number((ny * maxDelta).toFixed(2)),
      });
    };

    window.addEventListener("pointermove", handleMove, { passive: true });
    return () => window.removeEventListener("pointermove", handleMove);
  }, [maxDelta]);

  return offset;
}
