import { useState } from 'react';
import { ChevronDown, Cpu, DownloadCloud, ListPlus, Loader2, Square, WifiOff } from 'lucide-react';
import type { AiStrategy, BranchScope, ExtractionSettings } from '../types/git';
import { CURATED_PRESETS, appendPresetToSources } from '../utils/sources';

interface ExtractionPanelProps {
  settings: ExtractionSettings;
  onChange: <K extends keyof ExtractionSettings>(key: K, value: ExtractionSettings[K]) => void;
  canFetch: boolean;
  isFetching: boolean;
  isOffline: boolean;
  hasLocalData: boolean;
  onFetch: () => void;
  onReclassifyOffline: () => void;
  onStop: () => void;
  onTestGemini: () => Promise<void>;
  onTestNvidia: () => Promise<void>;
  isTestingGemini: boolean;
  isTestingNvidia: boolean;
  geminiStatusText: string | null;
  nvidiaStatusText: string | null;
}

export function ExtractionPanel({
  settings,
  onChange,
  canFetch,
  isFetching,
  isOffline,
  hasLocalData,
  onFetch,
  onReclassifyOffline,
  onStop,
  onTestGemini,
  onTestNvidia,
  isTestingGemini,
  isTestingNvidia,
  geminiStatusText,
  nvidiaStatusText,
}: ExtractionPanelProps) {
  const [selectedPreset, setSelectedPreset] = useState('');

  const handleAddPreset = () => {
    if (!selectedPreset) return;
    onChange('sources', appendPresetToSources(settings.sources, [selectedPreset]));
    setSelectedPreset('');
  };

  const handleSelectAllCurated = () => {
    onChange(
      'sources',
      appendPresetToSources(
        settings.sources,
        CURATED_PRESETS.map((p) => p.value)
      )
    );
  };

  const handleStrategyChange = (strategy: AiStrategy) => {
    onChange('aiStrategy', strategy);
    if (strategy === 'gemini_only') {
      onChange('useGemini', true);
      onChange('useLlm', false);
    } else if (strategy === 'nvidia_only') {
      onChange('useGemini', false);
      onChange('useLlm', true);
    } else {
      onChange('useGemini', true);
      onChange('useLlm', true);
    }
  };

  return (
    <section
      id="extraction"
      aria-labelledby="heading-extraction"
      className="bg-slate-900 border border-slate-800 rounded-xl p-5 sm:p-6 scroll-mt-20"
    >
      <h2
        id="heading-extraction"
        className="text-base font-semibold text-white flex items-center gap-2.5 mb-5"
      >
        <span className="flex items-center justify-center w-6 h-6 rounded-md bg-emerald-500/15 text-emerald-400 text-xs font-bold font-mono tabular-nums">
          2
        </span>
        Extraction &amp; AI classification
      </h2>

      <div className="space-y-5">
        <div>
          <label htmlFor="authorFilter" className="block text-xs font-medium text-slate-300 mb-1.5">
            Author for my repositories (optional)
          </label>
          <input
            id="authorFilter"
            type="text"
            value={settings.authorFilter}
            onChange={(e) => onChange('authorFilter', e.target.value)}
            placeholder="Filled with your GitHub username"
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
          />
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Blank pulls everyone&apos;s commits in your repositories. Use your username to keep only yours.
          </p>
        </div>

        {/* Curated Sources */}
        <div className="pt-4 border-t border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="curatedPresetSelect" className="text-xs font-medium text-emerald-400">
              Curated GitHub sources ({CURATED_PRESETS.length})
            </label>
            <button
              type="button"
              onClick={handleSelectAllCurated}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-700/50 text-xs font-medium text-emerald-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <ListPlus className="w-3.5 h-3.5" aria-hidden="true" />
              Select all ({CURATED_PRESETS.length})
            </button>
          </div>

          <div className="flex gap-2">
            <select
              id="curatedPresetSelect"
              value={selectedPreset}
              onChange={(e) => setSelectedPreset(e.target.value)}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
            >
              <option value="">-- Add individual preset or click Select all --</option>
              {CURATED_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAddPreset}
              disabled={!selectedPreset}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Add
            </button>
          </div>

          <p className="text-xs text-slate-400 pt-0.5 leading-relaxed">
            Single-pass unlimited extraction: pulls commit history and siphons full, unredacted runtime engines together with no duplicate repo crawl.
          </p>
        </div>

        <div>
          <label htmlFor="sources" className="block text-xs font-medium text-slate-300 mb-1.5">
            Also pull from other people (optional)
          </label>
          <textarea
            id="sources"
            rows={2}
            spellCheck={false}
            value={settings.sources}
            onChange={(e) => onChange('sources', e.target.value)}
            placeholder="torvalds, vercel/next.js, https://github.com/anthropics"
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
          />
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Username/org pulls all public repos; <span className="font-mono text-slate-300">owner/repo</span> pulls one. Separate with commas or newlines.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="extAuthor" className="block text-xs font-medium text-slate-300 mb-1.5">
              Author for external sources
            </label>
            <input
              id="extAuthor"
              type="text"
              value={settings.extAuthor}
              onChange={(e) => onChange('extAuthor', e.target.value)}
              placeholder="Blank = every author"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="repoFilter" className="block text-xs font-medium text-slate-300 mb-1.5">
              Only repos matching
            </label>
            <input
              id="repoFilter"
              type="text"
              value={settings.repoFilter}
              onChange={(e) => onChange('repoFilter', e.target.value)}
              placeholder="V1, ragflow, my-org/"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="sinceDate" className="block text-xs font-medium text-slate-300 mb-1.5">
              From
            </label>
            <input
              id="sinceDate"
              type="date"
              value={settings.sinceDate}
              onChange={(e) => onChange('sinceDate', e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="untilDate" className="block text-xs font-medium text-slate-300 mb-1.5">
              To
            </label>
            <input
              id="untilDate"
              type="date"
              value={settings.untilDate}
              onChange={(e) => onChange('untilDate', e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div>
          <label htmlFor="branchScope" className="block text-xs font-medium text-slate-300 mb-1.5">
            Branch scope
          </label>
          <select
            id="branchScope"
            value={settings.branchScope}
            onChange={(e) => onChange('branchScope', e.target.value as BranchScope)}
            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All branches (full multi-branch history)</option>
            <option value="default">Default branch only (e.g. main)</option>
            <option value="first">First branch only (e.g. Original on V1)</option>
          </select>
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-lg bg-sky-950/30 border border-sky-800/60 cursor-pointer hover:border-sky-700 text-xs text-slate-200 transition-colors">
          <input
            type="checkbox"
            checked={settings.siphonEngines}
            onChange={(e) => onChange('siphonEngines', e.target.checked)}
            className="w-4 h-4 mt-0.5 rounded accent-sky-500 bg-slate-900 border-slate-700 shrink-0"
          />
          <div>
            <span className="font-semibold text-sky-300 block">
              Siphon full unredacted engines in single pass
            </span>
            <span className="text-slate-400 leading-relaxed block mt-0.5">
              Harvests core runtime engines verbatim (zero redaction, no snippet truncation) during commit extraction and cross-links commit SHAs.
            </span>
          </div>
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          {[
            { key: 'includePrivate' as const, label: 'Private repos' },
            { key: 'includeForks' as const, label: 'Include forks' },
            { key: 'skipOwn' as const, label: 'Skip archive commits' },
            { key: 'includeEmails' as const, label: 'Include emails' },
            { key: 'includeMine' as const, label: 'My repositories' },
            { key: 'ciLookup' as const, label: 'Check CI results' },
          ].map((item) => (
            <label
              key={item.key}
              className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300 transition-colors"
            >
              <input
                type="checkbox"
                checked={settings[item.key]}
                onChange={(e) => onChange(item.key, e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-500 bg-slate-900 border-slate-700"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        {/* Dual-LLM Review Section */}
        <details open className="pt-4 border-t border-slate-800 text-xs text-slate-300 group">
          <summary className="cursor-pointer font-semibold text-emerald-400 flex items-center justify-between list-none">
            <span>Dual-LLM review (Gemini 4 Carbon + NVIDIA NIM)</span>
            <ChevronDown className="w-4 h-4 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>

          <div className="space-y-4 mt-4">
            <div>
              <label htmlFor="aiStrategy" className="block text-xs font-medium text-slate-300 mb-1.5">
                Orchestration strategy
              </label>
              <select
                id="aiStrategy"
                value={settings.aiStrategy}
                onChange={(e) => handleStrategyChange(e.target.value as AiStrategy)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="consensus">
                  Consensus + Tie-Breaker (Both audit ambiguous commits; disagreements escalate)
                </option>
                <option value="specialist">
                  Specialist Split (Gemini audits feature signals; NVIDIA audits regression risk)
                </option>
                <option value="gemini_only">
                  Gemini 4 Carbon Only (High Thinking server-side audit)
                </option>
                <option value="nvidia_only">
                  NVIDIA NIM Only (Proxy relay)
                </option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.useGemini}
                  onChange={(e) => onChange('useGemini', e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>Enable Gemini 4 Carbon</span>
              </label>
              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.useLlm}
                  onChange={(e) => onChange('useLlm', e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>Enable NVIDIA NIM</span>
              </label>
            </div>

            {/* Gemini 4 Carbon + Lite Backup Server-Side Config */}
            <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-sky-400 whitespace-nowrap">Gemini 4 Carbon</span>
                <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                  High Thinking · Lite Backup
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Uses server-side <code className="font-mono text-slate-300">gemini-4-carbon</code> (<code className="font-mono text-slate-300">ThinkingLevel.HIGH</code>) with automatic fallback to <code className="font-mono text-slate-300">gemini-3.1-flash-lite</code> if primary quota or service fails.
              </p>
              <label className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.useGeminiBackup}
                  onChange={(e) => onChange('useGeminiBackup', e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>Use <code className="font-mono text-slate-200">gemini-3.1-flash-lite</code> as automatic backup</span>
              </label>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onTestGemini}
                  disabled={isTestingGemini}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {isTestingGemini && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Test Gemini connection
                </button>
                {geminiStatusText && (
                  <p className="text-xs font-mono text-slate-300 leading-relaxed break-words">
                    {geminiStatusText}
                  </p>
                )}
              </div>
            </div>

            {/* NVIDIA NIM Proxy Config */}
            <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-emerald-400 whitespace-nowrap">NVIDIA NIM</span>
                <span className="text-xs font-mono text-slate-400 whitespace-nowrap">Built-in server relay</span>
              </div>
              <div>
                <label htmlFor="nvKey" className="block text-xs font-medium text-slate-300 mb-1">
                  NVIDIA NIM token (optional if configured in server env)
                </label>
                <input
                  id="nvKey"
                  type="password"
                  value={settings.nvKey}
                  onChange={(e) => onChange('nvKey', e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="nvapi-... (from build.nvidia.com)"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="nvModel" className="block text-xs font-medium text-slate-300 mb-1">
                    Model ID
                  </label>
                  <input
                    id="nvModel"
                    type="text"
                    list="nvModels"
                    value={settings.nvModel}
                    onChange={(e) => onChange('nvModel', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                  />
                  <datalist id="nvModels">
                    <option value="nvidia/nemotron-3.5-bolt-e4b" />
                    <option value="nvidia/nemotron-3.5-lightning-30b-a3b" />
                    <option value="poolside/laguna-xs-2.1" />
                    <option value="stepfun-ai/step-5-preview" />
                    <option value="z-ai/glm-5.3-flash" />
                  </datalist>
                </div>
                <div>
                  <label htmlFor="nvEndpoint" className="block text-xs font-medium text-slate-300 mb-1">
                    Relay endpoint
                  </label>
                  <input
                    id="nvEndpoint"
                    type="text"
                    value={settings.nvEndpoint}
                    onChange={(e) => onChange('nvEndpoint', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onTestNvidia}
                  disabled={isTestingNvidia}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  {isTestingNvidia && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Test NVIDIA proxy connection
                </button>
                {nvidiaStatusText && (
                  <p className="text-xs font-mono text-slate-300 leading-relaxed break-words">
                    {nvidiaStatusText}
                  </p>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800/80">
              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.nvPrivate}
                  onChange={(e) => onChange('nvPrivate', e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>Send private repository commit messages to AI review</span>
              </label>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Every ambiguous commit across the full history is reviewed automatically. In <strong className="text-slate-200">Consensus + Tie-Breaker</strong> mode, matching verdicts upgrade to{' '}
              <span className="text-emerald-400 font-mono">high</span> confidence while disagreements escalate to Gemini 4 Carbon High Thinking.
            </p>
          </div>
        </details>

        {/* Heuristic Rules */}
        <details className="pt-4 border-t border-slate-800 text-xs text-slate-300 group">
          <summary className="cursor-pointer font-medium text-slate-300 flex items-center justify-between list-none">
            <span>Heuristic classification rules</span>
            <ChevronDown className="w-4 h-4 text-slate-400 group-open:rotate-180 transition-transform" />
          </summary>
          <div className="space-y-3 mt-3">
            <div>
              <label htmlFor="failRx" className="block text-xs font-medium text-slate-300 mb-1">
                Failure message pattern (regex)
              </label>
              <input
                id="failRx"
                type="text"
                value={settings.failRx}
                onChange={(e) => onChange('failRx', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="okRx" className="block text-xs font-medium text-slate-300 mb-1">
                Success message pattern (regex)
              </label>
              <input
                id="okRx"
                type="text"
                value={settings.okRx}
                onChange={(e) => onChange('okRx', e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Precedence: reverted later, CI failed, failure pattern, CI passed, success pattern. When CI lookup is enabled, every extracted commit is checked automatically.
            </p>
          </div>
        </details>

        <div className="pt-2 space-y-2">
          {isOffline && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-200 leading-relaxed">
              <WifiOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                You are offline. Remote GitHub/LLM calls are paused, while locally cached commits, full engines, exports, and heuristic classification remain active.
              </span>
            </div>
          )}

          {!isFetching ? (
            <>
              <button
                type="button"
                onClick={onFetch}
                disabled={!canFetch || isOffline}
                className="w-full flex items-center justify-center gap-2 text-sm font-semibold py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <DownloadCloud className="w-4 h-4" aria-hidden="true" />
                {isOffline ? 'Offline (remote pull unavailable)' : 'Pull & classify commit history'}
              </button>

              {hasLocalData && (
                <button
                  type="button"
                  onClick={onReclassifyOffline}
                  className="w-full flex items-center justify-center gap-2 text-xs font-medium py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <Cpu className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                  Re-classify loaded archive locally (no LLM)
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onStop}
              className="w-full flex items-center justify-center gap-2 text-sm font-semibold py-2.5 px-4 rounded-lg bg-rose-700 hover:bg-rose-600 text-white transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <Square className="w-4 h-4" aria-hidden="true" />
              Stop extraction
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
