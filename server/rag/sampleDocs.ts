export interface SampleDocSeed {
  title: string;
  filename: string;
  docVersionLabel: string;
  content: string;
}

export const SAMPLE_ENTERPRISE_DOCS: SampleDocSeed[] = [
  {
    title: "Auth Service Architecture & Security Policy",
    filename: "auth-service-architecture-v2.md",
    docVersionLabel: "v2.0",
    content: `# Auth Service Architecture & Security Policy (v2.0)

## 1. Service Ownership and Boundaries
The Auth Service is developed by the Identity Platform Team and maintained by the Security Operations team. It handles workforce single sign-on (SSO), hardware-key MFA, role-based access control (RBAC), and API token issuance for all internal microservices including the API Gateway, Payments API, and Order Service.

## 2. Authentication and Password Standards
All workforce accounts require SSO backed by hardware-key or TOTP MFA. Local service passwords must be at least 16 characters long and hashed using Argon2id or scrypt (N >= 16384). Passwords must never be stored in plaintext or committed to source control.

Session tokens issued as signed HS256/RS256 JSON Web Tokens (JWT) expire after 12 hours. Refresh tokens rotate on every exchange and are invalidated immediately on logout or role demotion.

## 3. Data Stores and Dependencies
The Auth Service depends on PostgreSQL Primary for user accounts, organizations, and audit logs, and uses Redis Session Cache for revocation lists and rate-limit counters. It communicates with the API Gateway over internal mTLS gRPC.

## 4. Tenant Isolation and Upload Controls
Every database query and vector similarity search must enforce org_id tenant isolation and document visibility filtering at the backend layer. File uploads are restricted to PDF, DOCX, TXT, and MD formats up to 15 MB, validated by extension, MIME type, and binary magic bytes. Untrusted document excerpts passed to LLMs must be enclosed inside delimited untrusted_context tags.

## 5. Security Incident Reporting Window
Suspected credential leaks or unauthorized access events must be reported to Security Operations within 30 minutes via #sec-incidents. Severity-1 incidents trigger executive review within 24 hours and a formal post-mortem within 5 business days.`,
  },
  {
    title: "Payments API Specification (v1)",
    filename: "payments-api-v1-spec.md",
    docVersionLabel: "v1.4",
    content: `# Payments API Specification (v1.4)

## 1. Overview and Dependencies
The Payments API is maintained by the Billing Core Team and processes checkout charges, refunds, and ledger settlement. It depends on the Auth Service for bearer token verification, PostgreSQL Ledger for ACID transaction storage, and the Stripe Webhook Worker for asynchronous reconciliation.

## 2. Request Authentication and Rate Limits
Clients authenticate requests to Payments API using the X-Payment-Token header with a 30-second upstream timeout. Standard merchant API keys are rate-limited to 120 requests per minute per organization. Idempotency keys are optional on /v1/charges requests.

## 3. Reliability Targets
Payments API targets 99.95% monthly uptime with p95 checkout authorization latency under 350 milliseconds. All ledger mutations execute inside serializable PostgreSQL transactions.

## 4. Known Constraints
Legacy v1 endpoints do not emit distributed OpenTelemetry trace spans across the Stripe Webhook Worker boundary, which increases root-cause investigation time during timeout spikes.`,
  },
  {
    title: "Payments API v2 Migration Note",
    filename: "payments-api-v2-migration.md",
    docVersionLabel: "v2.0",
    content: `# Payments API v2 Migration Note (v2.0)

## 1. Superseding Contract Changes
Payments API v2 supersedes Payments API v1 for all new checkout integrations starting Q2. The Order Service must migrate from v1 to v2 before the end of the quarter.

## 2. Breaking Authentication and Timeout Policy
Unlike v1, Payments API v2 rejects the X-Payment-Token header and requires standard Authorization: Bearer JWT tokens issued by the Auth Service. Upstream gateway timeout is reduced from 30 seconds to 8 seconds to fail fast under saturation. Merchant rate limits are tightened from 120 requests per minute to 60 requests per minute during rollout, and the Idempotency-Key header is now strictly mandatory on every POST /v2/charges call.

## 3. Architecture & Observability Upgrade
Payments API v2 uses OpenTelemetry tracing propagated to the Stripe Webhook Worker and introduces a dedicated read replica on PostgreSQL Ledger for settlement reporting queries.

## 4. Unresolved Migration Questions
- Open question: Will enterprise legacy partners receive a 90-day exception for the mandatory Idempotency-Key header?
- Pending task: Billing Core Team must publish rollback benchmarks for dual-write ledger reconciliation before deprecating v1.`,
  },
  {
    title: "ADR-014: PostgreSQL Primary Storage Decision",
    filename: "adr-014-postgresql-storage.md",
    docVersionLabel: "v1.0",
    content: `# ADR-014: Adopt PostgreSQL as Primary Transactional Database

## Status and Date
Status: Accepted · Decided: 2025-11-12 · Project: Core Platform

## Context
The Core Platform required a durable transactional database capable of enforcing multi-tenant foreign keys, storing relational audit logs, and supporting ACID settlement guarantees for both the Auth Service and Payments API.

## Decision
We selected PostgreSQL 16 as the primary relational store for organizational memberships, document metadata, knowledge graph relationships, and ledger transactions. Write-ahead log (WAL) archiving provides an RPO of 5 minutes and an RTO of 30 minutes.

## Rejected Alternatives
- MongoDB: Rejected due to weaker cross-collection relational integrity for RBAC memberships and financial ledger joins.
- DynamoDB: Rejected because ad-hoc graph relationship queries and multi-column filters would require excessive secondary indexes and operational complexity.

## Requirements and Follow-Up Tasks
- Requirement: All tenant tables must include org_id indexes and parameterized SQL access only.
- Milestone: Quarterly backup restore drill owned by Platform Reliability Team.
- Unresolved issue: Evaluate partitioning strategy for activity_logs once annual rows exceed 50 million.`,
  },
  {
    title: "INC-2042: Checkout Latency Spike Post-Incident Notes",
    filename: "inc-2042-checkout-latency.md",
    docVersionLabel: "v1.0",
    content: `# INC-2042: Checkout Latency Spike Investigation

## Severity and Affected Services
Severity: sev-2 (High) · Occurred: 2026-02-14T14:12:00Z
Affected Services: Payments API, Order Service, PostgreSQL Ledger, API Gateway

## Summary
Checkout authorization requests experienced p95 latency spikes above 4,200 ms and elevated HTTP 504 errors affecting approximately 28% of EU checkout sessions for 43 minutes.

## Timestamped Timeline
- 2026-02-14T14:12:00Z — PagerDuty fired Sev-2 alert: Payments API p95 latency crossed 1,500 ms threshold.
- 2026-02-14T14:18:00Z — On-call SRE confirmed connection pool utilization on PostgreSQL Ledger reached 98%.
- 2026-02-14T14:31:00Z — Settlement reporting batch job paused manually by Billing Core Team.
- 2026-02-14T14:55:00Z — Connection pool dropped below 40% and checkout p95 latency returned to 290 ms.

## Verifiable Evidence Findings
- Database monitoring logs show PostgreSQL Ledger active connections peaked at 196/200 between 14:15Z and 14:30Z.
- API Gateway returned 504 timeouts exclusively on POST /v1/charges calls waiting past the 30-second timeout.
- Pausing the scheduled settlement export correlated directly with recovery of connection pool headroom within 6 minutes.

## Unconfirmed Hypotheses
- A missing composite index on the settlement ledger query may have caused prolonged sequential scans.
- Retries from the Order Service under timeout pressure may have amplified the connection storm; trace correlation was unavailable on v1.

## Recommended Investigation Steps
- Run EXPLAIN ANALYZE on the settlement reporting query against the staging snapshot.
- Complete migration to Payments API v2 with read-replica routing and OpenTelemetry trace spans.
- Add PgBouncer transaction pooling caps per reporting worker.`,
  },
];
