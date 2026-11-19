import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import type { ApprovalStatus, ChromaConfig } from './src/types/investigation.ts';
import { SAMPLE_LOGS } from './server/data/sampleLogs.ts';
import {
  deleteInvestigation,
  getAnalyticsSummary,
  getDb,
  getInvestigationById,
  getStoredChromaConfig,
  listInvestigations,
  resetStoredChromaConfig,
  saveStoredChromaConfig,
  updateInvestigationDecision,
} from './server/db/sqlite.ts';
import {
  indexVerifiedResolutionInChroma,
  listKnowledgeBaseEntries,
  maskChromaConfig,
  semanticSearchKnowledgeBase,
  testChromaConnection,
} from './server/services/chromaService.ts';
import type { ChromaFilterOptions } from './server/services/chromaService.ts';
import { GeminiUpstreamError } from './server/services/geminiService.ts';
import { runInvestigationPipeline } from './server/services/investigator.ts';
import { validateLogPayload } from './server/services/validation.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  // Initialize SQLite schema on startup
  getDb();

  const app = express();
  app.use(express.json({ limit: '12mb' }));

  // Health & diagnostics
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'PipelineMedic',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  // Sample CI/CD failure logs for quick testing
  app.get('/api/samples', (_req, res) => {
    res.json({ samples: SAMPLE_LOGS });
  });

  // Executive dashboard & failure analytics
  app.get('/api/analytics', (_req, res) => {
    try {
      const summary = getAnalyticsSummary();
      res.json(summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load analytics';
      res.status(500).json({ error: message });
    }
  });

  // List investigations with optional filters
  app.get('/api/investigations', (req, res) => {
    try {
      const investigations = listInvestigations({
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        platform: typeof req.query.platform === 'string' ? req.query.platform : undefined,
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
        approval: typeof req.query.approval === 'string' ? req.query.approval : undefined,
      });
      res.json({ investigations });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to list investigations';
      res.status(500).json({ error: message });
    }
  });

  // Single investigation detail
  app.get('/api/investigations/:id', (req, res) => {
    try {
      const investigation = getInvestigationById(req.params.id);
      if (!investigation) {
        res.status(404).json({ error: 'Investigation not found.' });
        return;
      }
      res.json({ investigation });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch investigation';
      res.status(500).json({ error: message });
    }
  });

  // Delete investigation
  app.delete('/api/investigations/:id', (req, res) => {
    try {
      const deleted = deleteInvestigation(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Investigation not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete investigation';
      res.status(500).json({ error: message });
    }
  });

  // Standard JSON analysis endpoint
  app.post('/api/investigations/analyze', async (req, res) => {
    try {
      const { filename, sourceType, platformOverride, rawLog } = req.body as {
        filename?: string;
        sourceType?: 'upload' | 'paste' | 'sample';
        platformOverride?: string;
        rawLog?: string;
      };

      const validationError = validateLogPayload(filename, rawLog);
      if (validationError) {
        res.status(400).json({ error: validationError });
        return;
      }

      const investigation = await runInvestigationPipeline({
        filename: (filename || 'pasted-pipeline.log').trim(),
        sourceType: sourceType || 'paste',
        platformOverride,
        rawLog: rawLog as string,
      });

      res.status(201).json({ investigation });
    } catch (err) {
      if (err instanceof GeminiUpstreamError) {
        if (err.retryAfterSeconds) {
          res.setHeader('Retry-After', String(err.retryAfterSeconds));
        }
        res.status(err.statusCode).json({
          error: err.message,
          retryAfterSeconds: err.retryAfterSeconds,
          quotaExhausted: err.isQuotaExhausted,
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Investigation failed';
      const status = /\(429\)|rate or quota limit|quota exhausted/i.test(message)
        ? 429
        : /\(503\)|high demand/i.test(message)
          ? 503
          : 500;
      res.status(status).json({ error: message });
    }
  });

  // Streaming NDJSON investigation endpoint for real-time step progress
  app.post('/api/investigations/analyze-stream', async (req, res) => {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeEvent = (payload: unknown) => {
      res.write(`${JSON.stringify(payload)}\n`);
    };

    try {
      const { filename, sourceType, platformOverride, rawLog } = req.body as {
        filename?: string;
        sourceType?: 'upload' | 'paste' | 'sample';
        platformOverride?: string;
        rawLog?: string;
      };

      const validationError = validateLogPayload(filename, rawLog);
      if (validationError) {
        writeEvent({
          stage: 'error',
          progress: 0,
          message: 'Validation error',
          error: validationError,
        });
        res.end();
        return;
      }

      await runInvestigationPipeline({
        filename: (filename || 'pasted-pipeline.log').trim(),
        sourceType: sourceType || 'paste',
        platformOverride,
        rawLog: rawLog as string,
        onProgress: (event) => {
          writeEvent(event);
        },
      });

      res.end();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Investigation failed';
      writeEvent({
        stage: 'error',
        progress: 0,
        message: 'Investigation aborted',
        error: message,
      });
      res.end();
    }
  });

  // Human approval & resolution decision endpoint
  app.patch('/api/investigations/:id/decision', async (req, res) => {
    try {
      const { approvalStatus, humanNotes, failureResolutions } = req.body as {
        approvalStatus?: ApprovalStatus;
        humanNotes?: string | null;
        failureResolutions?: Record<string, string>;
      };

      const validStatuses: ApprovalStatus[] = ['pending', 'approved', 'rejected', 'resolved'];
      if (!approvalStatus || !validStatuses.includes(approvalStatus)) {
        res.status(400).json({ error: 'Invalid approvalStatus.' });
        return;
      }

      const updated = updateInvestigationDecision({
        id: req.params.id,
        approvalStatus,
        humanNotes: humanNotes ?? null,
        failureResolutions,
      });

      if (!updated) {
        res.status(404).json({ error: 'Investigation not found.' });
        return;
      }

      // Promote verified human resolution into the dedicated verified resolutions collection
      const chromaSyncResults: string[] = [];
      if (failureResolutions && (approvalStatus === 'resolved' || approvalStatus === 'approved')) {
        const failureMap = new Map(updated.failures.map((f) => [f.id, f]));
        for (const [failureId, resolution] of Object.entries(failureResolutions)) {
          if (resolution && resolution.trim()) {
            const matchedFailure = failureMap.get(failureId);
            const syncRes = await indexVerifiedResolutionInChroma({
              id: failureId,
              failedStage: matchedFailure?.failedStage,
              failureTitle: matchedFailure?.failureTitle || 'Resolved CI/CD Failure',
              failureCategory: matchedFailure?.failureCategory || 'CONFIGURATION',
              errorSignature: matchedFailure?.errorSignature || failureId,
              errorMessage: matchedFailure?.errorMessage,
              rootCause: matchedFailure?.rootCause || 'Engineer-verified incident resolution.',
              resolution: resolution.trim(),
              platform: updated.platform,
              severity: matchedFailure?.severity || 'MEDIUM',
              approvalStatus,
            });
            chromaSyncResults.push(syncRes.message);
          }
        }
      }

      res.json({
        investigation: updated,
        chromaSyncMessage: chromaSyncResults[0] ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update decision';
      res.status(500).json({ error: message });
    }
  });

  // Knowledge Base (ChromaDB Vector Memory)
  app.get('/api/knowledge', async (req, res) => {
    try {
      const rawScope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
      const scope: ChromaFilterOptions['scope'] =
        rawScope === 'verified_resolutions' || rawScope === 'prior_incidents'
          ? rawScope
          : 'all';
      const filters: ChromaFilterOptions = {
        scope,
        failureCategory:
          typeof req.query.category === 'string'
            ? req.query.category
            : typeof req.query.failureCategory === 'string'
              ? req.query.failureCategory
              : undefined,
        platform: typeof req.query.platform === 'string' ? req.query.platform : undefined,
      };
      const data = await listKnowledgeBaseEntries(60, filters);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to query ChromaDB knowledge base';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/knowledge/search', async (req, res) => {
    try {
      const { query, limit, scope, failureCategory, platform } = req.body as {
        query?: string;
        limit?: number;
        scope?: ChromaFilterOptions['scope'];
        failureCategory?: string;
        platform?: string;
      };
      const validScope: ChromaFilterOptions['scope'] =
        scope === 'verified_resolutions' || scope === 'prior_incidents' ? scope : 'all';
      const filters: ChromaFilterOptions = {
        scope: validScope,
        failureCategory,
        platform,
      };
      if (!query || !query.trim()) {
        const data = await listKnowledgeBaseEntries(limit ?? 60, filters);
        res.json(data);
        return;
      }
      const data = await semanticSearchKnowledgeBase(query.trim(), limit ?? 10, filters);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Semantic search failed';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/knowledge/entries', async (req, res) => {
    try {
      const {
        failureTitle,
        failureCategory,
        errorSignature,
        rootCause,
        resolution,
        platform,
        severity,
      } = req.body as {
        failureTitle?: string;
        failureCategory?: string;
        errorSignature?: string;
        rootCause?: string;
        resolution?: string;
        platform?: string;
        severity?: string;
      };

      if (!failureTitle?.trim() || !rootCause?.trim() || !resolution?.trim()) {
        res.status(400).json({
          error: 'failureTitle, rootCause, and resolution are required.',
        });
        return;
      }

      const id = `kb_${crypto.randomUUID().slice(0, 12)}`;
      const searchableDocument = [
        `Title: ${failureTitle.trim()}`,
        `Category: ${failureCategory || 'CONFIGURATION'}`,
        `Platform: ${platform || 'unknown'}`,
        `Error Signature: ${errorSignature || failureTitle.trim()}`,
        `Root Cause: ${rootCause.trim()}`,
        `Verified Resolution: ${resolution.trim()}`,
      ].join('\n');

      const result = await indexVerifiedResolutionInChroma({
        id,
        failureTitle: failureTitle.trim(),
        failureCategory: failureCategory || 'CONFIGURATION',
        errorSignature: (errorSignature || failureTitle).trim(),
        rootCause: rootCause.trim(),
        resolution: resolution.trim(),
        platform: platform || 'unknown',
        severity: severity || 'MEDIUM',
        approvalStatus: 'resolved',
        searchableDocument,
      });

      if (!result.indexed) {
        res.status(503).json({ error: result.message });
        return;
      }

      res.status(201).json({ id: result.documentId ?? id, message: result.message });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to store knowledge entry';
      res.status(500).json({ error: message });
    }
  });

  // Settings: ChromaDB & runtime diagnostics (no Gemini API key fields)
  app.get('/api/settings/chroma', async (_req, res) => {
    try {
      const rawCfg = getStoredChromaConfig();
      const status = await testChromaConnection(rawCfg);
      res.json({
        config: maskChromaConfig(rawCfg),
        status,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load ChromaDB settings';
      res.status(500).json({ error: message });
    }
  });

  app.put('/api/settings/chroma', async (req, res) => {
    try {
      const body = req.body as Partial<ChromaConfig>;
      const saved = saveStoredChromaConfig(body);
      const status = await testChromaConnection(saved);
      res.json({
        config: maskChromaConfig(saved),
        status,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save ChromaDB settings';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/settings/chroma/test', async (req, res) => {
    try {
      const body = req.body as Partial<ChromaConfig>;
      const stored = getStoredChromaConfig();
      const candidate: ChromaConfig = {
        mode: body.mode ?? stored.mode,
        chromaUrl: body.chromaUrl !== undefined ? body.chromaUrl.trim() : stored.chromaUrl,
        apiKey:
          body.apiKey !== undefined && body.apiKey.trim() !== ''
            ? body.apiKey.trim()
            : stored.apiKey,
        tenant: body.tenant !== undefined ? body.tenant.trim() : stored.tenant,
        database: body.database !== undefined ? body.database.trim() : stored.database,
        collectionName:
          body.collectionName !== undefined && body.collectionName.trim() !== ''
            ? body.collectionName.trim()
            : stored.collectionName || 'pipelinemedic',
      };
      const status = await testChromaConnection(candidate);
      res.json({ status });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Connection test failed';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/settings/chroma/reset', async (_req, res) => {
    try {
      const envCfg = resetStoredChromaConfig();
      const status = await testChromaConnection(envCfg);
      res.json({
        config: maskChromaConfig(envCfg),
        status,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to reset ChromaDB configuration';
      res.status(500).json({ error: message });
    }
  });

  // Frontend serving: Vite dev middleware in dev, dist/ static files in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PipelineMedic server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PipelineMedic server:', err);
  process.exit(1);
});
