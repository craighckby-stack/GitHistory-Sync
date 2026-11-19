import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const GEMINI_PRIMARY_MODEL = 'gemini-4-carbon';
const GEMINI_BACKUP_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';

interface CommitPayload {
  sha: string;
  repo: string;
  message: string;
  ciState?: string;
  authorName: string;
}

interface VerdictItem {
  sha: string;
  classification: 'successful' | 'failed';
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  footprint: string;
  model: string;
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Open Settings > Secrets to set your Gemini API key.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isGeminiKeyOrAuthError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  if (/GEMINI_API_KEY is not configured/i.test(raw)) return true;
  return /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(raw) && /key/i.test(raw);
}

function formatGeminiError(err: unknown, modelName = GEMINI_PRIMARY_MODEL): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (/GEMINI_API_KEY is not configured/i.test(raw)) {
    return { status: 403, message: raw };
  }
  if (/403|PERMISSION_DENIED|API_KEY_INVALID|400/i.test(raw) && /key/i.test(raw)) {
    return {
      status: 403,
      message:
        'Gemini API key was rejected or missing. Please verify your key in Settings > Secrets.',
    };
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      status: 429,
      message:
        `Gemini quota exceeded for ${modelName}. Select a billing-enabled API key in Settings > Secrets to raise quota.`,
    };
  }
  if (/404|NOT_FOUND/i.test(raw)) {
    return {
      status: 404,
      message: `Model ${modelName} returned NOT_FOUND: ${raw}`,
    };
  }
  return { status: 500, message: raw };
}

async function withRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt <= retries) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isHardBillingZero = /limit:\s*0|billing/i.test(msg);
      const retryable = !isHardBillingZero && /429|500|502|503|504|temporarily/i.test(msg);
      if (!retryable || attempt === retries) break;
      const cooldownMs = Math.min(15000, 1500 * Math.pow(2, attempt));
      await new Promise((resolve) => setTimeout(resolve, cooldownMs));
    }
    attempt += 1;
  }
  throw lastError;
}

const VERDICT_ARRAY_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      sha: {
        type: Type.STRING,
        description: 'The exact commit SHA from the input.',
      },
      classification: {
        type: Type.STRING,
        description: 'Either "successful" or "failed".',
      },
      confidence: {
        type: Type.STRING,
        description: 'Either "high", "medium", or "low".',
      },
      footprint: {
        type: Type.STRING,
        description: 'Short 1-3 word change footprint tag (e.g. "feat (sync)", "bugfix", "refactor").',
      },
      reason: {
        type: Type.STRING,
        description: 'Concise 1-sentence justification referencing the commit signal.',
      },
    },
    required: ['sha', 'classification', 'confidence', 'footprint', 'reason'],
  },
};

function sanitizeVerdicts(items: unknown, modelName: string): VerdictItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((item) => {
      const clsRaw = String(item.classification || '').toLowerCase();
      const confRaw = String(item.confidence || '').toLowerCase();
      const classification: 'successful' | 'failed' =
        clsRaw === 'failed' ? 'failed' : 'successful';
      const confidence: 'high' | 'medium' | 'low' =
        confRaw === 'high' || confRaw === 'medium' || confRaw === 'low' ? confRaw : 'medium';
      return {
        sha: String(item.sha || ''),
        classification,
        confidence,
        footprint: String(item.footprint || 'chore').slice(0, 48),
        reason: String(item.reason || 'Classified by model review.').slice(0, 280),
        model: modelName,
      };
    })
    .filter((v) => Boolean(v.sha));
}

function buildSystemInstruction(role: string): string {
  if (role === 'tie_breaker') {
    return (
      'You are the senior engineering tie-breaker auditing disputed git commits where two models disagreed. ' +
      'Weigh regression risk, broken/unfinished WIP indicators, revert hints, and concrete completion evidence. ' +
      'Classify each commit strictly as "successful" or "failed" with clear 1-sentence reasoning.'
    );
  }
  if (role === 'specialist_success') {
    return (
      'You are a release engineer evaluating commit messages for shipped feature completeness, verified fixes, and healthy engineering progress. ' +
      'Classify each commit as "successful" or "failed", assign confidence ("high", "medium", "low"), and extract a concise footprint label.'
    );
  }
  if (role === 'specialist_risk') {
    return (
      'You are a reliability auditor inspecting commit messages for regression risk, incomplete WIP hacks, broken builds, or instability. ' +
      'Return a JSON object {"verdicts":[...]} where each item has sha, classification ("successful"|"failed"), confidence ("high"|"medium"|"low"), footprint, and reason.'
    );
  }
  return (
    'You are an automated git commit history classifier. Determine whether each commit represents a healthy/successful change ("successful") ' +
    'or a broken/reverted/WIP/failing change ("failed"). Return concise reasons and short engineering footprint labels.'
  );
}

function resolveNvidiaTargetUrl(endpoint: string | undefined): string {
  const trimmed = (endpoint || '').trim();
  if (!trimmed || trimmed.startsWith('/api/')) {
    return DEFAULT_NVIDIA_URL;
  }
  // If the client kept the legacy localhost:8787 default without running an external relay, route to NVIDIA NIM upstream
  if (/^https?:\/\/(127\.0\.0\.1|localhost):8787/i.test(trimmed)) {
    return DEFAULT_NVIDIA_URL;
  }
  return trimmed;
}

function extractJsonArray(rawText: string): unknown[] {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as unknown;
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object' && 'verdicts' in parsed) {
    const v = (parsed as { verdicts?: unknown }).verdicts;
    if (Array.isArray(v)) return v;
  }
  return [];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiModel: GEMINI_PRIMARY_MODEL,
      geminiBackupModel: GEMINI_BACKUP_MODEL,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      nvidiaConfigured: Boolean(process.env.NVIDIA_API_KEY),
    });
  });

  const buildGeminiTestConfig = (model: string) => ({
    systemInstruction: 'Confirm API readiness concisely in JSON.',
    ...(model === GEMINI_PRIMARY_MODEL
      ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } }
      : {}),
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        status: { type: Type.STRING },
      },
      required: ['status'],
    },
  });

  app.post('/api/gemini/test', async (req: Request, res: Response) => {
    const { useGeminiBackup = true } = (req.body || {}) as { useGeminiBackup?: boolean };
    try {
      const ai = createGeminiClient();
      try {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model: GEMINI_PRIMARY_MODEL,
            contents: 'Respond with JSON confirming readiness to classify git commits.',
            config: buildGeminiTestConfig(GEMINI_PRIMARY_MODEL),
          })
        );
        const parsed = JSON.parse((response.text ?? '{"status":"Ready"}').trim()) as {
          status?: string;
        };
        res.json({
          ok: true,
          model: GEMINI_PRIMARY_MODEL,
          usedBackup: false,
          status: parsed.status || 'Connected (ThinkingLevel.HIGH)',
        });
        return;
      } catch (primaryErr) {
        if (!useGeminiBackup || isGeminiKeyOrAuthError(primaryErr)) {
          throw primaryErr;
        }
        const primaryFormatted = formatGeminiError(primaryErr, GEMINI_PRIMARY_MODEL);
        try {
          const backupResponse = await withRetry(() =>
            ai.models.generateContent({
              model: GEMINI_BACKUP_MODEL,
              contents: 'Respond with JSON confirming readiness to classify git commits.',
              config: buildGeminiTestConfig(GEMINI_BACKUP_MODEL),
            })
          );
          const parsed = JSON.parse((backupResponse.text ?? '{"status":"Ready"}').trim()) as {
            status?: string;
          };
          res.json({
            ok: true,
            model: GEMINI_BACKUP_MODEL,
            usedBackup: true,
            primaryModel: GEMINI_PRIMARY_MODEL,
            primaryError: primaryFormatted.message,
            status: parsed.status || `Connected backup (${GEMINI_BACKUP_MODEL})`,
          });
          return;
        } catch (backupErr) {
          const backupFormatted = formatGeminiError(backupErr, GEMINI_BACKUP_MODEL);
          res.status(backupFormatted.status).json({
            ok: false,
            error: `Primary (${GEMINI_PRIMARY_MODEL}) failed: ${primaryFormatted.message} | Backup (${GEMINI_BACKUP_MODEL}) failed: ${backupFormatted.message}`,
          });
          return;
        }
      }
    } catch (err) {
      const formatted = formatGeminiError(err, GEMINI_PRIMARY_MODEL);
      res.status(formatted.status).json({ ok: false, error: formatted.message });
    }
  });

  app.post('/api/gemini/classify', async (req: Request, res: Response) => {
    try {
      const {
        commits,
        role = 'primary',
        context,
        useGeminiBackup = true,
      } = req.body as {
        commits?: CommitPayload[];
        role?: string;
        context?: Record<string, unknown>;
        useGeminiBackup?: boolean;
      };
      if (!Array.isArray(commits) || commits.length === 0) {
        res.status(400).json({ error: 'Request must include a non-empty commits array.' });
        return;
      }

      const ai = createGeminiClient();
      const userPrompt = JSON.stringify(
        {
          role,
          commits,
          ...(context ? { previousVerdicts: context } : {}),
        },
        null,
        2
      );

      const invokeModel = async (model: string) => {
        const response = await withRetry(() =>
          ai.models.generateContent({
            model,
            contents: `Classify these git commits:\n${userPrompt}`,
            config: {
              systemInstruction: buildSystemInstruction(role),
              ...(model === GEMINI_PRIMARY_MODEL
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } }
                : {}),
              responseMimeType: 'application/json',
              responseSchema: VERDICT_ARRAY_SCHEMA,
            },
          })
        );
        const rawText = (response.text ?? '[]').trim();
        const parsed = JSON.parse(rawText) as unknown;
        return sanitizeVerdicts(parsed, model);
      };

      try {
        const verdicts = await invokeModel(GEMINI_PRIMARY_MODEL);
        res.json({
          verdicts,
          modelUsed: GEMINI_PRIMARY_MODEL,
          usedBackup: false,
        });
        return;
      } catch (primaryErr) {
        if (!useGeminiBackup || isGeminiKeyOrAuthError(primaryErr)) {
          throw primaryErr;
        }
        const primaryFormatted = formatGeminiError(primaryErr, GEMINI_PRIMARY_MODEL);
        try {
          const verdicts = await invokeModel(GEMINI_BACKUP_MODEL);
          res.json({
            verdicts,
            modelUsed: GEMINI_BACKUP_MODEL,
            usedBackup: true,
            primaryError: primaryFormatted.message,
          });
          return;
        } catch (backupErr) {
          const backupFormatted = formatGeminiError(backupErr, GEMINI_BACKUP_MODEL);
          res.status(backupFormatted.status).json({
            error: `Primary (${GEMINI_PRIMARY_MODEL}): ${primaryFormatted.message} | Backup (${GEMINI_BACKUP_MODEL}): ${backupFormatted.message}`,
          });
          return;
        }
      }
    } catch (err) {
      const formatted = formatGeminiError(err, GEMINI_PRIMARY_MODEL);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/nvidia/test', async (req: Request, res: Response) => {
    try {
      const { nvKey, nvModel, nvEndpoint } = req.body as {
        nvKey?: string;
        nvModel?: string;
        nvEndpoint?: string;
      };
      const token = (nvKey || process.env.NVIDIA_API_KEY || '').trim();
      if (!token) {
        res.status(400).json({
          ok: false,
          error: 'Enter an NVIDIA API key (nvapi-...) or configure NVIDIA_API_KEY on the server.',
        });
        return;
      }
      const model = (nvModel || 'nvidia/nemotron-3.5-bolt-e4b').trim();
      const targetUrl = resolveNvidiaTargetUrl(nvEndpoint);

      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'Reply with {"status":"ok"} in JSON.' },
            { role: 'user', content: 'ping' },
          ],
          temperature: 0.1,
          max_tokens: 64,
        }),
      });

      if (!upstream.ok) {
        const text = await upstream.text();
        res.status(upstream.status).json({
          ok: false,
          error: `NVIDIA NIM responded ${upstream.status}: ${text.slice(0, 220)}`,
        });
        return;
      }

      res.json({ ok: true, model, status: 'NVIDIA NIM relay reachable' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ ok: false, error: `NVIDIA proxy failed: ${msg}` });
    }
  });

  app.post('/api/nvidia/classify', async (req: Request, res: Response) => {
    try {
      const { commits, role = 'primary', nvKey, nvModel, nvEndpoint } = req.body as {
        commits?: CommitPayload[];
        role?: string;
        nvKey?: string;
        nvModel?: string;
        nvEndpoint?: string;
      };
      if (!Array.isArray(commits) || commits.length === 0) {
        res.status(400).json({ error: 'Request must include a non-empty commits array.' });
        return;
      }

      const token = (nvKey || process.env.NVIDIA_API_KEY || '').trim();
      if (!token) {
        res.status(400).json({
          error: 'NVIDIA API key is missing. Enter an nvapi- key or disable NVIDIA NIM.',
        });
        return;
      }

      const model = (nvModel || 'nvidia/nemotron-3.5-bolt-e4b').trim();
      const targetUrl = resolveNvidiaTargetUrl(nvEndpoint);

      const upstream = await withRetry(async () => {
        const r = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'system',
                content:
                  buildSystemInstruction(role) +
                  ' Return valid JSON matching {"verdicts":[{"sha":"...","classification":"successful|failed","confidence":"high|medium|low","footprint":"...","reason":"..."}]}.',
              },
              {
                role: 'user',
                content: JSON.stringify({ commits }),
              },
            ],
            temperature: 0.1,
          }),
        });
        if (!r.ok) {
          const errText = await r.text();
          throw new Error(`NVIDIA NIM returned ${r.status}: ${errText.slice(0, 240)}`);
        }
        return r;
      });

      const data = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? '[]';
      const parsed = extractJsonArray(content);
      const verdicts = sanitizeVerdicts(parsed, model);
      res.json({ verdicts });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `NVIDIA NIM classification error: ${msg}` });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GitHistory Sync server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
