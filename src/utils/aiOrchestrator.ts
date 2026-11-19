import type {
  AiStrategy,
  ClassifiedCommit,
  ExtractionSettings,
  HeuristicResult,
  LlmVerdict,
  LogLevel,
  RawCommit,
} from '../types/git';
import {
  classifyHeuristic,
  compileRegexSafe,
  DEFAULT_FAIL_PATTERN,
  DEFAULT_OK_PATTERN,
  detectRevertedShas,
  reconcileDualVerdicts,
} from './classifier';
import { computeAiBatchCooldownMs, fetchWithTimeout, sleepWithAbort } from './rateLimiter';
import { formatDurationMs } from './formatter';

const LLM_BATCH_TIMEOUT_MS = 60_000;

interface ClassifyCommitInput {
  sha: string;
  repo: string;
  message: string;
  ciState?: string;
  authorName: string;
}

export async function testGeminiConnection(useGeminiBackup = true): Promise<{
  model: string;
  status: string;
  usedBackup: boolean;
  primaryError?: string;
}> {
  const res = await fetchWithTimeout('/api/gemini/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ useGeminiBackup }),
  }, 30_000);
  const data = (await res.json()) as {
    ok?: boolean;
    model?: string;
    status?: string;
    usedBackup?: boolean;
    primaryError?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Gemini test failed (HTTP ${res.status})`);
  }
  return {
    model: data.model || 'gemini-4-carbon',
    status: data.status || 'Connected',
    usedBackup: Boolean(data.usedBackup),
    primaryError: data.primaryError,
  };
}

export async function testNvidiaConnection(params: {
  nvKey: string;
  nvModel: string;
  nvEndpoint: string;
}): Promise<{ model: string; status: string }> {
  const res = await fetchWithTimeout('/api/nvidia/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  }, 30_000);
  const data = (await res.json()) as { ok?: boolean; model?: string; status?: string; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `NVIDIA NIM test failed (HTTP ${res.status})`);
  }
  return { model: data.model || params.nvModel, status: data.status || 'Connected' };
}

async function callGeminiBatch(
  commits: ClassifyCommitInput[],
  role: 'primary' | 'specialist_success' | 'tie_breaker',
  useGeminiBackup: boolean,
  context?: Record<string, { gemini?: LlmVerdict; nvidia?: LlmVerdict }>,
  signal?: AbortSignal
): Promise<{
  verdicts: LlmVerdict[];
  modelUsed: string;
  usedBackup: boolean;
  primaryError?: string;
}> {
  const res = await fetchWithTimeout('/api/gemini/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ commits, role, context, useGeminiBackup }),
  }, LLM_BATCH_TIMEOUT_MS);
  const data = (await res.json()) as {
    verdicts?: LlmVerdict[];
    modelUsed?: string;
    usedBackup?: boolean;
    primaryError?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Gemini classify failed (HTTP ${res.status})`);
  }
  return {
    verdicts: data.verdicts ?? [],
    modelUsed: data.modelUsed || 'gemini-4-carbon',
    usedBackup: Boolean(data.usedBackup),
    primaryError: data.primaryError,
  };
}

async function callNvidiaBatch(
  commits: ClassifyCommitInput[],
  role: 'primary' | 'specialist_risk',
  settings: { nvKey: string; nvModel: string; nvEndpoint: string },
  signal?: AbortSignal
): Promise<LlmVerdict[]> {
  const res = await fetchWithTimeout('/api/nvidia/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ commits, role, ...settings }),
  }, LLM_BATCH_TIMEOUT_MS);
  const data = (await res.json()) as { verdicts?: LlmVerdict[]; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `NVIDIA classify failed (HTTP ${res.status})`);
  }
  return data.verdicts ?? [];
}

export function isTerminalAiQuotaOrOfflineError(message: string): boolean {
  return /429|RESOURCE_EXHAUSTED|quota|limit:\s*0|billing|not configured|missing|rejected|401|402|403|404|Failed to fetch|NetworkError|ECONNREFUSED|ENOTFOUND|offline|timed out/i.test(
    message
  );
}

export function shouldUseModels(settings: ExtractionSettings): {
  runGemini: boolean;
  runNvidia: boolean;
  strategy: AiStrategy;
} {
  const strategy = settings.aiStrategy;
  const runGemini =
    settings.useGemini && strategy !== 'nvidia_only';
  const runNvidia =
    settings.useLlm && strategy !== 'gemini_only';
  return { runGemini, runNvidia, strategy };
}

export async function classifyAndOrchestrate(
  rawCommits: RawCommit[],
  settings: ExtractionSettings,
  onLog: (msg: string, level?: LogLevel) => void,
  signal?: AbortSignal,
  onStage?: (label: string, detail?: string, resetItemTimer?: boolean) => void
): Promise<ClassifiedCommit[]> {
  const revertedShas = detectRevertedShas(rawCommits);
  const failCompiled = compileRegexSafe(settings.failRx, DEFAULT_FAIL_PATTERN);
  if (failCompiled.error) {
    onLog(`Invalid failure regex (${failCompiled.error}); using default pattern.`, 'warn');
  }
  const okCompiled = compileRegexSafe(settings.okRx, DEFAULT_OK_PATTERN);
  if (okCompiled.error) {
    onLog(`Invalid success regex (${okCompiled.error}); using default pattern.`, 'warn');
  }

  onStage?.('Heuristic analysis', `Evaluating ${rawCommits.length} commits`, true);

  const heuristics = new Map<string, HeuristicResult>();
  const ambiguousQueue: RawCommit[] = [];

  for (const commit of rawCommits) {
    const h = classifyHeuristic(commit, {
      revertedShas,
      failRx: failCompiled.regex,
      okRx: okCompiled.regex,
    });
    heuristics.set(commit.sha, h);
    if (h.needsAi) {
      ambiguousQueue.push(commit);
    }
  }

  onLog(
    `Heuristic pass complete: ${rawCommits.length - ambiguousQueue.length} high-confidence, ${ambiguousQueue.length} ambiguous queued for AI.`,
    'info'
  );

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const { runGemini: cfgGemini, runNvidia: cfgNvidia, strategy } = shouldUseModels(settings);
  let geminiTripped = !cfgGemini || isOffline;
  let nvidiaTripped = !cfgNvidia || isOffline;

  if (isOffline && (cfgGemini || cfgNvidia) && ambiguousQueue.length > 0) {
    onLog(
      'Offline mode detected — skipping cloud LLM requests and completing classification locally via deterministic heuristics.',
      'warn'
    );
  }

  const eligible = ambiguousQueue.filter((c) => settings.nvPrivate || !c.isPrivate);

  if (!settings.nvPrivate && ambiguousQueue.some((c) => c.isPrivate)) {
    onLog('Skipping private repository commits in AI review ("Send private repo msgs" is off).', 'info');
  }

  const geminiMap = new Map<string, LlmVerdict>();
  const nvidiaMap = new Map<string, LlmVerdict>();
  const tieBreakerMap = new Map<string, LlmVerdict>();
  let loggedBackupNotice = false;
  let geminiFailures = 0;
  let nvidiaFailures = 0;

  if (eligible.length > 0 && (!geminiTripped || !nvidiaTripped)) {
    const batchSize = 15;
    const totalBatches = Math.ceil(eligible.length / batchSize);
    for (let i = 0; i < eligible.length; i += batchSize) {
      if (signal?.aborted) throw new Error('Operation cancelled.');
      if (geminiTripped && nvidiaTripped) {
        const remaining = eligible.length - i;
        onLog(
          `All enabled LLMs reached quota/offline limits — classifying remaining ${remaining} commit(s) locally with zero interruption.`,
          'warn'
        );
        break;
      }

      const batchNum = Math.floor(i / batchSize) + 1;
      const slice = eligible.slice(i, i + batchSize);
      const batchStartedAt = Date.now();
      onStage?.(
        `AI batch ${batchNum} / ${totalBatches}`,
        `Classifying ${slice.length} ambiguous commits`,
        true
      );
      const payload: ClassifyCommitInput[] = slice.map((c) => ({
        sha: c.sha,
        repo: c.repo,
        message: c.message.slice(0, 600),
        ciState: c.ciState,
        authorName: c.authorName,
      }));

      const tasks: Promise<void>[] = [];

      if (!geminiTripped) {
        const gemRole = strategy === 'specialist' ? 'specialist_success' : 'primary';
        tasks.push(
          callGeminiBatch(payload, gemRole, settings.useGeminiBackup, undefined, signal)
            .then(({ verdicts, modelUsed, usedBackup, primaryError }) => {
              geminiFailures = 0;
              if (usedBackup && !loggedBackupNotice) {
                loggedBackupNotice = true;
                onLog(
                  `Primary gemini-4-carbon unavailable (${primaryError || 'fallback triggered'}); switched to ${modelUsed} backup.`,
                  'warn'
                );
              }
              for (const v of verdicts) geminiMap.set(v.sha, v);
              const label = usedBackup
                ? `Gemini Lite backup (${modelUsed})`
                : 'Gemini 4 Carbon (High Thinking)';
              onLog(
                `${label} reviewed ${verdicts.length} commits (batch ${batchNum}/${totalBatches} in ${formatDurationMs(Date.now() - batchStartedAt)}).`,
                'success'
              );
            })
            .catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (signal?.aborted || msg === 'Operation cancelled.') throw err;
              geminiFailures += 1;
              if (isTerminalAiQuotaOrOfflineError(msg) || geminiFailures >= 2) {
                geminiTripped = true;
                onLog(
                  `Gemini limit/offline reached (${msg}) — bypassing Gemini for remaining batches so processing continues locally.`,
                  'warn'
                );
              } else {
                onLog(`Gemini review error: ${msg}`, 'error');
              }
            })
        );
      }

      if (!nvidiaTripped) {
        const nvRole = strategy === 'specialist' ? 'specialist_risk' : 'primary';
        tasks.push(
          callNvidiaBatch(
            payload,
            nvRole,
            {
              nvKey: settings.nvKey,
              nvModel: settings.nvModel,
              nvEndpoint: settings.nvEndpoint,
            },
            signal
          )
            .then((verdicts) => {
              nvidiaFailures = 0;
              for (const v of verdicts) nvidiaMap.set(v.sha, v);
              onLog(
                `NVIDIA NIM (${settings.nvModel}) reviewed ${verdicts.length} commits (batch ${batchNum}/${totalBatches} in ${formatDurationMs(Date.now() - batchStartedAt)}).`,
                'success'
              );
            })
            .catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (signal?.aborted || msg === 'Operation cancelled.') throw err;
              nvidiaFailures += 1;
              if (isTerminalAiQuotaOrOfflineError(msg) || nvidiaFailures >= 2) {
                nvidiaTripped = true;
                onLog(
                  `NVIDIA NIM limit/offline reached (${msg}) — bypassing NVIDIA for remaining batches.`,
                  'warn'
                );
              } else {
                onLog(`NVIDIA NIM review error: ${msg}`, 'error');
              }
            })
        );
      }

      await Promise.all(tasks);

      if (geminiTripped && nvidiaTripped) {
        const remaining = eligible.length - (i + batchSize);
        if (remaining > 0) {
          onLog(
            `LLM limit/offline circuit breaker active — finishing ${remaining} remaining ambiguous commit(s) locally without LLMs.`,
            'warn'
          );
        }
        break;
      }

      if (i + batchSize < eligible.length) {
        const cooldownMs = computeAiBatchCooldownMs(0);
        onStage?.(
          'AI rate-limit cooldown',
          `Waiting ${(cooldownMs / 1000).toFixed(1)}s before batch ${batchNum + 1}`,
          true
        );
        onLog(`Cooling down ${(cooldownMs / 1000).toFixed(1)}s between AI batches to respect API rate limits...`, 'info');
        await sleepWithAbort(cooldownMs, signal);
      }
    }

    // Check for Consensus disagreements requiring a Gemini tie-breaker
    if (strategy === 'consensus' && !geminiTripped && cfgNvidia) {
      const disagreements: RawCommit[] = [];
      const disagreementCtx: Record<string, { gemini?: LlmVerdict; nvidia?: LlmVerdict }> = {};

      for (const c of eligible) {
        const g = geminiMap.get(c.sha);
        const n = nvidiaMap.get(c.sha);
        if (g && n && g.classification !== n.classification) {
          disagreements.push(c);
          disagreementCtx[c.sha] = { gemini: g, nvidia: n };
        }
      }

      if (disagreements.length > 0) {
        onStage?.(
          'AI tie-breaker escalation',
          `Resolving ${disagreements.length} split verdicts`,
          true
        );
        await sleepWithAbort(1500, signal);
        onLog(
          `Escalating ${disagreements.length} split verdicts to Gemini tie-breaker...`,
          'warn'
        );
        try {
          const tieStartedAt = Date.now();
          const tiePayload = disagreements.map((c) => ({
            sha: c.sha,
            repo: c.repo,
            message: c.message.slice(0, 600),
            ciState: c.ciState,
            authorName: c.authorName,
          }));
          const { verdicts: resolved, modelUsed, usedBackup } = await callGeminiBatch(
            tiePayload,
            'tie_breaker',
            settings.useGeminiBackup,
            disagreementCtx,
            signal
          );
          for (const v of resolved) tieBreakerMap.set(v.sha, v);
          onLog(
            `Tie-breaker resolved ${resolved.length} disputed commits via ${modelUsed}${usedBackup ? ' (backup)' : ''} in ${formatDurationMs(Date.now() - tieStartedAt)}.`,
            'success'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          onLog(`Tie-breaker skipped (${msg}); keeping primary verdict.`, 'warn');
        }
      }
    }
  }

  return rawCommits.map((commit) => {
    const h = heuristics.get(commit.sha)!;
    const { classified } = reconcileDualVerdicts(
      commit,
      h,
      geminiMap.get(commit.sha),
      nvidiaMap.get(commit.sha),
      strategy,
      tieBreakerMap.get(commit.sha)
    );
    return classified;
  });
}
