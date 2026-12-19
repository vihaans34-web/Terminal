import React, { useMemo, useState } from 'react';
import { sanitizeUnixName } from '../data/virtualSystems';
import { UserProfile } from '../types/terminal';
import { GoogleSignInButton } from './GoogleSignInButton';

interface LoginScreenProps {
  savedProfiles: UserProfile[];
  initialUsername?: string;
  initialHostname?: string;
  onLogin: (username: string, hostname: string) => void;
  onGoogleLogin: (preferredUsername: string, preferredHostname: string) => void;
  onMountLocalDrive: (files: FileList, preferredUsername: string, preferredHostname: string) => void;
  googleConnecting?: boolean;
  googleError?: string | null;
  onRemoveProfile: (username: string, hostname: string) => void;
}

function detectSuggestedComputerName(): string {
  if (typeof navigator === 'undefined') return 'computer';
  const ua = `${navigator.platform || ''} ${navigator.userAgent || ''}`.toLowerCase();
  if (ua.includes('mac')) return 'macbook';
  if (ua.includes('cros') || ua.includes('chromebook')) return 'chromebook';
  if (ua.includes('win')) return 'windows-pc';
  if (ua.includes('linux')) return 'linux-pc';
  return 'computer';
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  savedProfiles,
  initialUsername = '',
  initialHostname,
  onLogin,
  onGoogleLogin,
  onMountLocalDrive,
  googleConnecting = false,
  googleError = null,
  onRemoveProfile,
}) => {
  const defaultComputer = useMemo(
    () => initialHostname || detectSuggestedComputerName(),
    [initialHostname]
  );
  const [nameInput, setNameInput] = useState(initialUsername);
  const [computerInput, setComputerInput] = useState(defaultComputer);
  const [error, setError] = useState('');
  const folderInputRef = React.useRef<HTMLInputElement>(null);

  const previewUser = nameInput.trim() ? sanitizeUnixName(nameInput, 'user') : 'yourname';
  const previewHost = computerInput.trim()
    ? sanitizeUnixName(computerInput, 'computer')
    : 'computer';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) {
      setError('Enter your name to sign in.');
      return;
    }
    if (!computerInput.trim()) {
      setError('Enter your computer name.');
      return;
    }
    const cleanUser = sanitizeUnixName(nameInput, '');
    const cleanHost = sanitizeUnixName(computerInput, '');
    if (!cleanUser) {
      setError('Name must contain letters or numbers.');
      return;
    }
    if (!cleanHost) {
      setError('Computer name must contain letters or numbers.');
      return;
    }
    setError('');
    onLogin(cleanUser, cleanHost);
  };

  return (
    <main className="min-h-screen w-screen bg-[#0A0D12] text-slate-200 flex items-center justify-center p-6">
      <section className="w-full max-w-md bg-[#0F131A] border border-slate-800/90 rounded-xl p-8">
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Terminal
          </h1>
          <p className="text-sm text-slate-400">
            Sign in with your name and computer to start a new zsh session.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <div className="space-y-2">
            <label htmlFor="login-username" className="block text-xs font-medium text-slate-300">
              Your name
            </label>
            <input
              id="login-username"
              type="text"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. alex"
              autoFocus
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full px-3.5 py-2.5 bg-[#0A0D12] border border-slate-800 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500/70 transition-colors"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="login-hostname" className="block text-xs font-medium text-slate-300">
              Computer name
            </label>
            <input
              id="login-hostname"
              type="text"
              value={computerInput}
              onChange={(e) => {
                setComputerInput(e.target.value);
                if (error) setError('');
              }}
              placeholder="e.g. macbook"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full px-3.5 py-2.5 bg-[#0A0D12] border border-slate-800 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500/70 transition-colors"
            />
          </div>

          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-4 text-xs">
            <span className="text-slate-500 whitespace-nowrap shrink-0">Prompt</span>
            <div className="font-mono text-[13px] truncate">
              <span className="text-emerald-400 font-semibold">{previewUser}</span>
              <span className="text-slate-400">@</span>
              <span className="text-sky-400 font-semibold">{previewHost}</span>
              <span className="text-slate-300"> </span>
              <span className="text-indigo-300 font-semibold">~</span>
              <span className="text-slate-400 font-semibold"> %</span>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="w-full py-2.5 px-4 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Start Session
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-800/80 space-y-3">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-300">
              Google Drive
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Connect Google Drive to mount your Drive folders at{' '}
              <code className="font-mono text-sky-300">~/drive</code> and view them with{' '}
              <code className="font-mono text-slate-200">ls</code> and{' '}
              <code className="font-mono text-slate-200">ls -al</code>.
            </p>
          </div>

          {googleError && (
            <p role="alert" className="text-xs text-rose-400">
              {googleError}
            </p>
          )}

          <GoogleSignInButton
            onClick={() => onGoogleLogin(nameInput, computerInput)}
            loading={googleConnecting}
            label="Sign in with Google"
          />

          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="w-full py-2 px-4 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-300 hover:text-slate-100 transition-colors cursor-pointer"
          >
            Mount Local / Synced Drive Folder
          </button>
          <input
            ref={folderInputRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) {
                onMountLocalDrive(files, nameInput, computerInput);
              }
              e.target.value = '';
            }}
          />
        </div>

        {savedProfiles.length > 0 && (
          <div className="mt-6 pt-5 border-t border-slate-800/80">
            <div className="text-xs font-medium text-slate-400 mb-3">
              Recent sessions
            </div>
            <div className="divide-y divide-slate-800/70">
              {savedProfiles.map((p) => (
                <div
                  key={`${p.username}@${p.hostname}`}
                  className="flex items-center justify-between py-2 gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onLogin(p.username, p.hostname)}
                    className="flex-1 text-left font-mono text-xs text-slate-300 hover:text-slate-100 transition-colors truncate cursor-pointer"
                  >
                    <span className="text-emerald-400 font-medium">{p.username}</span>
                    <span className="text-slate-500">@</span>
                    <span className="text-sky-400 font-medium">{p.hostname}</span>
                    <span className="text-slate-500"> ~ %</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveProfile(p.username, p.hostname)}
                    aria-label={`Remove ${p.username}@${p.hostname}`}
                    className="text-xs text-slate-500 hover:text-rose-400 px-1.5 py-0.5 transition-colors shrink-0 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
};
