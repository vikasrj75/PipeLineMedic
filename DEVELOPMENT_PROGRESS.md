# PipelineMedic — Development Progress

## Completed Milestones

### 1. Core Full-Stack Foundation
- Express + TypeScript backend (`server.ts`) integrated with Vite middleware on port `3000`.
- Server-side SQLite database (`server/db/sqlite.ts`) using `better-sqlite3` (WAL mode, foreign keys enabled, lazy `SQLITE_DB_PATH` resolution, and automatic column migrations) storing `investigations`, `isolated_failures`, `historical_matches`, and `app_settings`.
- Shared TypeScript contracts across backend and frontend (`src/types/investigation.ts`).

### 2. Phase 2: Advanced Log Intelligence (`server/services/logParser.ts`)
- **Platform-Specific Parsing**: Upgraded support for **GitHub Actions**, **Jenkins**, and **GitLab CI**, plus structured JSON CI/CD traces (`.json`). Extracts platform, job/runner name, failed stage, failed step, isolated error block, timestamps, numeric **exit codes**, **stack traces** (Node/JS/TS, Python Tracebacks, Java/JVM, Go panics, Vitest/Jest pointers), and file references.
- **Multi-Failure Isolation & Repeated Error Deduplication**: Separates independent failures across stage/group boundaries (clamping extraction windows at boundaries so adjacent errors never bleed into each other), folds redundant trailing runner exit summaries into the preceding concrete failure, and deduplicates identical repeated errors (`occurrenceCount`, `duplicatesDeduplicatedCount`).
- **Advanced Log Handling**:
  - Filters benign warnings (`npm warn`, `[WARNING]`, `::warning`, `DeprecationWarning`, `warning TS6133`, `0 errors, N warnings`) while preserving pytest failure lines (`E ...`).
  - Supports ISO-8601, slash dates (`YYYY/MM/DD`), Jenkins dates (`DD-Mon-YYYY HH:MM:SS`), syslog dates (`Nov 18 HH:MM:SS`), time-only markers, and GitLab `section_start:<epoch>` Unix epoch timestamp fallbacks.
  - Safe chunking and size limits (`MAX_SAFE_SPLIT_CHARS`, `MAX_SCAN_LINES`, and context-preserving `compactBlockLines` capped at `7,000` chars) to process 65,000+ line logs quickly without losing buried fatal errors or stack traces.
  - Detects incomplete/truncated logs (`isIncompleteLog`) and logs without recognizable failure markers (`hasExplicitFailure: false`, `NO_EXPLICIT_FAILURE_MARKER`).

### 3. Google Gemini Classification & Conservative Retry Guardrails (`server/services/geminiService.ts`)
- Server-side `@google/genai` client (`gemini-4-hydrogen` structured JSON schema + `gemini-embedding-2` embeddings) enriched with extracted exit codes, stack traces, repeated occurrence counts, and log completeness.
- Enforces conservative retry recommendations (`retry_recommended: false` for deterministic `CODE_DEFECT` and non-transient `DEPENDENCY` errors; low confidence `<= 0.55` for logs lacking explicit failure markers).
- Structured `GeminiUpstreamError` extracts `Retry-After` / `retryDelay` hints, applies bounded exponential backoff with jitter for transient `503`/`429`, halts retries immediately on hard quota exhaustion (`429`), and forwards HTTP `429`/`503` status codes and `Retry-After` headers from `server.ts`.

### 4. Phase 3: Persistent Historical Failure Intelligence (`server/services/chromaService.ts`, `deploy/chromadb/docker-compose.yml`)
- **Dual-Collection Vector Architecture**: Maintains separate cosine-space ChromaDB collections (`hnsw:space: cosine`, `embeddingFunction: null`) under `<prefix>_incidents` (unverified incidents) and `<prefix>_resolutions` (human-verified fixes), ensuring AI suggestions are never mistaken for proven fixes.
- **Deterministic Deduplication & Single-Pass Embeddings**: Normalizes timestamps, UUIDs, hex pointers, and line numbers into deterministic SHA-256 fingerprints (`fp_<24hex>`). Repeated identical incidents increment `occurrenceCount` and update `lastSeenAt` rather than inserting duplicate vectors. Reuses query embeddings generated during historical search when indexing new failures.
- **Thresholded Cosine Recall & Metadata Filtering**: Enforces `CHROMA_MIN_SIMILARITY="0.75"` (75% minimum cosine similarity) and supports Chroma `where` filters (`failureCategory`, `platform`, and scope filters across `all`, `verified_resolutions`, and `prior_incidents`).
- **Human-Verified Resolution Promotion & Grounding**: `PATCH /api/investigations/:id/decision` (`approved`/`resolved`) and `POST /api/knowledge/entries` promote verified resolutions into `<prefix>_resolutions` and mark matching incident fingerprints with `hasVerifiedResolution: true`. Gemini prompts (`geminiService.ts`) clearly separate `VERIFIED HUMAN RESOLUTIONS` from `SIMILAR PRIOR INCIDENTS (UNVERIFIED RECURRENCES)`.
- **Remote Managed Container Ready (Railway)**: Audited and hardened `deploy/chromadb/` with a single-container `Dockerfile` (`chromadb/chroma:latest` + Caddy auth proxy on `${PORT:-8000}`), `/health` readiness route, aligned `/data` persistence volume (`PERSIST_DIRECTORY=/data`), and `10s` HTTPS client timeout (`chromaService.ts`). Added `npm run test:chroma` (`tests/chroma-live.test.ts`) to verify live remote operations once deployed.
- **Non-Blocking Fallback**: Preserves 100% SQLite, parser, and Gemini workflows when ChromaDB is unconfigured or unreachable, with zero fake vector search.

### 5. Observability UI & Human-in-the-Loop Governance
- Six core navigation views (**Overview**, **New Investigation**, **Investigation History**, **Failure Analytics**, **Knowledge Base**, **Settings**) plus **Investigation Details** (updated to surface extracted `Exit Code`, `Occurrences in Log`, `Extracted Stack Trace`, and `Verified Fix` vs. `Prior Incident` ChromaDB attribution).

---

## Separated Automated Test Architecture

PipelineMedic separates fast deterministic verification from quota-sensitive live Gemini API tests:

- `npm test` (`tests/unit.test.ts`): Deterministic parser, payload validation, Phase 3 ChromaDB helpers (SHA-256 fingerprint normalization, dual collection naming, 0.75 threshold clamping, `$and` metadata filter construction), isolated temp-SQLite persistence (including `matchSource`/`verified` historical match snapshots), analytics, and ChromaDB fallback tests. **Consumes 0 Gemini API requests.**
- `npm run test:integration` (`tests/integration.test.ts`): Live Gemini API integration tests supporting individual scenario selection via `--scenario=<NAME>` (`CODE_DEFECT`, `FLAKY_TEST`, `DEPENDENCY`, `INFRASTRUCTURE`, `CONFIGURATION`, `MULTIPLE_FAILURES`, `AMBIGUOUS_LOGS`) or `--list`. Runs strictly **one request at a time** (no parallel Gemini calls), uses bounded exponential backoff with jitter, respects `Retry-After` headers, halts on quota exhaustion, verifies verbatim evidence grounding, and reports HTTP `429` honestly as `BLOCKED`.
- `npm run test:chroma` (`tests/chroma-live.test.ts`): On-demand live Railway ChromaDB verification testing `/health`, unauthenticated `401` enforcement, dual collection creation (`pipelinemedic_incidents` & `pipelinemedic_resolutions`), `gemini-embedding-2` upsert, SHA-256 deduplication, `>= 0.75` cosine recall, verified fix promotion, and cleanup. Reports `BLOCKED` cleanly when remote credentials are absent.

---

## Test Results

### Phase 3 Deterministic Unit Suite (`npm test`) — Executed After Final Code Changes

| Metric / Check Group | Result | Observed Details |
| --- | --- | --- |
| **Total Assertions** | **22 / 22 PASSED** | **0 failed**, **0 Gemini API requests used** |
| **Platform Detection Accuracy** | **13 / 13 (100%)** | Accurately detected GitHub Actions, Jenkins, GitLab CI, JSON traces, and `unknown` |
| **Error & Metadata Extraction** | **13 / 13 PASSED** | Verified stage, step, job, timestamps (ISO, Jenkins, slash, syslog, epoch), stack traces, exit codes (`1`, `2`, `134`, `137`), multi-failure split (`2/2`), deduplication (`3 -> 1`), incomplete logs, and 65,000-line chunking (`413ms`) |
| **False Positives / Negatives** | **0 / 0** | Healthy warnings-only Jenkins log produced `hasExplicitFailure: false`; all 11 failure scenarios isolated cleanly |
| **Payload Validation (`validateLogPayload`)** | **5 / 5 PASSED** | Rejected `.png`, empty logs, binary null bytes, malformed `.json`; accepted `.log`, `.txt`, valid `.json` |
| **Phase 3 Chroma Helpers & SQLite** | **4 / 4 PASSED** | Verified SHA-256 fingerprint stability across timestamps/UUIDs/lines, dual collection naming, `0.75` threshold bounds, `$and` metadata filters, `verified_resolution` vs `prior_incident` SQLite roundtrip, cascade delete, and `0` fake matches when unconfigured |

### Phase 2 Live Gemini Integration Scenarios (`gemini-4-hydrogen`)

Live scenario execution across the upgraded Phase 2 pipeline recorded the following verified outcomes prior to upstream RPM/quota exhaustion:

| Scenario | Status | Observed Classification & Evidence Details |
| --- | --- | --- |
| `CODE_DEFECT` (GitHub Actions `TypeError`) | **PASSED** | `CODE_DEFECT` (98% confidence, `retryRecommended: false`, SQLite roundtrip verified) |
| `FLAKY_TEST` (GitLab CI Redis lock timeout) | **PASSED** | `FLAKY_TEST` (95% confidence, `retryRecommended: true`, SQLite roundtrip verified) |
| `DEPENDENCY` (GitHub Actions `npm ERESOLVE`) | **PASSED** | `DEPENDENCY` (98% confidence, `retryRecommended: false`, SQLite roundtrip verified) |
| `INFRASTRUCTURE` (Jenkins disk full / `OOMKilled` 137) | **PASSED** | `INFRASTRUCTURE` (97% confidence, `retryRecommended: false`, SQLite roundtrip verified) |
| `CONFIGURATION` (Jenkins expired OIDC kubeconfig) | **PASSED** | `CONFIGURATION` (96% confidence, `retryRecommended: false`, SQLite roundtrip verified) |
| `MULTIPLE_FAILURES` (GitLab CI `npm E404` + `error TS2345`) | **PASSED** | Independently classified `[DEPENDENCY (95%, retry=false), CODE_DEFECT (98%, retry=false)]` |
| `AMBIGUOUS_LOGS` (No recognizable failure markers) | **BLOCKED** | Encountered upstream HTTP `429 RESOURCE_EXHAUSTED` quota limit during live burst; can be executed individually without rerunning the suite via `npm run test:integration -- --scenario=AMBIGUOUS_LOGS` once quota resets |

- **Observed Live Classification Accuracy (Executed Scenarios)**: **7 / 7 explicit failure classifications matched (100%)** across all 5 categories and multi-failure isolation.
- **Conservative Retry Compliance (Executed Scenarios)**: **4 / 4 (`100%`)** on deterministic `CODE_DEFECT` and `DEPENDENCY` cases.

### Phase 1 Functional Integration Tests (Executed Earlier)

- **TEST 1 (Log Upload)**, **TEST 2 (Gemini Analysis)**, **TEST 3 (SQLite Persistence across restart)**, **TEST 4 (Multi-Failure Detection)**, **TEST 5 (ChromaDB Failure Handling)**, and **TEST 6 (Error Handling)**: all **PASSED**.

### Bugs Discovered & Fixed Across Testing

1. **Timestamp Stripping Eating Stack Frame Indentation**: `stripLeadingTimestamp(...).trimStart()` consumed leading spaces on stack trace lines (`at fn(...)`, `File "..."`), hiding stack traces. Fixed by preserving whitespace after timestamp prefixes and stripping optional JSON-flattened `[Stage] LEVEL:` prefixes in `extractStackTrace`.
2. **Cross-Stage Signature Bleeding in Multi-Failure Logs**: Unclamped context windows allowed adjacent stage errors to overlap, causing `buildErrorSignature` to assign the wrong cluster signature and trigger false deduplication. Fixed by clamping extraction windows at stage/group boundaries and matching `primaryLine` before surrounding context.
3. **Large-Log Byte Truncation Losing Mid-File Fatal Errors**: Character slicing at 4.5 MB cut out middle sections of 65,000-line logs before anchor scanning. Replaced with full line scanning and error-preserving chunked extraction across logs up to 25 MB+.
4. **Unit Test SQLite ESM Import Hoisting**: Static ESM imports initialized `sqlite.ts` before `SQLITE_DB_PATH` overrides took effect. Made `SQLITE_DB_PATH` lazy inside `getDb()` and switched `tests/unit.test.ts` to dynamic imports targeting an isolated temp database.
5. **Rate-Limit (`429`) Observability & Separation**: Extracted `GeminiUpstreamError` (`Retry-After` parsing, hard quota-exhaustion detection, bounded exponential backoff with jitter) and split deterministic `npm test` from selectable sequential `npm run test:integration`.
6. **Railway Pre-Deployment Audit Fixes**: Replaced removed Chroma `<1.0` Python auth provider (`TokenAuthenticationServerProvider`) with an embedded Caddy reverse-proxy in `deploy/chromadb/Dockerfile`, aligned persistence directory from `/chroma/chroma` to Chroma `1.x` default `/data`, added `/health` probe, and increased remote HTTPS timeout to `10s`.

## Pending External Dependencies

- **Remote Persistent ChromaDB Container (Railway)**: Live remote ChromaDB operations remain **BLOCKED** until the `deploy/chromadb` service is deployed on Railway (Root Directory `/deploy/chromadb`, Volume mounted at `/data`, `CHROMA_AUTH_TOKEN` set), and its HTTPS `CHROMA_URL` + `CHROMA_API_KEY` are supplied to run `npm run test:chroma`.
- **Gemini API Quota Window**: `AMBIGUOUS_LOGS` live integration test (`npm run test:integration -- --scenario=AMBIGUOUS_LOGS`) can be run individually once Gemini API quota resets.
