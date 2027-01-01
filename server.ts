import "dotenv/config";
import path from "node:path";
import fs from "node:fs";
import express from "express";
import { createServer as createViteServer } from "vite";
import { createApiApp } from "./server/app.ts";
import { config } from "./server/config.ts";
import { getDb } from "./server/db.ts";

async function startServer() {
  // Ensure database schema is initialized before serving requests
  getDb();

  const app = createApiApp();

  if (config.isProd) {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send("Production build missing. Run npm run build first.");
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(config.port, "0.0.0.0", () => {
    console.log(`Pramana AI running on http://0.0.0.0:${config.port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Pramana AI server:", err);
  process.exit(1);
});
