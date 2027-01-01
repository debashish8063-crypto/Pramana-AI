import crypto from "node:crypto";
import path from "node:path";

// Keep ephemeral signing secret in memory if JWT_SECRET is not configured in env.
// Never hardcode literal signing secrets.
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString("hex");

const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2";
const VALID_EMBEDDING_MODEL_PATTERN = /^(models\/)?gemini-embedding-[\w.-]+$/;

function resolveEmbeddingModel(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return DEFAULT_EMBEDDING_MODEL;
  if (!VALID_EMBEDDING_MODEL_PATTERN.test(trimmed)) {
    console.warn(
      `[Config] Ignoring invalid or unsupported EMBEDDING_MODEL="${trimmed}"; using "${DEFAULT_EMBEDDING_MODEL}".`
    );
    return DEFAULT_EMBEDDING_MODEL;
  }
  return trimmed.replace(/^models\//, "");
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  dbPath: process.env.SQLITE_DB_PATH
    ? path.resolve(process.env.SQLITE_DB_PATH)
    : path.resolve(process.cwd(), "data", "nexus.db"),
  jwtSecret:
    process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 16
      ? process.env.JWT_SECRET
      : EPHEMERAL_JWT_SECRET,
  jwtExpiresInSeconds: Number(process.env.JWT_EXPIRES_SECONDS || 60 * 60 * 12), // 12 hours
  maxFileSizeBytes: Number(process.env.MAX_UPLOAD_BYTES || 15 * 1024 * 1024), // 15 MB
  allowedOrigins: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  llmModel: process.env.LLM_MODEL || "gemini-helium",
  embeddingModel: resolveEmbeddingModel(process.env.EMBEDDING_MODEL),
  rag: {
    chunkSizeChars: Number(process.env.CHUNK_SIZE_CHARS || 1100),
    chunkOverlapChars: Number(process.env.CHUNK_OVERLAP_CHARS || 180),
    topK: Number(process.env.RAG_TOP_K || 8),
    rerankTopK: Number(process.env.RAG_RERANK_TOP_K || 6),
    minScoreThreshold: Number(process.env.RAG_MIN_SCORE || 0.25),
    maxContextChars: Number(process.env.RAG_MAX_CONTEXT_CHARS || 10500),
  },
};
