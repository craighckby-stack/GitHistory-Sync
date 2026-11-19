import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CredentialsPanel } from './components/CredentialsPanel';
import { DestinationPanel } from './components/DestinationPanel';
import { ExtractionPanel } from './components/ExtractionPanel';
import { ToastStack } from './components/ToastStack';
import { TopBar } from './components/TopBar';
import { WorkspaceOutput } from './components/WorkspaceOutput';
import type {
  ActiveTaskTimer,
  ActivityEntry,
  ClassifiedCommit,
  DestinationSettings,
  ExtractionSettings,
  FetchStats,
  GitHubUser,
  LogBucket,
  LogLevel,
  RawCommit,
  SiphonedEngine,
  ToastItem,
} from './types/git';
import { classifyAndOrchestrate, testGeminiConnection, testNvidiaConnection } from './utils/aiOrchestrator';
import { DEFAULT_FAIL_PATTERN, DEFAULT_OK_PATTERN } from './utils/classifier';
import { DEMO_COMMITS, DEMO_ENGINES, DEMO_REPOS, DEMO_USER } from './utils/demoData';
import { formatDurationMs, formatSplitArchives } from './utils/formatter';
import {
  discoverRepositories,
  extractCommitsForRepo,
  lookupCommitCiState,
  pushSplitArchivesToGitHub,
  verifyGitHubToken,
} from './utils/githubClient';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './utils/offlineStore';
import { sleepWithAbort } from './utils/rateLimiter';
import { DEFAULT_BASE_PATH, deriveLogPaths, matchesRepoFilter, validateDestination } from './utils/sources';

const SETTINGS_STORAGE_KEY = 'githistory_sync_settings_v3';

const DEFAULT_EXTRACTION: ExtractionSettings = {
  authorFilter: '',
  sources: '',
  extAuthor: '',
  repoFilter: '',
  sinceDate: '',
  untilDate: '',
  branchScope: 'all',
  siphonEngines: true,
  includePrivate: true,
  includeForks: false,
  skipOwn: true,
  includeEmails: true,
  includeMine: true,
  ciLookup: false,
  failRx: DEFAULT_FAIL_PATTERN,
  okRx: DEFAULT_OK_PATTERN,
  aiStrategy: 'consensus',
  useGemini: true,
  useGeminiBackup: true,
  useLlm: false,
  nvKey: '',
  nvModel: 'nvidia/nemotron-3.5-bolt-e4b',
  nvEndpoint: '/api/nvidia/classify',
  nvPrivate: false,
};

const DEFAULT_DESTINATION: DestinationSettings = {
  targetRepo: 'craighckby-stack/V1',
  targetBranch: 'main',
  targetPath: DEFAULT_BASE_PATH,
  fileFormat: 'json',
  autoCreateRepo: true,
};

function nowStamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export default function App() {
  const [token, setToken] = useState('');
  const [verifiedToken, setVerifiedToken] = useState('');
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );

  const [extraction, setExtraction] = useState<ExtractionSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { extraction?: Partial<ExtractionSettings> };
        return { ...DEFAULT_EXTRACTION, ...(parsed.extraction || {}), nvKey: '' };
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_EXTRACTION;
  });

  const [destination, setDestination] = useState<DestinationSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { destination?: Partial<DestinationSettings> };
        return { ...DEFAULT_DESTINATION, ...(parsed.destination || {}) };
      }
    } catch {
      // ignore invalid storage
    }
    return DEFAULT_DESTINATION;
  });

  const [isFetching, setIsFetching] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [taskTimer, setTaskTimer] = useState<ActiveTaskTimer | null>(null);
  const [lastRunDurationMs, setLastRunDurationMs] = useState<number | null>(null);
  const [stats, setStats] = useState<FetchStats>({
    reposScanned: 0,
    reposTotal: 0,
    branchesScanned: 0,
    uniqueCommits: 0,
    enginesSiphoned: 0,
    combinedBytes: 0,
  });

  const [commits, setCommits] = useState<ClassifiedCommit[]>([]);
  const [engines, setEngines] = useState<SiphonedEngine[]>([]);
  const [activeBucket, setActiveBucket] = useState<LogBucket>('successful');
  const [logs, setLogs] = useState<ActivityEntry[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [isTestingGemini, setIsTestingGemini] = useState(false);
  const [isTestingNvidia, setIsTestingNvidia] = useState(false);
  const [geminiStatusText, setGeminiStatusText] = useState<string | null>(null);
  const [nvidiaStatusText, setNvidiaStatusText] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const { nvKey: _omit, ...safeExtraction } = extraction;
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ extraction: safeExtraction, destination })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [extraction, destination]);

  const addToast = useCallback((message: string, variant: ToastItem['variant'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const appendLog = useCallback((message: string, level: LogLevel = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setLogs((prev) => [...prev.slice(-399), { id, timestamp: nowStamp(), level, message }]);
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      appendLog('Network connection restored.', 'success');
    };
    const handleOffline = () => {
      setIsOffline(true);
      appendLog('Connection went offline — continuing with cached local archives & offline heuristics.', 'warn');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [appendLog]);

  const handleExtractionChange = useCallback(
    <K extends keyof ExtractionSettings>(key: K, value: ExtractionSettings[K]) => {
      setExtraction((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const handleDestinationChange = useCallback(
    <K extends keyof DestinationSettings>(key: K, value: DestinationSettings[K]) => {
      setDestination((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const handleTokenInputChange = useCallback(
    (val: string) => {
      setToken(val);
      if (verifiedToken && val.trim() !== verifiedToken) {
        setVerifiedToken('');
        setUser(null);
        setIsDemo(false);
      }
    },
    [verifiedToken]
  );

  const splitArchives = useMemo(
    () =>
      formatSplitArchives(
        commits,
        destination.fileFormat,
        { includeEmails: extraction.includeEmails },
        engines
      ),
    [commits, destination.fileFormat, extraction.includeEmails, engines]
  );

  const filenames = useMemo(
    () => deriveLogPaths(destination.targetPath, destination.fileFormat),
    [destination.targetPath, destination.fileFormat]
  );

  useEffect(() => {
    setStats((prev) => ({
      ...prev,
      uniqueCommits: commits.length,
      enginesSiphoned: engines.length,
      combinedBytes: commits.length > 0 || engines.length > 0 ? splitArchives.combinedBytes : 0,
    }));
  }, [commits.length, engines.length, splitArchives.combinedBytes]);

  const persistSnapshot = useCallback(
    async (
      nextStats: FetchStats,
      nextCommits: ClassifiedCommit[],
      nextEngines: SiphonedEngine[],
      nextLogs: ActivityEntry[]
    ) => {
      if (nextCommits.length === 0 && nextEngines.length === 0) return;
      await saveOfflineSnapshot({
        savedAt: new Date().toISOString(),
        stats: nextStats,
        commits: nextCommits,
        engines: nextEngines,
        logs: nextLogs.slice(-200),
      });
    },
    []
  );

  const handleLoadDemo = useCallback(async () => {
    if (isFetching) return;
    const demoStartedAt = Date.now();
    setIsDemo(true);
    setVerifiedToken('');
    setUser(DEMO_USER);
    setExtraction((prev) => ({
      ...prev,
      authorFilter: prev.authorFilter || DEMO_USER.login,
    }));
    setLogs([]);
    appendLog(
      `Loaded deterministic demo workspace (@craighckby-stack · 3 repos, 8 commits, ${DEMO_ENGINES.length} full unredacted engines).`,
      'info'
    );

    const heuristicOnlySettings: ExtractionSettings = {
      ...extraction,
      useGemini: false,
      useLlm: false,
    };
    const classified = await classifyAndOrchestrate(
      DEMO_COMMITS,
      heuristicOnlySettings,
      appendLog
    );

    const uniqueBranches = new Set<string>();
    for (const c of classified) {
      for (const b of c.branches) uniqueBranches.add(`${c.repo}:${b}`);
    }

    const demoStats: FetchStats = {
      reposScanned: DEMO_REPOS.length,
      reposTotal: DEMO_REPOS.length,
      branchesScanned: uniqueBranches.size,
      uniqueCommits: classified.length,
      enginesSiphoned: DEMO_ENGINES.length,
      combinedBytes: 0,
    };
    setCommits(classified);
    setEngines(DEMO_ENGINES);
    setStats(demoStats);
    setLastRunDurationMs(Date.now() - demoStartedAt);
    appendLog(
      'Demo archives & unredacted engines compiled. Switch to the Engines tab to inspect full source code.',
      'success'
    );
    addToast('Demo workspace loaded with commit logs and full unredacted engines.', 'success');
    void persistSnapshot(demoStats, classified, DEMO_ENGINES, []);
  }, [appendLog, addToast, extraction, isFetching, persistSnapshot]);

  const hasActiveDataRef = useRef(false);
  useEffect(() => {
    if (commits.length > 0 || engines.length > 0 || isFetching) {
      hasActiveDataRef.current = true;
    }
  }, [commits.length, engines.length, isFetching]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      void handleLoadDemo();
      return;
    }
    if (params.get('fresh') === '1') {
      return;
    }

    let cancelled = false;
    void loadOfflineSnapshot().then((snapshot) => {
      if (cancelled || !snapshot || hasActiveDataRef.current) return;
      setCommits(snapshot.commits);
      setEngines(snapshot.engines);
      setStats(snapshot.stats);
      setLogs([
        ...snapshot.logs,
        {
          id: `restore-${Date.now()}`,
          timestamp: nowStamp(),
          level: 'info',
          message: `Restored local offline cache (${snapshot.commits.length} commits, ${snapshot.engines.length} full engines from ${snapshot.savedAt.slice(0, 19).replace('T', ' ')}).`,
        },
      ]);
    });

    return () => {
      cancelled = true;
    };
    // Run once on mount to handle autostart or restore previous offline snapshot
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleVerifyToken = async () => {
    if (isOffline) {
      addToast('Cannot verify token while offline.', 'warning');
      return;
    }
    const trimmed = token.trim();
    if (!trimmed) {
      setVerifiedToken('');
      setUser(null);
      setIsDemo(false);
      addToast('Enter a GitHub personal access token.', 'warning');
      return;
    }

    setIsVerifying(true);
    appendLog('Authenticating with GitHub REST API...', 'info');
    try {
      const { user: ghUser, scopes } = await verifyGitHubToken(trimmed);
      setVerifiedToken(trimmed);
      setUser(ghUser);
      setIsDemo(false);
      if (!extraction.authorFilter) {
        handleExtractionChange('authorFilter', ghUser.login);
      }
      appendLog(`Authenticated as @${ghUser.login} (${ghUser.name || 'no display name'}).`, 'success');
      if (scopes !== null && !scopes.includes('repo') && !scopes.includes('public_repo')) {
        appendLog(
          `Token scopes: [${scopes || 'none'}]. Enable the repo scope to read private repos and push.`,
          'warn'
        );
      }
      addToast(`Connected as @${ghUser.login}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Authentication failed: ${msg}`, 'error');
      addToast(`Authentication failed: ${msg}`, 'error');
      setVerifiedToken('');
      setUser(null);
    } finally {
      setIsVerifying(false);
    }
  };

  const hasExternalSources = extraction.sources.trim().length > 0;

  const handleReclassifyOffline = async () => {
    if (isFetching || commits.length === 0) return;
    const startedAt = Date.now();
    appendLog(
      `Re-classifying ${commits.length} locally loaded commits offline (heuristic & revert engine, zero LLM calls)...`,
      'info'
    );
    const localOnly: ExtractionSettings = {
      ...extraction,
      useGemini: false,
      useLlm: false,
    };
    const reclassified = await classifyAndOrchestrate(commits, localOnly, appendLog);
    setCommits(reclassified);
    const elapsed = Date.now() - startedAt;
    setLastRunDurationMs(elapsed);
    const okTotal = reclassified.filter((c) => c.classification === 'successful').length;
    const failTotal = reclassified.length - okTotal;
    appendLog(
      `Offline local classification finished in ${formatDurationMs(elapsed)}: ${okTotal} successful, ${failTotal} failed.`,
      'success'
    );
    addToast(`Re-classified ${reclassified.length} commits offline in ${formatDurationMs(elapsed)}.`, 'success');
    void persistSnapshot(stats, reclassified, engines, logs);
  };

  const handleFetchAndClassify = async () => {
    if ((!user && !hasExternalSources) || isFetching || isOffline) return;
    if (extraction.sinceDate && extraction.untilDate && extraction.sinceDate > extraction.untilDate) {
      addToast('The From date must be before the To date.', 'warning');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const runStartedAt = Date.now();
    setIsFetching(true);
    setLastRunDurationMs(null);
    setTaskTimer({
      label: 'Discovering repositories',
      detail: 'Resolving configured sources...',
      runStartedAt,
      itemStartedAt: runStartedAt,
    });
    setProgressPct(5);
    setCommits([]);
    setEngines([]);

    let mergedCommits: RawCommit[] = [];
    let mergedEngines: SiphonedEngine[] = [];
    let totalRepos = 0;
    let scannedRepos = 0;
    let totalBranches = 0;

    try {
      if (isDemo) {
        setTaskTimer({
          label: 'Demo workspace',
          detail: 'Preparing sample commit dataset & engines...',
          runStartedAt,
          itemStartedAt: Date.now(),
        });
        appendLog('Running extraction against demo repository dataset...', 'info');
        const filteredRepos = DEMO_REPOS.filter((r) => {
          if (!extraction.includePrivate && r.private) return false;
          if (!extraction.includeForks && r.fork) return false;
          if (!matchesRepoFilter(r.full_name, extraction.repoFilter)) return false;
          return true;
        });
        totalRepos = filteredRepos.length;
        const allowedNames = new Set(filteredRepos.map((r) => r.full_name));

        mergedCommits = DEMO_COMMITS.filter((c) => {
          if (!allowedNames.has(c.repo)) return false;
          const dateOnly = c.date.slice(0, 10);
          if (extraction.sinceDate && dateOnly < extraction.sinceDate) return false;
          if (extraction.untilDate && dateOnly > extraction.untilDate) return false;
          return true;
        }).map((c) => ({
          ...c,
          authorEmail: extraction.includeEmails ? c.authorEmail : undefined,
        }));

        mergedEngines = extraction.siphonEngines
          ? DEMO_ENGINES.filter((e) => allowedNames.has(e.repo))
          : [];

        scannedRepos = filteredRepos.length;
        const bSet = new Set<string>();
        for (const c of mergedCommits) {
          for (const b of c.branches) bSet.add(`${c.repo}:${b}`);
        }
        totalBranches = bSet.size;
        setProgressPct(55);
        setStats({
          reposScanned: scannedRepos,
          reposTotal: totalRepos,
          branchesScanned: totalBranches,
          uniqueCommits: mergedCommits.length,
          enginesSiphoned: mergedEngines.length,
          combinedBytes: 0,
        });
      } else {
        appendLog('Discovering repositories across selected sources...', 'info');
        const { repos, externalOwners } = await discoverRepositories(
          verifiedToken,
          {
            includeMine: extraction.includeMine,
            includePrivate: extraction.includePrivate,
            includeForks: extraction.includeForks,
            sources: extraction.sources,
            repoFilter: extraction.repoFilter,
            signal: controller.signal,
          },
          appendLog
        );

        totalRepos = repos.length;
        setStats({
          reposScanned: 0,
          reposTotal: totalRepos,
          branchesScanned: 0,
          uniqueCommits: 0,
          enginesSiphoned: 0,
          combinedBytes: 0,
        });

        if (repos.length === 0) {
          appendLog('No repositories matched the selected filters.', 'warn');
          addToast('No repositories matched your filters.', 'warning');
          return;
        }

        for (let repoIndex = 0; repoIndex < repos.length; repoIndex += 1) {
          const repo = repos[repoIndex];
          if (controller.signal.aborted) throw new Error('Operation cancelled.');
          const isExternal = externalOwners.has(repo.full_name.toLowerCase());
          const author = isExternal ? extraction.extAuthor : extraction.authorFilter;
          const repoStartedAt = Date.now();

          setTaskTimer({
            label: repo.full_name,
            detail: `Repo ${repoIndex + 1} / ${totalRepos} · ${extraction.branchScope} branch scope`,
            runStartedAt,
            itemStartedAt: repoStartedAt,
          });

          try {
            const res = await extractCommitsForRepo(verifiedToken, repo, {
              author,
              sinceDate: extraction.sinceDate,
              untilDate: extraction.untilDate,
              skipOwn: extraction.skipOwn,
              includeEmails: extraction.includeEmails,
              branchScope: extraction.branchScope,
              siphonEngines: extraction.siphonEngines,
              signal: controller.signal,
              onLog: appendLog,
              onProgress: ({
                branchesScanned: repoBranches,
                uniqueCommits: repoCommits,
                enginesSiphoned: repoEngines,
                currentBranch,
                page,
                stageDetail,
              }) => {
                setStats((prev) => ({
                  ...prev,
                  branchesScanned: totalBranches + repoBranches,
                  uniqueCommits: mergedCommits.length + repoCommits,
                  enginesSiphoned: mergedEngines.length + repoEngines,
                }));
                setTaskTimer({
                  label: repo.full_name,
                  detail: stageDetail
                    ? `${stageDetail}`
                    : `branch ${currentBranch} · page ${page} (${repoCommits} commits)`,
                  runStartedAt,
                  itemStartedAt: repoStartedAt,
                });
              },
            });
            scannedRepos += 1;
            totalBranches += res.branchCount;
            mergedCommits.push(...res.commits);
            mergedEngines.push(...res.engines);
            setProgressPct(Math.round((scannedRepos / totalRepos) * 60));
            const approxBytes = new TextEncoder().encode(
              JSON.stringify(mergedCommits) + JSON.stringify(mergedEngines)
            ).length;
            setStats((prev) => ({
              ...prev,
              reposScanned: scannedRepos,
              branchesScanned: totalBranches,
              uniqueCommits: mergedCommits.length,
              enginesSiphoned: mergedEngines.length,
              combinedBytes: approxBytes,
            }));
            const repoElapsed = formatDurationMs(Date.now() - repoStartedAt);
            const engineSuffix = extraction.siphonEngines
              ? ` and siphoned ${res.engines.length} full unredacted engine(s)`
              : '';
            if (res.commits.length === 0 && author.trim()) {
              appendLog(
                `0 commits matched author "${author}" in ${repo.full_name}${engineSuffix} (${repoElapsed}; clear author filter to pull all authors).`,
                'info'
              );
            } else {
              appendLog(
                `Scanned ${repo.full_name}: ${res.commits.length} unique commits across ${res.branchCount} branch(es)${engineSuffix} in ${repoElapsed}.`,
                'info'
              );
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (controller.signal.aborted || msg === 'Operation cancelled.') {
              throw err;
            }
            scannedRepos += 1;
            appendLog(`Error scanning ${repo.full_name}: ${msg}`, 'warn');
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              throw new Error('Network went offline during repository scan.');
            }
          }

          if (repoIndex + 1 < totalRepos) {
            const interRepoMs = verifiedToken ? 400 : 1200;
            setTaskTimer({
              label: 'GitHub rate-limit cooldown',
              detail: `Next: ${repos[repoIndex + 1].full_name}`,
              runStartedAt,
              itemStartedAt: Date.now(),
            });
            await sleepWithAbort(interRepoMs, controller.signal);
          }
        }

        mergedCommits.sort((a, b) => (b.date > a.date ? 1 : -1));

        if (extraction.ciLookup && mergedCommits.length > 0) {
          const ciStartedAt = Date.now();
          appendLog(`Checking CI status across all ${mergedCommits.length} commits...`, 'info');
          for (let i = 0; i < mergedCommits.length; i += 1) {
            if (controller.signal.aborted) throw new Error('Operation cancelled.');
            const target = mergedCommits[i];
            setTaskTimer({
              label: 'Checking CI results',
              detail: `${i + 1} / ${mergedCommits.length} · ${target.repo} (${target.sha.slice(0, 7)})`,
              runStartedAt,
              itemStartedAt: ciStartedAt,
            });
            target.ciState = await lookupCommitCiState(
              verifiedToken,
              target.repo,
              target.sha,
              controller.signal,
              appendLog
            );
            if (i + 1 < mergedCommits.length) {
              await sleepWithAbort(verifiedToken ? 250 : 900, controller.signal);
            }
          }
        }
      }

      setProgressPct(72);
      const classified = await classifyAndOrchestrate(
        mergedCommits,
        extraction,
        appendLog,
        controller.signal,
        (stageLabel, stageDetail, resetItemTimer = true) => {
          setTaskTimer((prev) => ({
            label: stageLabel,
            detail: stageDetail,
            runStartedAt,
            itemStartedAt: resetItemTimer ? Date.now() : prev?.itemStartedAt ?? Date.now(),
          }));
        }
      );

      setCommits(classified);
      setEngines(mergedEngines);
      setProgressPct(100);
      const totalElapsedMs = Date.now() - runStartedAt;
      const okTotal = classified.filter((c) => c.classification === 'successful').length;
      const failTotal = classified.length - okTotal;
      appendLog(
        `Archive compiled in ${formatDurationMs(totalElapsedMs)}: ${okTotal} successful, ${failTotal} failed, ${mergedEngines.length} full engines across ${scannedRepos} repositories.`,
        'success'
      );
      addToast(
        `Compiled ${classified.length} commits & ${mergedEngines.length} full engines in ${formatDurationMs(totalElapsedMs)}.`,
        'success'
      );
      void persistSnapshot(
        {
          reposScanned: scannedRepos,
          reposTotal: totalRepos,
          branchesScanned: totalBranches,
          uniqueCommits: classified.length,
          enginesSiphoned: mergedEngines.length,
          combinedBytes: 0,
        },
        classified,
        mergedEngines,
        logs
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Extraction stopped: ${msg}`, 'error');

      // Always preserve partial commits & unredacted engines harvested before interruption/offline
      if (mergedCommits.length > 0 || mergedEngines.length > 0) {
        const offlineFallbackSettings: ExtractionSettings = {
          ...extraction,
          useGemini: false,
          useLlm: false,
        };
        const partialClassified = await classifyAndOrchestrate(
          mergedCommits,
          offlineFallbackSettings,
          appendLog
        );
        setCommits(partialClassified);
        setEngines(mergedEngines);
        const partialStats: FetchStats = {
          reposScanned: scannedRepos,
          reposTotal: totalRepos,
          branchesScanned: totalBranches,
          uniqueCommits: partialClassified.length,
          enginesSiphoned: mergedEngines.length,
          combinedBytes: 0,
        };
        setStats(partialStats);
        appendLog(
          `Preserved partial offline archive: ${partialClassified.length} commits and ${mergedEngines.length} full unredacted engines saved locally.`,
          'warn'
        );
        addToast(
          `Saved ${partialClassified.length} commits & ${mergedEngines.length} engines collected before interruption.`,
          'warning'
        );
        void persistSnapshot(partialStats, partialClassified, mergedEngines, logs);
      } else {
        addToast(msg, 'error');
      }
    } finally {
      setLastRunDurationMs(Date.now() - runStartedAt);
      setTaskTimer(null);
      setIsFetching(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    appendLog('Cancelling active extraction...', 'warn');
  };

  const handleTestGemini = async () => {
    if (isOffline) {
      setGeminiStatusText('Offline — cannot reach Gemini server endpoint.');
      addToast('Offline mode active.', 'warning');
      return;
    }
    setIsTestingGemini(true);
    setGeminiStatusText('Testing...');
    try {
      const result = await testGeminiConnection(extraction.useGeminiBackup);
      const summary = result.usedBackup
        ? `${result.model} (backup active) — ${result.primaryError || 'primary unavailable'}`
        : `${result.model}: ${result.status}`;
      setGeminiStatusText(summary);
      if (result.usedBackup) {
        appendLog(
          `Primary gemini-4-carbon unavailable; verified backup model ${result.model}.`,
          'warn'
        );
        addToast(`Backup model ${result.model} is ready.`, 'warning');
      } else {
        appendLog(`Gemini connection verified (${result.model} · ThinkingLevel.HIGH).`, 'success');
        addToast(`Gemini ${result.model} is ready.`, 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setGeminiStatusText(msg);
      appendLog(`Gemini connection test failed: ${msg}`, 'error');
      addToast(msg, 'error');
    } finally {
      setIsTestingGemini(false);
    }
  };

  const handleTestNvidia = async () => {
    if (isOffline) {
      setNvidiaStatusText('Offline — cannot reach NVIDIA NIM relay.');
      addToast('Offline mode active.', 'warning');
      return;
    }
    setIsTestingNvidia(true);
    setNvidiaStatusText('Testing...');
    try {
      const result = await testNvidiaConnection({
        nvKey: extraction.nvKey,
        nvModel: extraction.nvModel,
        nvEndpoint: extraction.nvEndpoint,
      });
      setNvidiaStatusText(`${result.model}: ${result.status}`);
      appendLog(`NVIDIA NIM proxy verified (${result.model}).`, 'success');
      addToast(`NVIDIA NIM (${result.model}) is ready.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setNvidiaStatusText(msg);
      appendLog(`NVIDIA NIM test failed: ${msg}`, 'error');
      addToast(msg, 'error');
    } finally {
      setIsTestingNvidia(false);
    }
  };

  const handlePushToGitHub = async () => {
    if (isOffline) {
      addToast('Cannot push to GitHub while offline. Use Download all to export locally.', 'warning');
      return;
    }
    try {
      validateDestination(destination.targetRepo, destination.targetBranch, destination.targetPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(msg, 'warning');
      return;
    }

    if (isDemo || !verifiedToken) {
      addToast('Verify a GitHub token with the repo scope to push archives to GitHub.', 'warning');
      return;
    }

    const files = [
      { path: filenames.successful, content: splitArchives.successful, label: 'successful' },
      { path: filenames.failed, content: splitArchives.failed, label: 'failed' },
      ...(engines.length > 0
        ? [{ path: filenames.engines, content: splitArchives.engines, label: 'engines' }]
        : []),
    ];

    setIsPushing(true);
    appendLog(
      `Pushing ${files.length} archive file(s) to ${destination.targetRepo}@${destination.targetBranch}...`,
      'info'
    );
    try {
      await pushSplitArchivesToGitHub(
        verifiedToken,
        {
          repo: destination.targetRepo.trim(),
          branch: destination.targetBranch.trim(),
          autoCreatePrivate: destination.autoCreateRepo,
          files,
        },
        appendLog
      );
      addToast(`Pushed ${files.length} archive file(s) to ${destination.targetRepo}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Push failed: ${msg}`, 'error');
      addToast(`Push failed: ${msg}`, 'error');
    } finally {
      setIsPushing(false);
    }
  };

  const handleCopy = async () => {
    if (commits.length === 0 && engines.length === 0) return;
    const text = splitArchives[activeBucket];
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        addToast(`Copied the ${activeBucket} archive to clipboard.`, 'success');
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      addToast('Clipboard access was blocked in this context.', 'warning');
    }
  };

  const handleCopyEngineSource = async (engine: SiphonedEngine) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(engine.fullCode);
        addToast(`Copied full unredacted source of ${engine.filePath}.`, 'success');
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      addToast('Clipboard access was blocked in this context.', 'warning');
    }
  };

  const handleDownloadAll = () => {
    if (commits.length === 0 && engines.length === 0) return;
    const mimeMap = {
      json: 'application/json',
      markdown: 'text/markdown',
      csv: 'text/csv',
    };
    const mime = mimeMap[destination.fileFormat];

    const triggerDownload = (content: string, filename: string) => {
      const blob = new Blob([content], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename.split('/').pop() || filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    };

    triggerDownload(splitArchives.successful, filenames.successful);
    window.setTimeout(() => {
      triggerDownload(splitArchives.failed, filenames.failed);
    }, 150);
    if (engines.length > 0) {
      window.setTimeout(() => {
        triggerDownload(splitArchives.engines, filenames.engines);
      }, 300);
    }

    addToast(
      engines.length > 0
        ? 'Downloaded successful, failed, and full engines archives.'
        : 'Downloaded both successful and failed archive files.',
      'success'
    );
  };

  const repoCountHint = user
    ? isDemo
      ? `${DEMO_REPOS.length} demo repos`
      : `${user.public_repos ?? 0} public · ${user.total_private_repos ?? 0} private`
    : '';

  return (
    <div id="top" className="min-h-screen flex flex-col bg-slate-950 text-slate-200">
      <TopBar
        connectedLogin={user?.login ?? null}
        isDemo={isDemo}
        isFetching={isFetching}
        onLoadDemo={() => void handleLoadDemo()}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <main className="flex-grow max-w-[1360px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800/80 pb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
              Dual-LLM Commit History &amp; Footprint Classifier
            </h1>
            <p className="text-sm text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
              Aggregate multi-branch GitHub commits and full unredacted runtime engines in one pass, classify outcomes with Gemini 4 Carbon High Thinking &amp; NVIDIA NIM (with automatic offline &amp; quota heuristic fallback), and push split archives to V1.
            </p>
          </div>
          <p className="text-xs font-mono text-slate-400 shrink-0">
            Target: {filenames.successful} · {filenames.failed} · {filenames.engines}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-6">
            <CredentialsPanel
              token={token}
              onTokenChange={handleTokenInputChange}
              onVerify={() => void handleVerifyToken()}
              isVerifying={isVerifying}
              user={user}
              isDemo={isDemo}
              repoCountHint={repoCountHint}
            />

            <ExtractionPanel
              settings={extraction}
              onChange={handleExtractionChange}
              canFetch={Boolean(user) || hasExternalSources}
              isFetching={isFetching}
              isOffline={isOffline}
              hasLocalData={commits.length > 0 || engines.length > 0}
              onFetch={() => void handleFetchAndClassify()}
              onReclassifyOffline={() => void handleReclassifyOffline()}
              onStop={handleStop}
              onTestGemini={handleTestGemini}
              onTestNvidia={handleTestNvidia}
              isTestingGemini={isTestingGemini}
              isTestingNvidia={isTestingNvidia}
              geminiStatusText={geminiStatusText}
              nvidiaStatusText={nvidiaStatusText}
            />

            <DestinationPanel
              settings={destination}
              onChange={handleDestinationChange}
              canPush={(commits.length > 0 || engines.length > 0) && Boolean(user)}
              isPushing={isPushing}
              onPush={() => void handlePushToGitHub()}
            />
          </div>

          <div className="lg:col-span-7 lg:sticky lg:top-24">
            <WorkspaceOutput
              stats={stats}
              progressPct={progressPct}
              isFetching={isFetching}
              taskTimer={taskTimer}
              lastRunDurationMs={lastRunDurationMs}
              logs={logs}
              onClearLogs={() => setLogs([])}
              commits={commits}
              engines={engines}
              outputs={{
                successful: splitArchives.successful,
                failed: splitArchives.failed,
                engines: splitArchives.engines,
              }}
              filenames={filenames}
              activeBucket={activeBucket}
              onBucketChange={setActiveBucket}
              onCopy={() => void handleCopy()}
              onCopyEngineSource={(eng) => void handleCopyEngineSource(eng)}
              onDownloadAll={handleDownloadAll}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
