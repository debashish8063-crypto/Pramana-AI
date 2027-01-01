import express, { type Request, type Response, type NextFunction } from "express";
import { config } from "./config.ts";
import authRoutes from "./routes/authRoutes.ts";
import documentRoutes from "./routes/documentRoutes.ts";
import chatRoutes from "./routes/chatRoutes.ts";
import dashboardRoutes from "./routes/dashboardRoutes.ts";
import orgRoutes from "./routes/orgRoutes.ts";
import intelligenceRoutes from "./routes/intelligenceRoutes.ts";

export function createApiApp() {
  const app = express();
  app.set("trust proxy", 1);

  // Baseline security headers (avoid X-Frame-Options: DENY so preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    next();
  });

  // Strict CORS allowlist when cross-origin access is explicitly configured
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: "2mb" }));

  // Health probe
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "pramana-ai",
      platform: "Enterprise Knowledge Intelligence Platform",
      llmModel: config.llmModel,
      embeddingModel: config.embeddingModel,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/org", orgRoutes);
  app.use("/api/documents", documentRoutes);
  app.use("/api/chat", chatRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/intelligence", intelligenceRoutes);

  // API 404 handler
  app.use("/api/*", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  // Sanitized global error handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: "Malformed JSON request body." });
      return;
    }
    if (err?.type === "entity.too.large") {
      res.status(413).json({ error: "Request body exceeds allowed size limit." });
      return;
    }
    console.error("[API Error]", err?.message || err);
    res.status(500).json({ error: "An unexpected server error occurred." });
  });

  return app;
}
