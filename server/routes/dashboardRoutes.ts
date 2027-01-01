import { Router } from "express";
import { requireAuth, type AuthenticatedRequest } from "../auth.ts";
import { getDb } from "../db.ts";

const router = Router();
router.use(requireAuth);

router.get("/overview", (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const userId = req.user!.id;
  const orgId = req.user!.orgId;

  const docStats = db
    .prepare(
      `SELECT
         COUNT(*) AS total_docs,
         SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready_docs,
         SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing_docs,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_docs,
         COALESCE(SUM(chunk_count), 0) AS total_chunks,
         COALESCE(SUM(file_size), 0) AS total_bytes,
         COALESCE(SUM(page_count), 0) AS total_pages
       FROM documents
       WHERE org_id = ? AND (visibility = 'workspace' OR user_id = ?)`
    )
    .get(orgId, userId) as any;

  const queryStats = db
    .prepare(
      `SELECT
         COUNT(*) AS total_queries,
         COALESCE(AVG(total_ms), 0) AS avg_latency_ms,
         COALESCE(AVG(retrieval_ms), 0) AS avg_retrieval_ms,
         SUM(CASE WHEN grounded = 1 THEN 1 ELSE 0 END) AS grounded_queries
       FROM chat_messages
       WHERE org_id = ? AND role = 'assistant'`
    )
    .get(orgId) as any;

  const entityCount = db
    .prepare("SELECT COUNT(*) AS count FROM graph_entities WHERE org_id = ?")
    .get(orgId) as { count: number };

  const relationCount = db
    .prepare("SELECT COUNT(*) AS count FROM graph_relationships WHERE org_id = ?")
    .get(orgId) as { count: number };

  const decisionCount = db
    .prepare("SELECT COUNT(*) AS count FROM project_decisions WHERE org_id = ?")
    .get(orgId) as { count: number };

  const workflowCount = db
    .prepare("SELECT COUNT(*) AS count FROM workflow_runs WHERE org_id = ?")
    .get(orgId) as { count: number };

  const sessionCount = db
    .prepare("SELECT COUNT(*) AS count FROM chat_sessions WHERE org_id = ? AND user_id = ?")
    .get(orgId, userId) as { count: number };

  const docsByType = db
    .prepare(
      `SELECT file_type AS fileType, COUNT(*) AS count, COALESCE(SUM(chunk_count), 0) AS chunks
       FROM documents
       WHERE org_id = ? AND (visibility = 'workspace' OR user_id = ?)
       GROUP BY file_type
       ORDER BY chunks DESC`
    )
    .all(orgId, userId) as Array<{ fileType: string; count: number; chunks: number }>;

  const topDocs = db
    .prepare(
      `SELECT id, title, file_type AS fileType, source_type AS sourceType,
              doc_version_label AS docVersionLabel, version_number AS versionNumber,
              chunk_count AS chunkCount, page_count AS pageCount, status,
              visibility, updated_at AS updatedAt
       FROM documents
       WHERE org_id = ? AND (visibility = 'workspace' OR user_id = ?)
       ORDER BY updated_at DESC
       LIMIT 6`
    )
    .all(orgId, userId) as Array<any>;

  const recentInvestigations = db
    .prepare(
      `SELECT s.id, s.title, s.updated_at AS updatedAt, COUNT(m.id) AS messageCount
       FROM chat_sessions s
       LEFT JOIN chat_messages m ON m.session_id = s.id
       WHERE s.org_id = ? AND s.user_id = ?
       GROUP BY s.id
       ORDER BY s.updated_at DESC
       LIMIT 5`
    )
    .all(orgId, userId) as Array<any>;

  const recentWorkflows = db
    .prepare(
      `SELECT id, title, template_name AS templateName, status, updated_at AS updatedAt
       FROM workflow_runs
       WHERE org_id = ?
       ORDER BY updated_at DESC
       LIMIT 5`
    )
    .all(orgId) as Array<any>;

  const recentQueries = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
       FROM chat_messages
       WHERE org_id = ? AND role = 'assistant'
       GROUP BY day
       ORDER BY day DESC
       LIMIT 7`
    )
    .all(orgId) as Array<{ day: string; count: number }>;

  const dayMap = new Map(recentQueries.map((r) => [r.day, Number(r.count)]));
  const querySeries: Array<{ day: string; label: string; count: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { weekday: "short" });
    querySeries.push({ day: key, label, count: dayMap.get(key) || 0 });
  }

  const activity = db
    .prepare(
      `SELECT id, action, resource_type AS resourceType, resource_id AS resourceId, summary, created_at AS createdAt
       FROM activity_logs
       WHERE org_id = ?
         AND resource_type NOT IN ('trust_center', 'contradiction', 'incident', 'change_impact', 'github')
       ORDER BY created_at DESC
       LIMIT 10`
    )
    .all(orgId) as Array<any>;

  const totalQueries = Number(queryStats.total_queries || 0);
  const groundedQueries = Number(queryStats.grounded_queries || 0);

  res.json({
    metrics: {
      totalDocuments: Number(docStats.total_docs || 0),
      readyDocuments: Number(docStats.ready_docs || 0),
      processingDocuments: Number(docStats.processing_docs || 0),
      failedDocuments: Number(docStats.failed_docs || 0),
      totalChunks: Number(docStats.total_chunks || 0),
      totalPages: Number(docStats.total_pages || 0),
      totalBytes: Number(docStats.total_bytes || 0),
      totalEntities: Number(entityCount.count || 0),
      totalRelationships: Number(relationCount.count || 0),
      totalDecisions: Number(decisionCount.count || 0),
      totalWorkflowRuns: Number(workflowCount.count || 0),
      totalSessions: Number(sessionCount.count || 0),
      totalQueries,
      groundedRate: totalQueries > 0 ? Number((groundedQueries / totalQueries).toFixed(3)) : null,
      avgLatencyMs: Math.round(Number(queryStats.avg_latency_ms || 0)),
      avgRetrievalMs: Math.round(Number(queryStats.avg_retrieval_ms || 0)),
    },
    docsByType,
    topDocs,
    recentInvestigations,
    recentWorkflows,
    querySeries,
    recentActivity: activity,
  });
});

export default router;
