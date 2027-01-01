import path from "node:path";
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import { config } from "../config.ts";

export type SupportedFileType = "pdf" | "docx" | "txt";

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface ExtractedDocument {
  fileType: SupportedFileType;
  pageCount: number;
  pages: ExtractedPage[];
  fullText: string;
}

const ALLOWED_EXTENSIONS = new Map<string, SupportedFileType>([
  [".pdf", "pdf"],
  [".docx", "docx"],
  [".txt", "txt"],
  [".md", "txt"],
]);

const ALLOWED_MIMES: Record<SupportedFileType, string[]> = {
  pdf: ["application/pdf"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/octet-stream",
    "application/zip",
  ],
  txt: ["text/plain", "text/markdown", "application/octet-stream"],
};

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName || "document.txt");
  // Strip control chars, path separators, and unsafe symbols while keeping readable names
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").replace(/_{2,}/g, "_").trim();
  return cleaned.slice(0, 140) || "document.txt";
}

export function validateUploadedFile(
  filename: string,
  mimeType: string,
  buffer: Buffer
): SupportedFileType {
  if (!buffer || buffer.length === 0) {
    throw new Error("Uploaded file is empty.");
  }
  if (buffer.length > config.maxFileSizeBytes) {
    const mb = Math.round(config.maxFileSizeBytes / (1024 * 1024));
    throw new Error(`File exceeds maximum allowed size of ${mb} MB.`);
  }

  const ext = path.extname(filename).toLowerCase();
  const fileType = ALLOWED_EXTENSIONS.get(ext);
  if (!fileType) {
    throw new Error("Unsupported file type. Upload a PDF, DOCX, TXT, or MD document.");
  }

  const normalizedMime = (mimeType || "application/octet-stream").toLowerCase().split(";")[0].trim();
  if (!ALLOWED_MIMES[fileType].includes(normalizedMime)) {
    throw new Error(`Invalid MIME type (${normalizedMime}) for ${ext} document.`);
  }

  // Magic-byte signature checks to prevent spoofed file extensions
  if (fileType === "pdf") {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new Error("Invalid PDF file signature.");
    }
  } else if (fileType === "docx") {
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      (buffer[2] !== 0x03 && buffer[2] !== 0x05)
    ) {
      throw new Error("Invalid DOCX archive signature.");
    }
  } else if (fileType === "txt") {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0)) {
      throw new Error("Binary content is not allowed in text documents.");
    }
  }

  return fileType;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractDocumentText(
  buffer: Buffer,
  fileType: SupportedFileType
): Promise<ExtractedDocument> {
  if (fileType === "txt") {
    const text = normalizeText(buffer.toString("utf8"));
    if (!text) {
      throw new Error("No readable text found in document.");
    }
    return {
      fileType,
      pageCount: 1,
      pages: [{ pageNumber: 1, text }],
      fullText: text,
    };
  }

  if (fileType === "docx") {
    const result = await mammoth.extractRawText({ buffer });
    const text = normalizeText(result.value || "");
    if (!text) {
      throw new Error("No readable text could be extracted from the DOCX file.");
    }
    // Split long DOCX documents into logical ~2800-char page approximations for citation references
    const pages: ExtractedPage[] = [];
    if (text.length <= 3200) {
      pages.push({ pageNumber: 1, text });
    } else {
      const paragraphs = text.split(/\n{2,}/);
      let current = "";
      let pageNum = 1;
      for (const para of paragraphs) {
        if (current.length > 0 && current.length + para.length > 2800) {
          pages.push({ pageNumber: pageNum++, text: current.trim() });
          current = para;
        } else {
          current = current ? `${current}\n\n${para}` : para;
        }
      }
      if (current.trim()) {
        pages.push({ pageNumber: pageNum, text: current.trim() });
      }
    }
    return {
      fileType,
      pageCount: pages.length,
      pages,
      fullText: text,
    };
  }

  // PDF extraction using pure-JS unpdf
  const pdfData = await extractPdfText(new Uint8Array(buffer), { mergePages: false });
  const rawPages = Array.isArray(pdfData.text) ? pdfData.text : [String(pdfData.text || "")];
  const pages: ExtractedPage[] = [];

  rawPages.forEach((pageRaw, idx) => {
    const cleaned = normalizeText(pageRaw || "");
    if (cleaned.length > 0) {
      pages.push({ pageNumber: idx + 1, text: cleaned });
    }
  });

  if (pages.length === 0) {
    throw new Error(
      "No extractable text found in PDF. Scanned image-only PDFs require OCR before indexing."
    );
  }

  return {
    fileType,
    pageCount: pdfData.totalPages || pages.length,
    pages,
    fullText: pages.map((p) => p.text).join("\n\n"),
  };
}
