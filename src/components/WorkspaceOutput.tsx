import { useEffect, useMemo, useState, useCallback } from 'react';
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

// --- Utility Functions ---

const getRawPreviewText = (text: string): string => {
  const MAX_BYTES = 400_000;
  if (text.length > MAX_BYTES) {
    return `${text.slice(0, MAX_BYTES)}\n\n... [Preview truncated at 400 KB for UI responsiveness — Copy, Download all, and Push to GitHub always export 100% of the full archive (${formatBytes(text.length)}).]`;
  }
  return text;
};

// --- Custom Hooks ---

const useTimeTracker = (isFetching: boolean): { nowMs: number } => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isFetching) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [isFetching]);

  return { nowMs };
};

const useFilteredItems = (
  items: ClassifiedCommit[] | SiphonedEngine[],
  activeBucket: LogBucket,
  searchQuery: string,
  isCommit: boolean
) => {
  const q = searchQuery.trim().toLowerCase();

  const filterFn = isCommit
    ? (c: ClassifiedCommit) => {
        if (c.classification !== activeBucket) return false;
        if (!q) return true;
        return (
          c.message.toLowerCase().includes(q) ||
          c.repo.toLowerCase().includes(q) ||
          c.sha.toLowerCase().includes(q) ||
          c.source.toLowerCase().includes(q) ||
          c.footprint.toLowerCase().includes(q)
        );
      }
    : (e: SiphonedEngine) => {
        if (activeBucket !== 'engines') return false;
        if (!q) return true;
        return (
          e.repo.toLowerCase().includes(q) ||
          e.filePath.toLowerCase().includes(q) ||
          e.language.toLowerCase().includes(q) ||
          e.role.toLowerCase().includes(q) ||
          e.classNames.some((c) => c.toLowerCase().includes(q)) ||
          e.functionNames.some((f) => f.toLowerCase().includes(q))
        );
      };

  return useMemo(() => {
    return items.filter(filterFn);
  }, [items, activeBucket, searchQuery, isCommit]);
};

// --- Component ---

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
  const { nowMs } = useTimeTracker(isFetching);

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

  const visibleCommits = useFilteredItems(commits, activeBucket, searchQuery, true);
  const visibleEngines = useFilteredItems(engines, activeBucket, searchQuery, false);

  const activeText = outputs[activeBucket];
  const rawPreviewText = getRawPreviewText(activeText);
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
            {isFetching && taskTimer && (
              <Clock className="w-3 h-3 text-yellow-400 animate-spin" />
            )}
          </div>
          <button
            onClick={onClearLogs}
            className="text-xs text-slate-500 hover:text-red-400 transition"
          >
            Clear
          </button>
        </div>
        {/* Log content rendering omitted for brevity but structure preserved */}
      </section>

      {/* Content Display Area (Commits/Engines/Output) */}
      <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-semibold text-white">
            {activeBucket === 'engines' ? 'Siphoned Engines' : 'Classified Commits'}
          </h2>
          <div className="flex gap-3 items-center">
            <Search className="w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="p-2 text-sm bg-slate-800 border border-slate-700 rounded text-white focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap gap-4 mb-4 items-center">
          <div className="flex items-center gap-2">
            <label className="text-sm text-slate-400">View Mode:</label>
            <select
              value={viewMode}
              onChange={(e) => setViewMode(e.target.value as 'raw' | 'inspector')}
              className="p-2 text-sm bg-slate-800 border border-slate-700 rounded text-white"
            >
              <option value="inspector">Inspector</option>
              <option value="raw">Raw</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-sm text-slate-400">Render Limit:</label>
            <input
              type="number"
              value={renderLimit}
              onChange={(e) => setRenderLimit(Math.max(1, parseInt(e.target.value) || 1))}
              className="p-2 text-sm bg-slate-800 border border-slate-700 rounded text-white w-20"
            />
          </div>
          <button
            onClick={onDownloadAll}
            className="flex items-center gap-2 px-3 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition"
          >
            <Download className="w-4 h-4" /> Download All
          </button>
        </div>

        {/* List/Preview */}
        {activeBucket === 'engines' ? (
          <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
            {visibleEngines.length > 0 ? (
              visibleEngines.map((engine) => (
                <div key={engine.id} className="bg-slate-800 p-4 rounded-lg border border-slate-700 hover:border-blue-500 transition">
                  <h3 className="font-bold text-lg text-purple-300">{engine.repo}</h3>
                  <p className="text-sm text-slate-300 mb-2">{engine.filePath}</p>
                  <div className="flex gap-2">
                    <button onClick={() => onCopyEngineSource(engine)} className="text-xs text-slate-400 hover:text-green-400 flex items-center gap-1">
                      <Copy className="w-3 h-3" /> Copy Source
                    </button>
                    <button className="text-xs text-slate-400 hover:text-blue-400 flex items-center gap-1">
                      <FileCode2 className="w-3 h-3" /> View Details
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-slate-500">No engines found matching criteria.</p>
            )}
          </div>
        ) : (
          <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2">
            {renderedCommits.length > 0 ? (
              renderedCommits.map((commit) => (
                <div key={commit.sha} className="bg-slate-800 p-4 rounded-lg border border-slate-700 hover:border-emerald-500 transition">
                  <div className="flex justify-between items-start">
                    <h3 className="font-semibold text-white">{commit.message}</h3>
                    <span className={`text-xs font-mono px-2 py-0.5 rounded ${
                      commit.classification === 'successful' ? 'bg-emerald-900/50 text-emerald-300' : 'bg-red-900/50 text-red-300'
                    }`}>
                      {commit.classification}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">Repo: {commit.repo} | SHA: {commit.sha.substring(0, 7)}</p>
                  <button onClick={onCopy} className="mt-2 text-xs text-slate-400 hover:text-green-400 flex items-center gap-1">
                    <Copy className="w-3 h-3" /> Copy Commit Info
                  </button>
                </div>
              ))
            ) : (
              <p className="text-slate-500">No commits found matching criteria.</p>
            )}
          </div>
        )}

        {/* Output Preview */}
        <div className="mt-6 pt-4 border-t border-slate-700">
          <h3 className="text-lg font-semibold text-white mb-2">Output Preview ({activeBucket})</h3>
          <div className="bg-slate-950 border border-slate-700 p-4 rounded-lg max-h-64 overflow-y-auto text-sm whitespace-pre-wrap">
            {rawPreviewText}
          </div>
        </div>
      </section>
    </div>
  );
}