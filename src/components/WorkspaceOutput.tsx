import { useEffect, useMemo, useState } from 'react';
import { Clock, Copy, Cpu, Download, FileCode2, Search } from 'lucide-react';
import type {
  ActiveTaskTimer,
  ActivityEntry,
  ClassifiedCommit,
  FetchStats,
  LogBucket,
  SiphonedEngine,
} from '../types/git';
import { formatBytes, formatClockTimer, formatDurationMs } from '../utils/formatter';

interface WorkspaceOutputProps {
  stats: FetchStats;
  progressPct: number;
  isFetching: boolean;
  taskTimer: ActiveTaskTimer | null;
  lastRunDurationMs: number | null;
  logs: ActivityEntry[];
  onClearLogs: () => void;
  commits: ClassifiedCommit[];
  engines: SiphonedEngine[];
  outputs: { successful: string; failed: string; engines: string };
  filenames: { successful: string; failed: string; engines: string };
  activeBucket: LogBucket;
  onBucketChange: (bucket: LogBucket) => void;
  onCopy: () => void;
  onCopyEngineSource: (engine: SiphonedEngine) => void;
  onDownloadAll: () => void;
}

export function WorkspaceOutput({
  stats,
  progressPct,
  isFetching,
  taskTimer,
  lastRunDurationMs,
  logs,
  onClearLogs,
  commits,
  engines,
  outputs,
  filenames,
  activeBucket,
  onBucketChange,
  onCopy,
  onCopyEngineSource,
  onDownloadAll,
}: WorkspaceOutputProps) {
  const [viewMode, setViewMode] = useState<'raw' | 'inspector'>('inspector');
  const [searchQuery, setSearchQuery] = useState('');
  const [renderLimit, setRenderLimit] = useState(150);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isFetching) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [isFetching]);

  useEffect(() => {
    setRenderLimit(150);
  }, [activeBucket, searchQuery, commits.length]);

  const runElapsedMs = taskTimer ? Math.max(0, nowMs - taskTimer.runStartedAt) : 0;
  const itemElapsedMs = taskTimer ? Math.max(0, nowMs - taskTimer.itemStartedAt) : 0;

  const okCount = useMemo(
    () => commits.filter((c) => c.classification === 'successful').length,
    [commits]
  );
  const badCount = useMemo(
    () => commits.filter((c) => c.classification === 'failed').length,
    [commits]
  );

  const visibleCommits = useMemo(() => {
    if (activeBucket === 'engines') return [];
    const q = searchQuery.trim().toLowerCase();
    return commits.filter((c) => {
      if (c.classification !== activeBucket) return false;
      if (!q) return true;
      return (
        c.message.toLowerCase().includes(q) ||
        c.repo.toLowerCase().includes(q) ||
        c.sha.toLowerCase().includes(q) ||
        c.source.toLowerCase().includes(q) ||
        c.footprint.toLowerCase().includes(q)
      );
    });
  }, [commits, activeBucket, searchQuery]);

  const visibleEngines = useMemo(() => {
    if (activeBucket !== 'engines') return [];
    const q = searchQuery.trim().toLowerCase();
    return engines.filter((e) => {
      if (!q) return true;
      return (
        e.repo.toLowerCase().includes(q) ||
        e.filePath.toLowerCase().includes(q) ||
        e.language.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        e.classNames.some((c) => c.toLowerCase().includes(q)) ||
        e.functionNames.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [engines, activeBucket, searchQuery]);

  const activeText = outputs[activeBucket];
  const rawPreviewText =
    activeText.length > 400_000
      ? `${activeText.slice(0, 400_000)}\n\n... [Preview truncated at 400 KB for UI responsiveness — Copy, Download all, and Push to GitHub always export 100% of the full archive (${formatBytes(activeText.length)}).]`
      : activeText;
  const renderedCommits = visibleCommits.slice(0, renderLimit);
  const hasOutput = commits.length > 0 || engines.length > 0;

  return (
    <div id="archive" className="flex flex-col gap-6 scroll-mt-20">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400 font-medium">Repos scanned</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 font-mono tabular-nums text-white">
            {stats.reposScanned}{' '}
            <span className="text-xs font-normal text-slate-500">/ {stats.reposTotal}</span>
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400 font-medium">Branches · Engines</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 font-mono tabular-nums text-purple-400">
            {stats.branchesScanned}{' '}
            <span className="text-xs font-normal text-sky-400">/ {stats.enginesSiphoned} eng</span>
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400 font-medium">Unique commits</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 font-mono tabular-nums text-emerald-400">
            {stats.uniqueCommits}
          </p>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <p className="text-xs text-slate-400 font-medium">Combined size</p>
          <p className="text-xl sm:text-2xl font-bold mt-1 font-mono tabular-nums text-sky-400">
            {formatBytes(stats.combinedBytes)}
          </p>
        </div>
      </div>

      {/* Live Activity Log */}
      <section
        aria-label="Activity log"
        className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col"
      >
        <div className="bg-slate-950 px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-medium text-slate-300">Activity Log</span>
            {isFetching && taskTimer ? (
              <span
                aria-live="off"
                data-testid="live-timer-badge"
                className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-emerald-400"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
                Total {formatClockTimer(runElapsedMs)}
              </span>
            ) : lastRunDurationMs !== null ? (
              <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-slate-400">
                <Clock className="w-3 h-3 text-slate-500" aria-hidden="true" />
                Completed in {formatDurationMs(lastRunDurationMs)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClearLogs}
            className="text-xs text-slate-400 hover:text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded px-1.5 py-0.5"
          >
            Clear
          </button>
        </div>
        {isFetching && (
          <>
            <div className="w-full bg-slate-950 h-1.5">
              <div
                className="bg-emerald-500 h-1.5 transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(4, progressPct))}%` }}
              />
            </div>
            {taskTimer && (
              <div
                aria-live="off"
                data-testid="active-step-timer"
                className="px-4 py-2 bg-slate-950/90 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-white font-semibold truncate max-w-[220px] sm:max-w-xs">
                    {taskTimer.label}
                  </span>
                  {taskTimer.detail && (
                    <span className="text-slate-400 truncate max-w-[260px] sm:max-w-sm">
                      · {taskTimer.detail}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 tabular-nums shrink-0 text-slate-300">
                  <span>
                    Current <strong className="text-emerald-400">{formatClockTimer(itemElapsedMs)}</strong>
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    |
                  </span>
                  <span>
                    Run <strong className="text-sky-400">{formatClockTimer(runElapsedMs)}</strong>
                  </span>
                </div>
              </div>
            )}
          </>
        )}
        <div
          role="log"
          aria-live="polite"
          className="p-4 h-44 overflow-y-auto font-mono text-xs space-y-1.5 bg-slate-950/60 text-slate-300"
        >
          {logs.length === 0 ? (
            <div className="text-slate-500">
              Enter your GitHub token or click Load Demo to start extracting commit history &amp; full engines.
            </div>
          ) : (
            logs.map((entry) => {
              const levelStyles: Record<ActivityEntry['level'], string> = {
                info: 'text-slate-400',
                success: 'text-emerald-400',
                warn: 'text-amber-400',
                error: 'text-rose-400',
              };
              const levelTag: Record<ActivityEntry['level'], string> = {
                info: 'INFO',
                success: 'DONE',
                warn: 'WARN',
                error: 'ERR ',
              };
              return (
                <div key={entry.id} className="flex items-start gap-2.5 leading-relaxed">
                  <span className="text-slate-500 tabular-nums shrink-0">{entry.timestamp}</span>
                  <span className={`font-semibold shrink-0 ${levelStyles[entry.level]}`}>
                    {levelTag[entry.level]}
                  </span>
                  <span className="text-slate-200 break-words">{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Split Archive Preview & Commit / Engine Inspector */}
      <section
        aria-label="Split archive preview and commit inspector"
        className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col flex-grow min-h-[460px]"
      >
        <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-mono font-medium text-white truncate max-w-[260px] sm:max-w-xs">
              {filenames[activeBucket]}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bucket Tabs */}
            <div
              className="inline-flex rounded-lg overflow-hidden border border-slate-700 bg-slate-900"
              role="group"
              aria-label="Log bucket"
            >
              <button
                type="button"
                onClick={() => onBucketChange('successful')}
                className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  activeBucket === 'successful'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Successful <span className="font-mono tabular-nums ml-1">{okCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onBucketChange('failed')}
                className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  activeBucket === 'failed'
                    ? 'bg-rose-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Failed <span className="font-mono tabular-nums ml-1">{badCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onBucketChange('engines')}
                className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  activeBucket === 'engines'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                Engines <span className="font-mono tabular-nums ml-1">{engines.length}</span>
              </button>
            </div>

            {/* View Toggle */}
            <div
              className="inline-flex rounded-lg overflow-hidden border border-slate-700 bg-slate-900"
              role="group"
              aria-label="Preview format"
            >
              <button
                type="button"
                onClick={() => setViewMode('inspector')}
                className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  viewMode === 'inspector'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Inspector
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  viewMode === 'raw'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Raw File
              </button>
            </div>

            <button
              type="button"
              onClick={onCopy}
              disabled={!hasOutput}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              Copy
            </button>

            <button
              type="button"
              onClick={onDownloadAll}
              disabled={!hasOutput}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download all
            </button>
          </div>
        </div>

        {viewMode === 'inspector' ? (
          <div className="flex flex-col flex-grow bg-slate-950/70">
            <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <label htmlFor="commitSearch" className="sr-only">
                {activeBucket === 'engines'
                  ? 'Filter siphoned engines'
                  : 'Filter classified commits'}
              </label>
              <input
                id="commitSearch"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeBucket === 'engines'
                    ? 'Filter engines by repo, file path, language, role, or symbol...'
                    : 'Filter by SHA, repo, footprint, or message...'
                }
                className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>

            {!hasOutput ? (
              <div className="flex-grow flex flex-col items-center justify-center p-8 text-center">
                <p className="text-sm font-medium text-slate-300">No archives extracted yet</p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm leading-relaxed">
                  Verify a GitHub token or enter sources and run extraction, or click Load Demo to inspect commit logs and full unredacted engines.
                </p>
              </div>
            ) : activeBucket === 'engines' ? (
              visibleEngines.length === 0 ? (
                <div className="flex-grow flex items-center justify-center p-8 text-xs text-slate-400">
                  {engines.length === 0
                    ? 'No runtime engines siphoned for this run.'
                    : 'No engines match your current filter.'}
                </div>
              ) : (
                <div className="overflow-x-auto flex-grow max-h-[520px] overflow-y-auto divide-y divide-slate-800/80">
                  {visibleEngines.map((engine, idx) => (
                    <article
                      key={engine.id}
                      className="px-4 py-3.5 hover:bg-slate-900/50 transition-colors space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-slate-400">
                          <Cpu className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
                          <span className="text-white font-semibold">{engine.repo}</span>
                          <span aria-hidden="true">·</span>
                          <span>branch: {engine.branch}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-400">{engine.language}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="text-sky-400">{engine.role}</span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-slate-300 tabular-nums">
                            {engine.lineCount} lines ({formatBytes(engine.byteSize)})
                          </span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-emerald-400 font-semibold">UNREDACTED</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-mono font-medium text-slate-100 break-all">
                          {engine.filePath}
                        </p>
                        <button
                          type="button"
                          onClick={() => onCopyEngineSource(engine)}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          Copy full code
                        </button>
                      </div>

                      <p className="text-xs text-slate-400 font-mono leading-relaxed">
                        {engine.classNames.length > 0 && (
                          <span>Classes: {engine.classNames.slice(0, 5).join(', ')} · </span>
                        )}
                        {engine.functionNames.length > 0 && (
                          <span>Functions: {engine.functionNames.slice(0, 6).join(', ')} · </span>
                        )}
                        <span>
                          Linked commits:{' '}
                          {engine.relatedCommitShas.length > 0
                            ? engine.relatedCommitShas.map((s) => s.slice(0, 7)).join(', ')
                            : 'none'}
                        </span>
                      </p>

                      <details open={idx === 0} className="rounded-lg border border-slate-800 bg-slate-950">
                        <summary className="cursor-pointer px-3 py-1.5 text-xs font-mono text-sky-300 hover:text-sky-200 select-none">
                          Full verbatim source ({engine.lineCount} lines · 0% redacted)
                        </summary>
                        <pre className="p-3 border-t border-slate-800/80 overflow-x-auto max-h-80 overflow-y-auto text-xs font-mono text-slate-200 leading-relaxed whitespace-pre">
                          <code>{engine.fullCode}</code>
                        </pre>
                      </details>
                    </article>
                  ))}
                </div>
              )
            ) : visibleCommits.length === 0 ? (
              <div className="flex-grow flex items-center justify-center p-8 text-xs text-slate-400">
                No {activeBucket} commits match your current filter.
              </div>
            ) : (
              <div className="overflow-x-auto flex-grow max-h-[420px] overflow-y-auto divide-y divide-slate-800/80">
                {renderedCommits.map((commit) => {
                  const subject = commit.message.split('\n')[0];
                  const confColor =
                    commit.confidence === 'high'
                      ? 'text-emerald-400'
                      : commit.confidence === 'medium'
                        ? 'text-amber-400'
                        : 'text-slate-400';

                  return (
                    <article
                      key={commit.sha}
                      className="px-4 py-3 hover:bg-slate-900/60 transition-colors space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 text-slate-400 font-mono">
                          <span className="text-white font-semibold">{commit.repo}</span>
                          <span aria-hidden="true">·</span>
                          <span>{commit.branches.join(', ')}</span>
                          <span aria-hidden="true">·</span>
                          <span>{commit.sha.slice(0, 7)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{commit.date.slice(0, 10)}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs font-mono">
                          <span className="text-sky-400">{commit.footprint}</span>
                          <span aria-hidden="true" className="text-slate-600">
                            ·
                          </span>
                          <span className={confColor}>{commit.confidence} confidence</span>
                        </div>
                      </div>

                      <p className="text-sm font-medium text-slate-100 leading-snug">{subject}</p>

                      <p className="text-xs text-slate-400 leading-relaxed">
                        <span className="font-mono text-slate-300">{commit.source}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{commit.reason}</span>
                      </p>
                    </article>
                  );
                })}
                {visibleCommits.length > renderLimit && (
                  <div className="px-4 py-3 bg-slate-950/90 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400 font-mono tabular-nums">
                      Showing {renderedCommits.length} of {visibleCommits.length} commits
                    </span>
                    <button
                      type="button"
                      onClick={() => setRenderLimit((prev) => prev + 150)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium"
                    >
                      Load 150 more
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="relative flex-grow bg-slate-950/80">
            <textarea
              readOnly
              aria-label="Raw archive output preview"
              value={rawPreviewText}
              placeholder="The compiled successful, failed, and full engine archives appear here after extraction."
              className="w-full h-full min-h-[360px] p-4 bg-transparent font-mono text-xs text-slate-300 focus:outline-none resize-none leading-relaxed"
            />
          </div>
        )}
      </section>
    </div>
  );
}
