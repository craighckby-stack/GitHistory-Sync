import { Loader2, UploadCloud } from 'lucide-react';
import type { ArchiveFormat, DestinationSettings } from '../types/git';

interface DestinationPanelProps {
  settings: DestinationSettings;
  onChange: <K extends keyof DestinationSettings>(key: K, value: DestinationSettings[K]) => void;
  canPush: boolean;
  isPushing: boolean;
  onPush: () => void;
}

export function DestinationPanel({
  settings,
  onChange,
  canPush,
  isPushing,
  onPush,
}: DestinationPanelProps) {
  return (
    <section
      id="destination"
      aria-labelledby="heading-destination"
      className="bg-slate-900 border border-slate-800 rounded-xl p-5 sm:p-6 scroll-mt-20"
    >
      <h2
        id="heading-destination"
        className="text-base font-semibold text-white flex items-center gap-2.5 mb-5"
      >
        <span className="flex items-center justify-center w-6 h-6 rounded-md bg-emerald-500/15 text-emerald-400 text-xs font-bold font-mono tabular-nums">
          3
        </span>
        Destination repository
      </h2>

      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="targetRepo" className="block text-xs font-medium text-slate-300 mb-1.5">
              Repository
            </label>
            <input
              id="targetRepo"
              type="text"
              value={settings.targetRepo}
              onChange={(e) => onChange('targetRepo', e.target.value)}
              placeholder="owner/repo"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="targetBranch" className="block text-xs font-medium text-slate-300 mb-1.5">
              Branch
            </label>
            <input
              id="targetBranch"
              type="text"
              value={settings.targetBranch}
              onChange={(e) => onChange('targetBranch', e.target.value)}
              placeholder="main"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="targetPath" className="block text-xs font-medium text-slate-300 mb-1.5">
              Base file path
            </label>
            <input
              id="targetPath"
              type="text"
              value={settings.targetPath}
              onChange={(e) => onChange('targetPath', e.target.value)}
              placeholder="memory/commit-history.json"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 text-sm font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label htmlFor="fileFormat" className="block text-xs font-medium text-slate-300 mb-1.5">
              Format
            </label>
            <select
              id="fileFormat"
              value={settings.fileFormat}
              onChange={(e) => onChange('fileFormat', e.target.value as ArchiveFormat)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="json">JSON (.json)</option>
              <option value="markdown">Markdown (.md)</option>
              <option value="csv">CSV (.csv)</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer hover:border-slate-700 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={settings.autoCreateRepo}
            onChange={(e) => onChange('autoCreateRepo', e.target.checked)}
            className="w-4 h-4 rounded accent-emerald-500"
          />
          <span>Create a private repo if it does not exist</span>
        </label>

        <button
          type="button"
          onClick={onPush}
          disabled={!canPush || isPushing}
          className="w-full flex items-center justify-center gap-2 text-sm font-semibold py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          {isPushing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              Pushing archives...
            </>
          ) : (
            <>
              <UploadCloud className="w-4 h-4" aria-hidden="true" />
              Push archive files to GitHub
            </>
          )}
        </button>
      </div>
    </section>
  );
}
