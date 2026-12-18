import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { LiveSshSessionRequest } from '../types/terminal';

type SshPhase =
  | 'connecting'
  | 'verifying'
  | 'authenticating'
  | 'connected'
  | 'closed'
  | 'error';

interface HostKeyPromptState {
  host: string;
  ip: string;
  port: number;
  fingerprint: string;
}

interface AuthPromptItem {
  prompt: string;
  echo: boolean;
}

interface AuthRequestState {
  mode: 'password' | 'keyboard-interactive';
  prompt?: string;
  instructions?: string;
  prompts?: AuthPromptItem[];
}

interface LiveSshViewportProps {
  session: LiveSshSessionRequest;
  onSaveKnownHost: (host: string, ip: string, fingerprint: string) => void;
  onFallbackToSimulated: () => void;
  onClose: (summaryMessage?: string) => void;
}

export const LiveSshViewport: React.FC<LiveSshViewportProps> = ({
  session,
  onSaveKnownHost,
  onFallbackToSimulated,
  onClose,
}) => {
  const [phase, setPhase] = useState<SshPhase>('connecting');
  const [statusMessage, setStatusMessage] = useState<string>(
    `Connecting to ${session.host}:${session.port}...`
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyPromptState | null>(null);
  const [authRequest, setAuthRequest] = useState<AuthRequestState | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [kbAnswers, setKbAnswers] = useState<string[]>([]);

  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const onSaveKnownHostRef = useRef(onSaveKnownHost);
  onSaveKnownHostRef.current = onSaveKnownHost;

  useEffect(() => {
    if (authRequest) {
      passwordInputRef.current?.focus();
    }
  }, [authRequest]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13.5,
      lineHeight: 1.35,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      theme: {
        background: '#0A0D12',
        foreground: '#e2e8f0',
        cursor: '#34d399',
        selectionBackground: 'rgba(56, 189, 248, 0.25)',
        black: '#0f172a',
        red: '#fb7185',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#38bdf8',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e2e8f0',
        brightBlack: '#64748b',
        brightRed: '#fda4af',
        brightGreen: '#6ee7b7',
        brightYellow: '#fde68a',
        brightBlue: '#7dd3fc',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#f8fafc',
      },
      scrollback: 5000,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    term.writeln(
      `\x1b[90mOpening live SSH proxy to ${session.username}@${session.host}:${session.port}...\x1b[0m`
    );

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/ssh/ws`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    let hadOpen = false;
    let receivedCleanExit = false;

    ws.onopen = () => {
      hadOpen = true;
      fitAddon.fit();
      ws.send(
        JSON.stringify({
          type: 'connect',
          host: session.host,
          port: session.port,
          username: session.username,
          privateKey: session.privateKey,
          remoteCommand: session.remoteCommand,
          knownFingerprints: session.knownFingerprints,
          cols: term.cols,
          rows: term.rows,
        })
      );
    };

    ws.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'status') {
        const nextPhase = msg.phase as SshPhase;
        setPhase(nextPhase);
        if (typeof msg.message === 'string') {
          setStatusMessage(msg.message);
        }
        if (nextPhase === 'connected') {
          setHostKeyPrompt(null);
          setAuthRequest(null);
          setErrorMessage(null);
          term.focus();
        }
      } else if (msg.type === 'hostkey') {
        setPhase('verifying');
        setHostKeyPrompt({
          host: String(msg.host || session.host),
          ip: String(msg.ip || ''),
          port: Number(msg.port || session.port),
          fingerprint: String(msg.fingerprint || ''),
        });
      } else if (msg.type === 'hostkey_verified') {
        onSaveKnownHostRef.current(
          String(msg.host || session.host),
          String(msg.ip || ''),
          String(msg.fingerprint || '')
        );
      } else if (msg.type === 'auth_request') {
        setPhase('authenticating');
        const mode = msg.mode === 'keyboard-interactive' ? 'keyboard-interactive' : 'password';
        const prompts = Array.isArray(msg.prompts)
          ? (msg.prompts as AuthPromptItem[])
          : undefined;
        setPasswordInput('');
        setKbAnswers(prompts ? prompts.map(() => '') : []);
        setAuthRequest({
          mode,
          prompt: typeof msg.prompt === 'string' ? msg.prompt : undefined,
          instructions: typeof msg.instructions === 'string' ? msg.instructions : undefined,
          prompts,
        });
      } else if (msg.type === 'data' && typeof msg.data === 'string') {
        term.write(msg.data);
      } else if (msg.type === 'exit') {
        receivedCleanExit = true;
        setPhase('closed');
        setStatusMessage(`Connection to ${session.host} closed.`);
        term.writeln(`\r\n\x1b[90mConnection to ${session.host} closed.\x1b[0m`);
      } else if (msg.type === 'error') {
        const message =
          typeof msg.message === 'string' ? msg.message : 'SSH connection failed.';
        setPhase('error');
        setErrorMessage(message);
        setHostKeyPrompt(null);
        setAuthRequest(null);
        term.writeln(`\r\n\x1b[31m${message}\x1b[0m`);
      }
    };

    ws.onerror = () => {
      if (!hadOpen) {
        const msg =
          'Unable to reach the SSH WebSocket backend (/api/ssh/ws). Ensure the Node server is running.';
        setPhase('error');
        setErrorMessage(msg);
        term.writeln(`\r\n\x1b[31m${msg}\x1b[0m`);
      }
    };

    ws.onclose = () => {
      setHostKeyPrompt(null);
      setAuthRequest(null);
      if (!receivedCleanExit) {
        setPhase((prev) => {
          if (prev === 'error' || prev === 'closed') return prev;
          if (!hadOpen) {
            setErrorMessage(
              'SSH WebSocket backend unavailable. Use Simulated VM or start the Node server.'
            );
            return 'error';
          }
          setStatusMessage(`Connection to ${session.host} closed.`);
          return 'closed';
        });
      }
    };

    const dataDisp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'data', data }));
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (!fitAddonRef.current || !termRef.current) return;
      fitAddonRef.current.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'resize',
            cols: termRef.current.cols,
            rows: termRef.current.rows,
          })
        );
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      dataDisp.dispose();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.send(JSON.stringify({ type: 'disconnect' }));
        } catch {
          // Ignore send errors on teardown
        }
        ws.close();
      }
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
      wsRef.current = null;
    };
  }, [session.id]);

  const handleHostKeyDecision = (accepted: boolean) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    setHostKeyPrompt(null);
    if (!accepted) {
      setPhase('error');
      setErrorMessage('Host key verification failed.');
      termRef.current?.writeln('\r\n\x1b[31mHost key verification failed.\x1b[0m');
    } else {
      termRef.current?.writeln(
        `\x1b[33mWarning: Permanently added '${hostKeyPrompt?.host}' to known hosts.\x1b[0m`
      );
    }
    ws.send(JSON.stringify({ type: 'hostkey_reply', accepted }));
  };

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !authRequest) return;
    const req = authRequest;
    setAuthRequest(null);
    if (req.mode === 'keyboard-interactive') {
      const answers = kbAnswers.slice();
      setKbAnswers([]);
      ws.send(JSON.stringify({ type: 'auth_reply', responses: answers }));
    } else {
      const pwd = passwordInput;
      setPasswordInput('');
      ws.send(JSON.stringify({ type: 'auth_reply', password: pwd }));
    }
  };

  const handleAuthCancel = () => {
    const ws = wsRef.current;
    setAuthRequest(null);
    setPasswordInput('');
    setKbAnswers([]);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'auth_reply', cancelled: true }));
    }
  };

  const handleDisconnect = () => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'disconnect' }));
      ws.close();
    }
    onClose(`Connection to ${session.host} closed.`);
  };

  const statusTone =
    phase === 'connected'
      ? 'text-emerald-400'
      : phase === 'error'
      ? 'text-rose-400'
      : phase === 'closed'
      ? 'text-slate-400'
      : 'text-amber-300';

  const phaseLabel =
    phase === 'connected'
      ? 'Connected'
      : phase === 'verifying'
      ? 'Verify Host Key'
      : phase === 'authenticating'
      ? 'Authenticating'
      : phase === 'closed'
      ? 'Closed'
      : phase === 'error'
      ? 'Connection Error'
      : 'Connecting';

  return (
    <div className="flex flex-1 flex-col min-h-0 bg-[#0A0D12] font-mono">
      {/* Live SSH Bar */}
      <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#111620] border-b border-slate-800 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-slate-200 font-semibold whitespace-nowrap shrink-0">
            Live SSH
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-sky-300 truncate">
            {session.username}@{session.host}:{session.port}
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className={`${statusTone} whitespace-nowrap shrink-0`}>{phaseLabel}</span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {(phase === 'error' || phase === 'closed') && (
            <button
              type="button"
              onClick={onFallbackToSimulated}
              className="px-2.5 py-1 rounded border border-slate-700 bg-[#181F2B] text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Use Simulated VM
            </button>
          )}
          <button
            type="button"
            onClick={handleDisconnect}
            className="px-2.5 py-1 rounded border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {phase === 'connected' ? 'Disconnect' : 'Return to Shell'}
          </button>
        </div>
      </div>

      {/* Host Key Verification Prompt */}
      {hostKeyPrompt && (
        <div className="px-4 py-3 bg-[#121824] border-b border-slate-800 text-xs space-y-2 shrink-0">
          <div className="text-slate-200">
            The authenticity of host &apos;{hostKeyPrompt.host}&apos; ({hostKeyPrompt.ip || 'resolved'}) cannot be established.
          </div>
          <div className="text-amber-300 tabular-nums break-all">
            Key fingerprint is {hostKeyPrompt.fingerprint}.
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleHostKeyDecision(true)}
              autoFocus
              className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition-colors cursor-pointer"
            >
              Trust Host &amp; Continue
            </button>
            <button
              type="button"
              onClick={() => handleHostKeyDecision(false)}
              className="px-3 py-1.5 rounded border border-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              Reject
            </button>
          </div>
        </div>
      )}

      {/* Password / Keyboard-Interactive Auth Prompt */}
      {authRequest && (
        <form
          onSubmit={handleAuthSubmit}
          className="px-4 py-3 bg-[#121824] border-b border-slate-800 text-xs space-y-2 shrink-0"
        >
          {authRequest.instructions && (
            <div className="text-slate-300 whitespace-pre-wrap">{authRequest.instructions}</div>
          )}

          {authRequest.mode === 'keyboard-interactive' && authRequest.prompts ? (
            <div className="space-y-2">
              {authRequest.prompts.map((p, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <label className="text-amber-300 shrink-0">{p.prompt}</label>
                  <input
                    ref={idx === 0 ? passwordInputRef : undefined}
                    type={p.echo ? 'text' : 'password'}
                    value={kbAnswers[idx] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setKbAnswers((prev) => {
                        const next = prev.slice();
                        next[idx] = val;
                        return next;
                      });
                    }}
                    autoComplete="off"
                    className="flex-1 max-w-sm px-2.5 py-1 rounded bg-[#0A0D12] border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <label className="text-amber-300 shrink-0">
                {authRequest.prompt || `${session.username}@${session.host}'s password:`}
              </label>
              <input
                ref={passwordInputRef}
                type="password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoComplete="off"
                className="flex-1 max-w-sm px-2.5 py-1 rounded bg-[#0A0D12] border border-slate-700 text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="submit"
              className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium transition-colors cursor-pointer"
            >
              Authenticate
            </button>
            <button
              type="button"
              onClick={handleAuthCancel}
              className="px-3 py-1 rounded border border-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Connection Error Banner */}
      {errorMessage && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-rose-950/30 border-b border-rose-900/50 text-xs shrink-0">
          <div className="text-rose-300 min-w-0">{errorMessage}</div>
          <div className="text-slate-400 shrink-0">
            Status: {statusMessage}
          </div>
        </div>
      )}

      {/* Live xterm.js PTY Container */}
      <div
        ref={containerRef}
        onClick={() => termRef.current?.focus()}
        className="flex-1 min-h-0 p-3 bg-[#0A0D12] overflow-hidden"
      />
    </div>
  );
};
