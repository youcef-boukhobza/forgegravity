import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { useTranslation } from "react-i18next";

function markdownText(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(markdownText).join("");
  if (children && typeof children === "object" && "props" in children) {
    return markdownText((children as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

function markdownSignature(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(markdownSignature).join("");
  if (children && typeof children === "object" && "props" in children) {
    const element = children as {
      type?: unknown;
      props: { className?: string; children?: ReactNode };
    };
    return `${String(element.type)}:${element.props.className ?? ""}:${markdownSignature(element.props.children)}`;
  }
  return "";
}

const MemoizedPre = memo(
  function MemoizedPre({ children }: { children?: ReactNode }) {
    return (
      <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#0b0d13] p-3">
        {children}
      </pre>
    );
  },
  (previous, next) =>
    markdownSignature(previous.children) === markdownSignature(next.children)
);

function CollapsedCodeBlock({
  children,
  lineCount,
}: {
  children?: ReactNode;
  lineCount: number;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  if (expanded) {
    return (
      <div>
        <MemoizedPre>{children}</MemoizedPre>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-1 cursor-pointer text-xs text-[#60A5FA] hover:underline"
        >
          {t("chat.hide_code")}
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setExpanded(true)}
      aria-label={t("chat.code_lines_hidden", { count: lineCount })}
      className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-[#9CA3AF] hover:bg-white/[0.08]"
    >
      {t("chat.code_lines_hidden", { count: lineCount })}
    </button>
  );
}

function countFenceMarkers(text: string): number {
  return (text.match(/^\s*(?:```|~~~)/gm) ?? []).length;
}

export interface StreamingMarkdownProps {
  text: string;
  isStreaming?: boolean;
  hideCodeBlocks?: boolean;
}

export function StreamingMarkdown({
  text,
  isStreaming = false,
  hideCodeBlocks = false,
}: StreamingMarkdownProps) {
  const [visibleText, setVisibleText] = useState(text);
  useEffect(() => {
    if (!isStreaming) {
      setVisibleText(text);
      return;
    }
    const frame = window.requestAnimationFrame(() => setVisibleText(text));
    return () => window.cancelAnimationFrame(frame);
  }, [isStreaming, text]);

  const { t } = useTranslation();
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => (
        <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
      ),
      code: ({ className, children, ...props }) =>
        className ? (
          <code className={className} {...props}>{children}</code>
        ) : (
          <code className="rounded bg-white/10 px-1 py-0.5 font-mono text-[12.5px]" {...props}>
            {children}
          </code>
        ),
      pre: ({ children }) => {
        const code = markdownText(children);
        const lineCount = code.replace(/\n$/, "").split(/\r?\n/).length;
        if (hideCodeBlocks && lineCount > 20) {
          return <CollapsedCodeBlock lineCount={lineCount}>{children}</CollapsedCodeBlock>;
        }
        return <MemoizedPre>{children}</MemoizedPre>;
      },
    }),
    [hideCodeBlocks]
  );
  const canHighlight = countFenceMarkers(visibleText) % 2 === 0;

  return (
    <div className="space-y-2 text-[14px] leading-relaxed text-[#E8EAED] [&_a]:text-[#60A5FA] [&_blockquote]:border-s-2 [&_blockquote]:border-white/20 [&_blockquote]:ps-3 [&_li]:ms-5 [&_table]:block [&_table]:overflow-x-auto [&_p]:whitespace-pre-wrap [&_p]:break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={canHighlight ? [rehypeHighlight] : []}
        components={components}
      >
        {visibleText}
      </ReactMarkdown>
      {isStreaming && (
        <span className="streaming-caret ms-0.5" aria-hidden="true">▍</span>
      )}
      {!isStreaming && visibleText.length === 0 && t("common.loading")}
    </div>
  );
}
