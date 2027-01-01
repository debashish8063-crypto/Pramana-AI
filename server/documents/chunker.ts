import { config } from "../config.ts";
import type { ExtractedPage } from "./extractor.ts";

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number;
  sectionTitle: string | null;
  content: string;
  tokenEstimate: number;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function detectHeading(paragraph: string): string | null {
  const firstLine = paragraph.split("\n")[0]?.trim() || "";
  if (!firstLine || firstLine.length > 90) return null;
  if (/^#{1,4}\s+\S/.test(firstLine)) {
    return firstLine.replace(/^#{1,4}\s+/, "").trim();
  }
  if (/^(\d+(\.\d+)*\.?\s+)[A-Z][A-Za-z0-9 &/:,\-]{2,70}$/.test(firstLine)) {
    return firstLine.trim();
  }
  if (
    paragraph.split("\n").length === 1 &&
    /^[A-Z][A-Za-z0-9 &/:\-]{3,65}$/.test(firstLine) &&
    !firstLine.endsWith(".")
  ) {
    return firstLine;
  }
  return null;
}

function splitLongParagraph(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const parts: string[] = [];
  let buf = "";

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      // Hard word-boundary fallback for giant single-sentence lines
      if (buf.trim()) {
        parts.push(buf.trim());
        buf = "";
      }
      const words = sentence.split(/\s+/);
      let wordBuf = "";
      for (const word of words) {
        if (wordBuf.length + word.length + 1 > maxChars && wordBuf.length > 0) {
          parts.push(wordBuf.trim());
          wordBuf = word;
        } else {
          wordBuf = wordBuf ? `${wordBuf} ${word}` : word;
        }
      }
      if (wordBuf.trim()) parts.push(wordBuf.trim());
    } else if (buf.length + sentence.length + 1 > maxChars && buf.length > 0) {
      parts.push(buf.trim());
      buf = sentence;
    } else {
      buf = buf ? `${buf} ${sentence}` : sentence;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

export function chunkPages(
  pages: ExtractedPage[],
  options?: { chunkSizeChars?: number; chunkOverlapChars?: number }
): TextChunk[] {
  const chunkSize = options?.chunkSizeChars ?? config.rag.chunkSizeChars;
  const overlap = Math.min(options?.chunkOverlapChars ?? config.rag.chunkOverlapChars, Math.floor(chunkSize / 2));

  const chunks: TextChunk[] = [];
  let activeSection: string | null = null;
  let chunkIndex = 0;

  for (const page of pages) {
    const rawParagraphs = page.text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    const units: Array<{ text: string; section: string | null; isHeading: boolean }> = [];
    for (const para of rawParagraphs) {
      const heading = detectHeading(para);
      if (heading) activeSection = heading;
      const parts = splitLongParagraph(para, chunkSize);
      parts.forEach((part, partIdx) => {
        units.push({
          text: part,
          section: activeSection,
          isHeading: Boolean(heading && partIdx === 0),
        });
      });
    }

    let currentText = "";
    let currentSection: string | null = activeSection;

    const flush = () => {
      const trimmed = currentText.trim();
      if (trimmed.length < 20 && chunks.length > 0) {
        // Merge tiny trailing fragment into previous chunk on the same page if reasonable
        const prev = chunks[chunks.length - 1];
        if (prev.pageNumber === page.pageNumber && prev.content.length + trimmed.length < chunkSize + 200) {
          prev.content = `${prev.content}\n\n${trimmed}`;
          prev.tokenEstimate = estimateTokens(prev.content);
          currentText = "";
          return;
        }
      }
      if (!trimmed) return;
      chunks.push({
        chunkIndex: chunkIndex++,
        pageNumber: page.pageNumber,
        sectionTitle: currentSection,
        content: trimmed,
        tokenEstimate: estimateTokens(trimmed),
      });
      currentText = "";
    };

    for (const unit of units) {
      if (currentText.length === 0) {
        currentSection = unit.section;
        currentText = unit.text;
        continue;
      }

      if (unit.isHeading) {
        flush();
        currentSection = unit.section;
        currentText = unit.text;
        continue;
      }

      if (currentText.length + unit.text.length + 2 <= chunkSize) {
        currentText = `${currentText}\n\n${unit.text}`;
      } else {
        const previousSnapshot = currentText;
        flush();
        // Take semantic tail overlap from the previous chunk at word boundary
        let overlapPrefix = "";
        if (overlap > 0 && previousSnapshot.length > 40) {
          const tail = previousSnapshot.slice(-overlap);
          const spaceIdx = tail.indexOf(" ");
          overlapPrefix = (spaceIdx > 0 ? tail.slice(spaceIdx + 1) : tail).trim();
        }
        currentSection = unit.section;
        currentText =
          overlapPrefix && overlapPrefix.length + unit.text.length + 2 <= chunkSize + 150
            ? `${overlapPrefix}\n\n${unit.text}`
            : unit.text;
      }
    }

    flush();
  }

  return chunks;
}
