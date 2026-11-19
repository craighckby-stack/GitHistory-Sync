import { Play } from 'lucide-react';

interface TopBarProps {
  connectedLogin: string | null;
  isDemo: boolean;
  isFetching: boolean;
  onLoadDemo: () => void;
}

export function TopBar({ connectedLogin, isDemo, isFetching, onLoadDemo }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur-md">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        <a
          href="#top"
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-md"
        >
          GitHistory Sync
        </a>

        <nav
          aria-label="Workspace sections"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
        >
          <a
            href="#credentials"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Credentials
          </a>
          <a
            href="#extraction"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Extraction
          </a>
          <a
            href="#destination"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Destination
          </a>
          <a
            href="#archive"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Archive
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onLoadDemo}
            disabled={isFetching}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {connectedLogin && isDemo ? 'Reload Demo' : 'Load Demo'}
          </button>
        </div>
      </div>
    </header>
  );
}
