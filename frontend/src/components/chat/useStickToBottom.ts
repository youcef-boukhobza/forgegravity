import { useCallback, useEffect, useRef, useState } from "react";

export function useStickToBottom(contentVersion: unknown) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldStickRef = useRef(true);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const updatePosition = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const atBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 72;
    shouldStickRef.current = atBottom;
    setIsAtBottom(atBottom);
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.addEventListener("scroll", updatePosition, { passive: true });
    updatePosition();
    return () => element.removeEventListener("scroll", updatePosition);
  }, [updatePosition]);

  useEffect(() => {
    if (!shouldStickRef.current) {
      setIsAtBottom(false);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const element = scrollRef.current;
      if (element) element.scrollTop = element.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [contentVersion]);

  const jumpToLatest = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    shouldStickRef.current = true;
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    setIsAtBottom(true);
  }, []);

  return { scrollRef, isAtBottom, jumpToLatest };
}
