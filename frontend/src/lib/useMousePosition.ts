import { useEffect, useRef, useState } from "react";

export interface MouseOffset {
  x: number;
  y: number;
}

const THROTTLE_MS = 50;

/**
 * Tracks cursor position normalized around viewport center, throttled every 50ms.
 */
export function useMousePosition(maxDelta = 3): MouseOffset {
  const [offset, setOffset] = useState<MouseOffset>({ x: 0, y: 0 });
  const lastUpdateRef = useRef(0);

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      const now = performance.now();
      if (now - lastUpdateRef.current < THROTTLE_MS) {
        return;
      }
      lastUpdateRef.current = now;

      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      if (cx === 0 || cy === 0) return;
      const nx = Math.max(-1, Math.min(1, (event.clientX - cx) / cx));
      const ny = Math.max(-1, Math.min(1, (event.clientY - cy) / cy));
      const nextX = Number((nx * maxDelta).toFixed(2));
      const nextY = Number((ny * maxDelta).toFixed(2));
      setOffset((prev) => (prev.x === nextX && prev.y === nextY ? prev : { x: nextX, y: nextY }));
    };

    window.addEventListener("pointermove", handleMove, { passive: true });
    return () => window.removeEventListener("pointermove", handleMove);
  }, [maxDelta]);

  return offset;
}
