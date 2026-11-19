# PipelineMedic — Project Context

**Tagline:** Your Intelligent CI/CD Failure Investigation Agent

## System Purpose

PipelineMedic is a full-stack CI/CD failure investigation and decision-support platform designed for DevOps engineers and SREs. It ingests failed pipeline logs from GitHub Actions, Jenkins, and GitLab CI (`.log`, `.txt`, `.json`), isolates true failure clusters from benign warnings, classifies root causes using Google Gemini on the backend, searches and indexes historical incident memory through a configurable ChromaDB vector adapter, and enforces human-in-the-loop approval before any remediation or retry is executed.

## Architecture Overview

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide React.
  - Six core workspace views (`Overview`, `New Investigation`, `Investigation History`, `Failure Analytics`, `Knowledge Base`, `Settings`) plus a dedicated `Investigation Details` drill-down view showing root cause, evidence, extracted block, stack trace, exit code, occurrence count, suggested fix, and human approval actions.
  - Persistent ChromaDB connection status displayed in the sidebar footer, Overview header, New Investigation page, Investigation Details page, Knowledge Base, and Settings.
- **Backend (`server.ts`, `server/`)**: Node.js + Express + TypeScript (`tsx` in dev, `node server.ts` on port `3000`).
  - **`server/services/logParser.ts`**: Platform-aware deterministic parser and multi-failure isolator supporting GitHub Actions, Jenkins, GitLab CI, and structured JSON payloads. Strips ANSI sequences, filters benign warnings, handles multi-format timestamps (including GitLab Unix epochs), extracts stack traces and exit codes, chunks 65,000+ line logs safely without dropping buried errors, detects incomplete/no-marker logs, and deduplicates identical repeated failures.
  - **`server/services/geminiService.ts`**: Server-side `@google/genai` integration using `gemini-4-hydrogen` (structured JSON schema classification with conservative retry policy guardrails) and `gemini-embedding-2` (semantic embeddings for ChromaDB), wrapped with `GeminiUpstreamError` (`Retry-After` parsing, hard quota-exhaustion detection, and bounded exponential backoff with jitter).
  - **`server/services/validation.ts`**: Shared payload validation rejecting unsupported file formats, empty payloads, null-byte binary data, and malformed JSON.
  - **`server/services/chromaService.ts`**: Dedicated `ChromaVectorAdapter` wrapping the official `chromadb` SDK (`ChromaClient` for hosted HTTP/HTTPS servers and `CloudClient` for Chroma Cloud). Implements Phase 3 dual-collection vector memory (`<prefix>_incidents` for unverified failure recurrences and `<prefix>_resolutions` for human-verified resolutions using `hnsw:space: cosine`), `gemini-embedding-2` embeddings with single-pass reuse, `0.75` cosine similarity threshold filtering (`CHROMA_MIN_SIMILARITY`), deterministic SHA-256 incident fingerprint deduplication (`fp_<24hex>` + `occurrenceCount`), and Chroma `where` metadata filtering (`failureCategory`, `platform`, and memory `scope`).
  - **`server/db/sqlite.ts`**: Server-side SQLite (`better-sqlite3`, WAL mode, lazy `SQLITE_DB_PATH` resolution, safe `PRAGMA table_info` migrations) persisting full investigations, raw logs, isolated multi-failure records (`exit_code`, `stack_trace`, `occurrence_count`), historical match snapshots (`match_source`, `verified`), human approval decisions, and runtime ChromaDB configuration overrides.
- **ChromaDB Container Deployment (`deploy/chromadb/`)**: Single-container Railway Dockerfile (`Dockerfile`, `Caddyfile`, `start.sh`, `railway.toml`) pairing `chromadb/chroma:latest` (`/api/v2`, `/data` persistent volume) with a Caddy reverse proxy on `${PORT:-8000}` validating `X-Chroma-Token` / `Authorization: Bearer` against `CHROMA_AUTH_TOKEN` and exposing `/health` for Railway probes.
- **Testing Architecture (`tests/`)**:
  - **`tests/unit.test.ts` (`npm test`)**: Fast deterministic parser, validation, isolated temp-SQLite persistence, Phase 3 fingerprint/threshold/filter logic, analytics, and ChromaDB fallback suite (0 Gemini API calls).
  - **`tests/integration.test.ts` (`npm run test:integration`)**: Sequential live Gemini integration suite with `--scenario=<NAME>` individual selection, `Retry-After` compliance, bounded backoff with jitter, quota-exhaustion halting, verbatim evidence verification, and honest `BLOCKED` reporting for HTTP `429`.
  - **`tests/chroma-live.test.ts` (`npm run test:chroma`)**: On-demand live Railway ChromaDB verification script checking `/health`, unauthenticated `401` rejection, dual collection creation, `gemini-embedding-2` upsert, SHA-256 deduplication, `>= 0.75` cosine recall, verified resolution promotion, and metadata filtering.

## Current ChromaDB Integration Status

Because Chroma Cloud registration is unavailable (`SIGNUPS_DISABLED`), Phase 3 implements a persistent remote-ready ChromaDB architecture with zero fake vector fallbacks:

- **Managed Container Hosting Path (Railway)**: Ready to deploy from Root Directory `/deploy/chromadb` with a Railway Volume mounted at `/data`, `IS_PERSISTENT="TRUE"`, `CHROMA_AUTH_TOKEN` secret, Healthcheck Path `/health`, and Public Networking Target Port `8000`.
- **Environment Variable Support**: Configured via `CHROMA_MODE` (`http` or `cloud`), `CHROMA_URL`, `CHROMA_API_KEY` (matching Railway `CHROMA_AUTH_TOKEN`), `CHROMA_COLLECTION` prefix (default `pipelinemedic` -> `pipelinemedic_incidents` + `pipelinemedic_resolutions`), and `CHROMA_MIN_SIMILARITY` (default `0.75`).
- **Dual-Collection Verified vs. Unverified Memory**: Raw failure incidents are deduplicated by SHA-256 fingerprint into `<prefix>_incidents` (`verified: false`). Only engineer-approved resolutions (`Approve` / `Mark Resolved`) or manually curated Knowledge Base entries are promoted into `<prefix>_resolutions` (`verified: true`), and Gemini prompts strictly separate verified fixes from unverified prior recurrences.
- **Runtime Settings Override**: Configurable in the **Settings** view and persisted in SQLite (`app_settings`), with an explicit **Use Environment Defaults** reset option.
- **Honest Status & Zero Simulation**: When a remote ChromaDB URL/token is not yet connected, `chromaService.ts` returns `configured: false, connected: false` (or `configured: true, connected: false` on unreachable timeout). The platform never uses SQLite `LIKE`, local arrays, or hardcoded matches as fake vector search.
- **Uninterrupted Core Workflow**: When ChromaDB is unconfigured or unreachable, log upload/pasting, deterministic failure isolation, Gemini AI root-cause diagnosis, SQLite persistence, analytics, and human approval workflows all continue normally.
