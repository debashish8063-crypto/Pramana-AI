import React from "react";

interface MarkdownMessageProps {
  content: string;
  onCitationClick?: (citationNumber: number) => void;
  availableCitations?: number[];
}

function renderInline(
  text: string,
  onCitationClick?: (num: number) => void,
  availableCitations?: Set<number>
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Tokenize bold, italic, inline code, and bracketed citations like [1]
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[\d+\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-zinc-900 dark:text-zinc-50">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className="px-1.5 py-0.5 text-[13px] font-mono rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("[") && token.endsWith("]")) {
      const num = Number(token.slice(1, -1));
      const isClickable =
        onCitationClick && (!availableCitations || availableCitations.has(num));
      if (isClickable) {
        nodes.push(
          <button
            key={`cit-${keyIdx++}`}
            type="button"
            onClick={() => onCitationClick(num)}
            aria-label={`Inspect source ${num}`}
            className="inline-flex items-center justify-center align-super ml-0.5 px-1 min-w-[18px] h-[18px] text-[10px] font-mono font-medium rounded text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70 hover:bg-blue-100 dark:hover:bg-blue-900/70 border border-blue-200/80 dark:border-blue-800/80 transition-colors cursor-pointer"
          >
            {num}
          </button>
        );
      } else {
        nodes.push(
          <span key={`txt-${keyIdx++}`} className="font-mono text-xs text-zinc-500">
            {token}
          </span>
        );
      }
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

/**
 * Safe React-JSX markdown renderer with interactive citation buttons (zero raw HTML injection).
 */
export const MarkdownMessage: React.FC<MarkdownMessageProps> = ({
  content,
  onCitationClick,
  availableCitations,
}) => {
  const citationSet = availableCitations ? new Set(availableCitations) : undefined;
  const blocks: React.ReactNode[] = [];

  const lines = content.split("\n");
  let i = 0;
  let keyCounter = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push(
        <div
          key={`code-${keyCounter++}`}
          className="my-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-zinc-100 overflow-x-auto"
        >
          {lang && (
            <div className="px-3 py-1.5 text-[11px] font-mono text-zinc-400 border-b border-zinc-800">
              {lang}
            </div>
          )}
          <pre className="p-3 text-[13px] font-mono leading-relaxed">
            <code>{codeLines.join("\n")}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      blocks.push(
        <p
          key={`h-${keyCounter++}`}
          className={`font-semibold text-zinc-900 dark:text-zinc-50 mt-4 mb-1.5 ${
            level <= 2 ? "text-[16px]" : "text-[15px]"
          }`}
        >
          {renderInline(headingText, onCitationClick, citationSet)}
        </p>
      );
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${keyCounter++}`} className="my-2 ml-5 list-disc space-y-1.5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, onCitationClick, citationSet)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${keyCounter++}`} className="my-2 ml-5 list-decimal space-y-1.5">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, onCitationClick, citationSet)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${keyCounter++}`} className="my-2 leading-[1.65]">
        {renderInline(paraLines.join(" "), onCitationClick, citationSet)}
      </p>
    );
  }

  return <div className="text-[15px] text-zinc-700 dark:text-zinc-200">{blocks}</div>;
};
