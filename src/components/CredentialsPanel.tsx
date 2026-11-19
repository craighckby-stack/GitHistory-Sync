import { useState } from 'react';
import { ExternalLink, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import type { GitHubUser } from '../types/git';

interface CredentialsPanelProps {
  token: string;
  onTokenChange: (val: string) => void;
  onVerify: () => void;
  isVerifying: boolean;
  user: GitHubUser | null;
  isDemo: boolean;
  repoCountHint: string;
}

export function CredentialsPanel({
  token,
  onTokenChange,
  onVerify,
  isVerifying,
  user,
  isDemo,
  repoCountHint,
}: CredentialsPanelProps) {
  const [showToken, setShowToken] = useState(false);

  return (
    <section
      id="credentials"
      aria-labelledby="heading-credentials"
      className="bg-slate-900 border border-slate-800 rounded-xl p-5 sm:p-6 scroll-mt-20"
    >
      <div className="flex items-center justify-between gap-4 mb-4">
        <h2
          id="heading-credentials"
          className="text-base font-semibold text-white flex items-center gap-2.5"
        >
          <span className="flex items-center justify-center w-6 h-6 rounded-md bg-emerald-500/15 text-emerald-400 text-xs font-bold font-mono tabular-nums">
            1
          </span>
          GitHub credentials
        </h2>
        <a
          href="https://github.com/settings/tokens/new?scopes=repo&description=GitHistory%20Sync"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          Create token
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>

      <div className="space-y-4">
        <div>
          <label htmlFor="ghToken" className="block text-xs font-medium text-slate-300 mb-1.5">
            Personal access token (classic or fine-grained)
          </label>
          <div className="relative">
            <input
              id="ghToken"
              type={showToken ? 'text' : 'password'}
              value={token}
              onChange={(e) => onTokenChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isVerifying) {
                  e.preventDefault();
                  onVerify();
                }
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3.5 py-2 pr-10 text-sm text-white placeholder-slate-600 font-mono focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-colors"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? 'Hide token' : 'Show token'}
              className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-r-lg"
            >
              {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Needs the <code className="text-slate-300 bg-slate-800 px-1 py-0.5 rounded font-mono">repo</code> scope to read private repositories and push archives. Held in memory only.
          </p>
        </div>

        <button
          type="button"
          onClick={onVerify}
          disabled={isVerifying}
          className="w-full flex items-center justify-center gap-2 text-sm font-semibold py-2.5 px-4 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          {isVerifying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400" aria-hidden="true" />
              Verifying account...
            </>
          ) : (
            <>
              <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              Verify and load account
            </>
          )}
        </button>

        {user && (
          <div className="pt-4 border-t border-slate-800 flex items-center gap-3">
            {user.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={`${user.login} avatar`}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full border border-slate-700 object-cover shrink-0"
              />
            ) : (
              <div
                aria-hidden="true"
                className="w-10 h-10 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-mono font-semibold text-emerald-400 shrink-0"
              >
                {user.login.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate">
                {user.name || user.login} · <span className="font-mono text-emerald-400">@{user.login}</span>
              </p>
              <p className="text-xs text-slate-400 truncate">
                {isDemo ? 'Demo workspace active' : 'Live GitHub session'} · {repoCountHint}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
