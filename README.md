# PipelineMedic

**Your Intelligent CI/CD Failure Investigation Agent**

PipelineMedic is a full-stack CI/CD failure investigation and decision-support platform. It ingests failed pipeline logs from GitHub Actions, Jenkins, and GitLab CI (`.log`, `.txt`, `.json`), isolates true failure blocks from benign warnings, retrieves semantically similar historical incidents from ChromaDB vector memory, classifies root causes using Google Gemini on the backend, and presents human-reviewed corrective recommendations.

## Architecture

- **Frontend (`src/`)**: React + TypeScript + Tailwind CSS + Recharts + Lucide icons.
  - **Overview**: Executive telemetry (total/successful investigations, category breakdown, severity distribution, recurring error signatures, historical trends, recent investigations).
  - **New Investigation**: Drag-and-drop `.log`/`.txt`/`.json` upload, raw log paste, built-in sample failure logs, and live streaming pipeline progress.
  - **Investigation History & Details**: Filterable table + dedicated diagnosis workspace with multi-failure switching, extracted error blocks, verbatim log evidence, ChromaDB similarity matches, and human approval/resolution controls.
  - **Failure Analytics**: Interactive Recharts breakdown by category, severity, platform, and daily trends.
  - **Knowledge Base**: Semantic search and incident curation backed by ChromaDB.
  - **Settings**: Runtime ChromaDB adapter configuration (HTTP server or Chroma Cloud) and backend service diagnostics.
- **Backend (`server.ts`, `server/`)**: Express + TypeScript server.
  - **`server/services/logParser.ts`**: Deterministic parser supporting GitHub Actions, Jenkins, GitLab CI, and structured JSON payloads. Strips ANSI codes, filters out non-fatal warnings, extracts timestamps/stages/jobs/file references, and isolates multi-failure blocks.
  - **`server/services/geminiService.ts`**: Server-side `@google/genai` integration using `gemini-4-hydrogen` (structured JSON schema classification and recommendation synthesis) and `gemini-embedding-2` (semantic vector generation).
  - **`server/services/chromaService.ts`**: Real `chromadb` SDK adapter supporting `ChromaClient` (HTTP) and `CloudClient` (Chroma Cloud). Reports missing or unreachable configuration honestly without fabricating vector results.
  - **`server/db/sqlite.ts`**: `better-sqlite3` persistence for investigations, isolated failures, historical matches, human approval decisions, and ChromaDB settings.

## Environment Setup

Copy `.env.example` to `.env` (or configure secrets in AI Studio):

- `GEMINI_API_KEY`: Required server-side Google Gemini API key.
- `CHROMA_MODE`: Optional (`http` or `cloud`). Can also be configured in **Settings**.
- `CHROMA_URL`: ChromaDB HTTP endpoint (e.g. `http://localhost:8000`).
- `CHROMA_API_KEY`, `CHROMA_TENANT`, `CHROMA_DATABASE`: Chroma Cloud credentials when `CHROMA_MODE=cloud`.
- `CHROMA_COLLECTION`: Collection name (defaults to `pipelinemedic_failures`).
- `SQLITE_DB_PATH`: Path to SQLite database file (defaults to `./data/pipelinemedic.db`).

## Running Locally

```bash
npm install
npm run dev
```

Build and run production server:

```bash
npm run build
npm start
```
