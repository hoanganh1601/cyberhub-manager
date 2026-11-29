import type { ReactNode } from "react";

/**
 * Lightweight, zero-dependency, XSS-safe Markdown renderer for AI Assistant messages.
 * Renders headings, bullet/numbered lists, bold, italic, inline code, and [S1]/[S2] citations
 * without ever leaking raw `**` markers to the UI.
 */

const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|\[S\d+\])/g;

function sanitizeStrayMarkers(text: string): string {
  return text.replace(/\*\*/g, "");
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let idx = 0;

  for (const match of text.matchAll(INLINE_TOKEN_RE)) {
    const start = match.index ?? 0;
    const token = match[0];

    if (start > lastIndex) {
      nodes.push(sanitizeStrayMarkers(text.slice(lastIndex, start)));
    }

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[13px] text-cyan-600 dark:text-cyan-300 ring-1 ring-border"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-fg">
          {renderInline(token.slice(2, -2), `${keyPrefix}-b-${idx}`)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic">
          {sanitizeStrayMarkers(token.slice(1, -1))}
        </em>,
      );
    } else if (/^\[S\d+\]$/.test(token)) {
      nodes.push(
        <span
          key={`${keyPrefix}-s-${idx}`}
          className="mx-0.5 inline-flex items-center rounded-md bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-cyan-700 dark:text-cyan-300 align-baseline"
        >
          {token}
        </span>,
      );
    } else {
      nodes.push(sanitizeStrayMarkers(token));
    }

    lastIndex = start + token.length;
    idx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(sanitizeStrayMarkers(text.slice(lastIndex)));
  }

  return nodes;
}

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] }
  | { kind: "hr" }
  | { kind: "p"; lines: string[] };

function parseBlocks(markdown: string): Block[] {
  const rawLines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      blocks.push({ kind: "hr" });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      continue;
    }

    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "ul") {
        prev.items.push(ulMatch[1]);
      } else {
        blocks.push({ kind: "ul", items: [ulMatch[1]] });
      }
      continue;
    }

    const olMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "ol") {
        prev.items.push(olMatch[1]);
      } else {
        blocks.push({ kind: "ol", items: [olMatch[1]] });
      }
      continue;
    }

    const prev = blocks[blocks.length - 1];
    if (prev && prev.kind === "p") {
      prev.lines.push(trimmed);
    } else {
      blocks.push({ kind: "p", lines: [trimmed] });
    }
  }

  return blocks;
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);

  return (
    <div className="space-y-2.5 text-[15px] leading-relaxed text-fg">
      {blocks.map((block, bIdx) => {
        if (block.kind === "hr") {
          return <hr key={bIdx} className="my-3 border-border" />;
        }

        if (block.kind === "heading") {
          return (
            <h4
              key={bIdx}
              className={
                block.level <= 2
                  ? "pt-1 text-base font-bold text-fg"
                  : "pt-0.5 text-[15px] font-bold text-fg"
              }
            >
              {renderInline(block.text, `h-${bIdx}`)}
            </h4>
          );
        }

        if (block.kind === "ul") {
          return (
            <ul key={bIdx} className="space-y-1.5 pl-0.5">
              {block.items.map((item, iIdx) => (
                <li key={iIdx} className="flex items-start gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-500"
                  />
                  <span className="min-w-0 flex-1">
                    {renderInline(item, `ul-${bIdx}-${iIdx}`)}
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === "ol") {
          return (
            <ol key={bIdx} className="space-y-1.5 pl-0.5">
              {block.items.map((item, iIdx) => (
                <li key={iIdx} className="flex items-start gap-2.5">
                  <span className="mt-0.5 inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-md bg-cyan-500/15 px-1 font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">
                    {iIdx + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    {renderInline(item, `ol-${bIdx}-${iIdx}`)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={bIdx} className="leading-relaxed">
            {block.lines.map((line, lIdx) => (
              <span key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInline(line, `p-${bIdx}-${lIdx}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
