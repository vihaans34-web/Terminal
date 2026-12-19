/// <reference types="node" />
import 'dotenv/config';
import { createHash } from 'crypto';
import dns from 'dns/promises';
import express from 'express';
import http from 'http';
import { isIP } from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { Client } from 'ssh2';
import type {
  AuthenticationType,
  ClientChannel,
  ConnectConfig,
  PublicKeyAuthMethod,
} from 'ssh2';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOW_PRIVATE_SSH = process.env.ALLOW_PRIVATE_SSH === 'true';
const MAX_CONCURRENT_SSH = 30;
const HANDSHAKE_TIMEOUT_MS = 60000;

let activeSshSessions = 0;

interface ConnectPayload {
  type: 'connect';
  host: string;
  port?: number;
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  cols?: number;
  rows?: number;
  remoteCommand?: string;
  knownFingerprints?: string[];
}

interface HostKeyReplyPayload {
  type: 'hostkey_reply';
  accepted: boolean;
}

interface AuthReplyPayload {
  type: 'auth_reply';
  cancelled?: boolean;
  password?: string;
  responses?: string[];
}

interface DataPayload {
  type: 'data';
  data: string;
}

interface ResizePayload {
  type: 'resize';
  cols: number;
  rows: number;
}

interface DisconnectPayload {
  type: 'disconnect';
}

type ClientWsMessage =
  | ConnectPayload
  | HostKeyReplyPayload
  | AuthReplyPayload
  | DataPayload
  | ResizePayload
  | DisconnectPayload;

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // Private 172.16.0.0/12
  if (a === 192 && b === 168) return true; // Private 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 0) return true; // IETF protocol 192.0.0.0/24
  if (a >= 224) return true; // Multicast & reserved 224.0.0.0+
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const kind = isIP(normalized);
  if (kind === 4) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (kind === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
    }
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    if (normalized.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

async function resolveAndValidateTarget(
  rawHost: string,
  rawPort: number | undefined
): Promise<{ host: string; resolvedIp: string; port: number; family: 4 | 6 }> {
  const host = typeof rawHost === 'string' ? rawHost.trim() : '';
  if (!host || host.length > 253 || !/^[a-zA-Z0-9._:\-[\]]+$/.test(host)) {
    throw new Error('Invalid SSH hostname.');
  }

  const cleanHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const lower = cleanHost.toLowerCase();
  if (
    !ALLOW_PRIVATE_SSH &&
    (lower === 'localhost' ||
      lower.endsWith('.localhost') ||
      lower.endsWith('.local') ||
      lower.endsWith('.internal'))
  ) {
    throw new Error(
      `Direct backend SSH to internal/local hostname "${cleanHost}" is restricted. Local/private targets run on the built-in simulated VM unless ALLOW_PRIVATE_SSH=true locally.`
    );
  }

  const port = rawPort === undefined ? 22 : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid SSH port (must be 1–65535).');
  }

  if (isIP(cleanHost)) {
    if (!ALLOW_PRIVATE_SSH && isPrivateOrReservedIp(cleanHost)) {
      throw new Error(
        `Direct backend SSH to private/loopback IP "${cleanHost}" is restricted in cloud environments.`
      );
    }
    return {
      host: cleanHost,
      resolvedIp: cleanHost,
      port,
      family: isIP(cleanHost) === 6 ? 6 : 4,
    };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(cleanHost, { all: true });
  } catch {
    throw new Error(`ssh: Could not resolve hostname ${cleanHost}: Name or service not known`);
  }

  if (!records || records.length === 0) {
    throw new Error(`ssh: Could not resolve hostname ${cleanHost}: Name or service not known`);
  }

  if (!ALLOW_PRIVATE_SSH) {
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new Error(
          `Direct backend SSH to "${cleanHost}" (${rec.address}) is blocked because it resolves to a private or reserved address.`
        );
      }
    }
  }

  const preferred = records.find((r) => r.family === 4) || records[0];
  return {
    host: cleanHost,
    resolvedIp: preferred.address,
    port,
    family: preferred.family === 6 ? 6 : 4,
  };
}

function sendWs(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function formatSha256Fingerprint(keyBuf: Buffer): string {
  const b64 = createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '');
  return `SHA256:${b64}`;
}

function clampDim(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(num)));
}

function isSameOriginUpgrade(req: http.IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader) return true;
  try {
    const originUrl = new URL(originHeader);
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost || req.headers.host;
    if (!rawHost) return false;
    const allowedHosts = rawHost
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    return allowedHosts.includes(originUrl.host.toLowerCase());
  } catch {
    return false;
  }
}

function attachSshWebSocketServer(server: http.Server) {
  const wss = new WebSocketServer({ server, path: '/api/ssh/ws' });

  wss.on('connection', (ws, req) => {
    if (!isSameOriginUpgrade(req)) {
      sendWs(ws, { type: 'error', code: 'FORBIDDEN_ORIGIN', message: 'Cross-origin WebSocket rejected.' });
      ws.close(1008, 'Origin mismatch');
      return;
    }

    let sshClient: Client | null = null;
    let activeStream: ClientChannel | null = null;
    let countedSession = false;
    let closed = false;
    let currentCols = 80;
    let currentRows = 24;

    let pendingHostKeyVerify: ((accepted: boolean) => void) | null = null;
    let pendingAuthResolver: ((reply: AuthReplyPayload) => void) | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (pendingHostKeyVerify) {
        const fn = pendingHostKeyVerify;
        pendingHostKeyVerify = null;
        fn(false);
      }
      if (pendingAuthResolver) {
        const fn = pendingAuthResolver;
        pendingAuthResolver = null;
        fn({ type: 'auth_reply', cancelled: true });
      }
      if (activeStream) {
        try {
          activeStream.close();
        } catch {
          // Ignore stream close errors
        }
        activeStream = null;
      }
      if (sshClient) {
        try {
          sshClient.end();
        } catch {
          // Ignore client close errors
        }
        sshClient = null;
      }
      if (countedSession) {
        countedSession = false;
        activeSshSessions = Math.max(0, activeSshSessions - 1);
      }
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    const requestAuthFromClient = (reqPayload: Record<string, unknown>): Promise<AuthReplyPayload> => {
      return new Promise((resolve) => {
        pendingAuthResolver = resolve;
        sendWs(ws, { type: 'auth_request', ...reqPayload });
      });
    };

    const startSshConnection = async (cfg: ConnectPayload) => {
      if (sshClient) {
        sendWs(ws, { type: 'error', message: 'An SSH connection is already active on this socket.' });
        return;
      }
      if (activeSshSessions >= MAX_CONCURRENT_SSH) {
        sendWs(ws, { type: 'error', message: 'Too many active SSH proxy sessions. Try again shortly.' });
        ws.close(1013, 'Server busy');
        return;
      }

      const username = typeof cfg.username === 'string' ? cfg.username.trim() : '';
      if (!username || username.length > 128 || /[\r\n\0]/.test(username)) {
        sendWs(ws, { type: 'error', message: 'Invalid SSH username.' });
        ws.close(1008, 'Invalid username');
        return;
      }

      currentCols = clampDim(cfg.cols, 80, 20, 400);
      currentRows = clampDim(cfg.rows, 24, 5, 200);

      let target: { host: string; resolvedIp: string; port: number; family: 4 | 6 };
      try {
        target = await resolveAndValidateTarget(cfg.host, cfg.port);
      } catch (err) {
        sendWs(ws, {
          type: 'error',
          code: 'TARGET_BLOCKED',
          message: err instanceof Error ? err.message : 'Unable to resolve SSH host.',
        });
        ws.close(1008, 'Target validation failed');
        return;
      }

      if (closed || ws.readyState !== ws.OPEN) return;

      activeSshSessions += 1;
      countedSession = true;

      sendWs(ws, {
        type: 'status',
        phase: 'connecting',
        message: `Connecting to ${target.host} (${target.resolvedIp}) port ${target.port}...`,
      });

      const knownFingerprints = Array.isArray(cfg.knownFingerprints)
        ? cfg.knownFingerprints.filter((f): f is string => typeof f === 'string')
        : [];

      const client = new Client();
      sshClient = client;

      let triedPublicKey = false;
      let triedInitialPassword = false;
      let passwordAttempts = 0;
      let keyboardAttempts = 0;
      let authAborted = false;

      const privateKey =
        typeof cfg.privateKey === 'string' && cfg.privateKey.trim().length > 0
          ? cfg.privateKey
          : undefined;
      const passphrase = typeof cfg.passphrase === 'string' ? cfg.passphrase : undefined;
      const initialPassword = typeof cfg.password === 'string' ? cfg.password : undefined;

      client.on('keyboard-interactive', (_name, instructions, _lang, prompts, finish) => {
        if (closed || authAborted) {
          finish([]);
          return;
        }
        sendWs(ws, { type: 'status', phase: 'authenticating' });
        void requestAuthFromClient({
          mode: 'keyboard-interactive',
          instructions: instructions || '',
          prompts: prompts.map((p) => ({ prompt: p.prompt, echo: Boolean(p.echo) })),
        }).then((reply) => {
          if (reply.cancelled) {
            authAborted = true;
            finish([]);
            return;
          }
          if (Array.isArray(reply.responses)) {
            finish(reply.responses);
          } else if (typeof reply.password === 'string') {
            finish(prompts.map(() => reply.password as string));
          } else {
            finish(prompts.map(() => ''));
          }
        });
      });

      client.on('ready', () => {
        if (closed) return;
        sendWs(ws, {
          type: 'status',
          phase: 'connected',
          message: `Connected to ${username}@${target.host}`,
        });

        const remoteCmd =
          typeof cfg.remoteCommand === 'string' && cfg.remoteCommand.trim().length > 0
            ? cfg.remoteCommand.trim()
            : null;

        if (remoteCmd) {
          client.exec(remoteCmd, { pty: { term: 'xterm-256color', cols: currentCols, rows: currentRows } }, (err, stream) => {
            if (err) {
              sendWs(ws, { type: 'error', message: err.message });
              cleanup();
              ws.close();
              return;
            }
            activeStream = stream;
            stream.on('data', (chunk: Buffer) => {
              sendWs(ws, { type: 'data', data: chunk.toString('utf8') });
            });
            stream.stderr.on('data', (chunk: Buffer) => {
              sendWs(ws, { type: 'data', data: chunk.toString('utf8') });
            });
            stream.on('close', (code?: number, signal?: string) => {
              sendWs(ws, { type: 'exit', code, signal });
              cleanup();
              ws.close(1000, 'Remote command finished');
            });
          });
          return;
        }

        client.shell(
          { term: 'xterm-256color', cols: currentCols, rows: currentRows },
          (err, stream) => {
            if (err) {
              sendWs(ws, { type: 'error', message: err.message });
              cleanup();
              ws.close();
              return;
            }
            activeStream = stream;
            stream.on('data', (chunk: Buffer) => {
              sendWs(ws, { type: 'data', data: chunk.toString('utf8') });
            });
            stream.stderr.on('data', (chunk: Buffer) => {
              sendWs(ws, { type: 'data', data: chunk.toString('utf8') });
            });
            stream.on('close', (code?: number, signal?: string) => {
              sendWs(ws, { type: 'exit', code, signal });
              cleanup();
              ws.close(1000, 'Shell exited');
            });
          }
        );
      });

      client.on('error', (err: Error & { level?: string; code?: string }) => {
        if (closed) return;
        const errCode = err.code || err.level || 'SSH_ERROR';
        let friendly = err.message;
        if (err.code === 'ETIMEDOUT' || err.code === 'ENETUNREACH' || err.code === 'ECONNREFUSED') {
          friendly = `Network connection to ${target.host}:${target.port} failed (${err.code}). ${err.message}`;
        } else if (err.level === 'client-authentication') {
          friendly = `Permission denied (${err.message}).`;
        }
        sendWs(ws, { type: 'error', code: errCode, message: friendly });
        cleanup();
        ws.close();
      });

      client.on('close', () => {
        if (!closed) {
          sendWs(ws, { type: 'status', phase: 'closed', message: `Connection to ${target.host} closed.` });
          cleanup();
          ws.close();
        }
      });

      const connectConfig: ConnectConfig = {
        host: target.resolvedIp,
        port: target.port,
        username,
        forceIPv4: target.family === 4,
        forceIPv6: target.family === 6,
        tryKeyboard: true,
        readyTimeout: HANDSHAKE_TIMEOUT_MS,
        keepaliveInterval: 15000,
        keepaliveCountMax: 4,
        hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
          const fingerprint = formatSha256Fingerprint(key);
          if (knownFingerprints.includes(fingerprint)) {
            verify(true);
            return;
          }
          sendWs(ws, { type: 'status', phase: 'verifying' });
          pendingHostKeyVerify = (accepted: boolean) => {
            if (accepted) {
              sendWs(ws, {
                type: 'hostkey_verified',
                host: target.host,
                ip: target.resolvedIp,
                port: target.port,
                fingerprint,
              });
            }
            verify(accepted);
          };
          sendWs(ws, {
            type: 'hostkey',
            host: target.host,
            ip: target.resolvedIp,
            port: target.port,
            fingerprint,
          });
        },
        authHandler: (methodsLeft, _partialSuccess, callback) => {
          const abortAuth = () => {
            (callback as unknown as (val: false) => void)(false);
          };

          if (closed || authAborted) {
            abortAuth();
            return;
          }

          if (methodsLeft === null) {
            if (privateKey && !triedPublicKey) {
              triedPublicKey = true;
              const pubMethod: PublicKeyAuthMethod = {
                type: 'publickey',
                username,
                key: privateKey,
                ...(passphrase ? { passphrase } : {}),
              };
              callback(pubMethod);
              return;
            }
            callback({ type: 'none', username });
            return;
          }

          if (privateKey && !triedPublicKey && methodsLeft.includes('publickey')) {
            triedPublicKey = true;
            const pubMethod: PublicKeyAuthMethod = {
              type: 'publickey',
              username,
              key: privateKey,
              ...(passphrase ? { passphrase } : {}),
            };
            callback(pubMethod);
            return;
          }

          if (initialPassword !== undefined && !triedInitialPassword && methodsLeft.includes('password')) {
            triedInitialPassword = true;
            passwordAttempts += 1;
            callback({ type: 'password', username, password: initialPassword });
            return;
          }

          if (methodsLeft.includes('password') && passwordAttempts < 3) {
            passwordAttempts += 1;
            sendWs(ws, { type: 'status', phase: 'authenticating' });
            void requestAuthFromClient({
              mode: 'password',
              prompt: `${username}@${target.host}'s password: `,
              attempt: passwordAttempts,
            }).then((reply) => {
              if (closed || reply.cancelled || typeof reply.password !== 'string') {
                authAborted = true;
                abortAuth();
                return;
              }
              callback({ type: 'password', username, password: reply.password });
            });
            return;
          }

          if (methodsLeft.includes('keyboard-interactive') && keyboardAttempts < 3) {
            keyboardAttempts += 1;
            callback('keyboard-interactive' as AuthenticationType);
            return;
          }

          abortAuth();
        },
      };

      try {
        client.connect(connectConfig);
      } catch (err) {
        sendWs(ws, {
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to initiate SSH connection.',
        });
        cleanup();
        ws.close();
      }
    };

    ws.on('message', (raw: RawData) => {
      let msg: ClientWsMessage;
      try {
        msg = JSON.parse(raw.toString('utf8')) as ClientWsMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case 'connect':
          void startSshConnection(msg);
          break;
        case 'hostkey_reply':
          if (pendingHostKeyVerify) {
            const fn = pendingHostKeyVerify;
            pendingHostKeyVerify = null;
            fn(Boolean(msg.accepted));
          }
          break;
        case 'auth_reply':
          if (pendingAuthResolver) {
            const fn = pendingAuthResolver;
            pendingAuthResolver = null;
            fn(msg);
          }
          break;
        case 'data':
          if (activeStream && typeof msg.data === 'string') {
            activeStream.write(msg.data);
          }
          break;
        case 'resize':
          currentCols = clampDim(msg.cols, currentCols, 20, 400);
          currentRows = clampDim(msg.rows, currentRows, 5, 200);
          if (activeStream && typeof activeStream.setWindow === 'function') {
            activeStream.setWindow(currentRows, currentCols, 0, 0);
          }
          break;
        case 'disconnect':
          cleanup();
          ws.close(1000, 'Disconnected by user');
          break;
      }
    });
  });
}

interface OpencodeAgentAction {
  type: 'write' | 'delete' | 'mkdir';
  path: string;
  content: string;
}

function sanitizeOpencodeString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';
const SAFE_MODEL_ID_RE = /^[~a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/;

interface OpenRouterCatalogModel {
  id: string;
  name: string;
  contextLength: number;
  isFree: boolean;
}

let cachedModels: { at: number; items: OpenRouterCatalogModel[] } | null = null;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

const FALLBACK_CATALOG_MODELS: OpenRouterCatalogModel[] = [
  { id: 'openrouter/free', name: 'OpenRouter Free Router (auto)', contextLength: 200000, isFree: true },
  { id: 'z-ai/glm-5.3:free', name: 'Z.ai: GLM 5.3', contextLength: 1048576, isFree: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'NVIDIA: Nemotron 3 Ultra', contextLength: 1000000, isFree: true },
  { id: 'recursive/flint-v1.1:free', name: 'Recursive: Flint 1.1', contextLength: 262144, isFree: true },
  { id: 'nvidia/nemotron-3.5-lightning:free', name: 'NVIDIA: Nemotron 3.5 Lightning', contextLength: 1000000, isFree: true },
  { id: 'google/gemma-4-26b-a4b-it:free', name: 'Google: Gemma 4 26B A4B', contextLength: 262144, isFree: true },
];

async function fetchOpenRouterFreeModels(): Promise<OpenRouterCatalogModel[]> {
  if (cachedModels && Date.now() - cachedModels.at < MODEL_CACHE_TTL_MS) {
    return cachedModels.items;
  }
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models');
    if (!resp.ok) return FALLBACK_CATALOG_MODELS;
    const json = (await resp.json()) as {
      data?: Array<{ id?: string; name?: string; context_length?: number }>;
    };
    const raw = Array.isArray(json.data) ? json.data : [];
    const freeItems: OpenRouterCatalogModel[] = raw
      .filter(
        (m): m is { id: string; name?: string; context_length?: number } =>
          typeof m.id === 'string' && (m.id.endsWith(':free') || m.id === 'openrouter/free')
      )
      .filter((m) => !m.id.startsWith('~'))
      .map((m) => ({
        id: m.id,
        name: typeof m.name === 'string' ? m.name.replace(/\s*\(free\)\s*$/i, '').trim() : m.id,
        contextLength: typeof m.context_length === 'number' && m.context_length > 0 ? m.context_length : 128000,
        isFree: true,
      }));

    // Keep openrouter/free pinned first, prioritize high-context coding models
    const pinnedRouter: OpenRouterCatalogModel = {
      id: 'openrouter/free',
      name: 'OpenRouter Free Router (auto)',
      contextLength: 200000,
      isFree: true,
    };
    const dedup = new Map<string, OpenRouterCatalogModel>();
    dedup.set(pinnedRouter.id, pinnedRouter);
    freeItems.sort((a, b) => b.contextLength - a.contextLength);
    for (const item of freeItems) {
      if (!dedup.has(item.id)) dedup.set(item.id, item);
      if (dedup.size >= 24) break;
    }
    const items = Array.from(dedup.values());
    cachedModels = { at: Date.now(), items };
    return items;
  } catch {
    return FALLBACK_CATALOG_MODELS;
  }
}

function getOpenRouterModel(): string {
  return process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
}

function resolveRequestedModel(rawModel: unknown): string {
  if (typeof rawModel === 'string') {
    const trimmed = rawModel.trim();
    if (
      trimmed &&
      trimmed !== 'opencode/big-pickle' &&
      trimmed !== 'local/workspace-inspector' &&
      !trimmed.startsWith('opencode/') &&
      SAFE_MODEL_ID_RE.test(trimmed)
    ) {
      return trimmed;
    }
  }
  return getOpenRouterModel();
}

function getOpenRouterApiKey(): string | null {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  return key ? key : null;
}

async function handleOpencodeAgentRequest(req: express.Request, res: express.Response) {
  const apiKey = getOpenRouterApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'OPENROUTER_API_KEY is not configured on the server. Add it in Settings > Secrets to enable live OpenCode Build and Plan prompts.',
    });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const prompt = sanitizeOpencodeString(body.prompt, 8000).trim();
  if (!prompt) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  const mode = body.mode === 'plan' ? 'plan' : 'build';
  const cwd = sanitizeOpencodeString(body.cwd, 500) || '/';
  const hostname = sanitizeOpencodeString(body.hostname, 120) || 'relay';
  const model = resolveRequestedModel(body.model);
  const startedAt = Date.now();

  const rawEntries = Array.isArray(body.entries) ? body.entries.slice(0, 100) : [];
  const entryLines = rawEntries
    .map((entry) => {
      if (typeof entry === 'string') return `- ${sanitizeOpencodeString(entry, 240)}`;
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const p = sanitizeOpencodeString(rec.path, 240);
        const t = rec.type === 'dir' ? '/' : '';
        return p ? `- ${p}${t}` : '';
      }
      return '';
    })
    .filter(Boolean);

  const rawFiles = Array.isArray(body.files) ? body.files.slice(0, 10) : [];
  const fileBlocks = rawFiles
    .map((f) => {
      if (!f || typeof f !== 'object') return '';
      const rec = f as Record<string, unknown>;
      const filePath = sanitizeOpencodeString(rec.path, 240);
      const content = sanitizeOpencodeString(rec.content, 16000);
      if (!filePath) return '';
      return `### File: ${filePath}\n\`\`\`\n${content}\n\`\`\``;
    })
    .filter(Boolean);

  const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
  const historyMessages = rawHistory
    .map((h): { role: 'user' | 'assistant'; content: string } | null => {
      if (!h || typeof h !== 'object') return null;
      const rec = h as Record<string, unknown>;
      const role = rec.role === 'assistant' ? 'assistant' : 'user';
      const text = sanitizeOpencodeString(rec.text, 2000).trim();
      return text ? { role, content: text } : null;
    })
    .filter((m): m is { role: 'user' | 'assistant'; content: string } => m !== null);

  const systemPrompt = [
    `You are OpenCode, a senior terminal coding agent operating inside a live workspace.`,
    `Active mode: ${mode.toUpperCase()}.`,
    `Working directory: ${cwd} on host "${hostname}".`,
    `You MUST respond with a single valid JSON object (no markdown fences, no prose outside JSON) matching this exact schema:`,
    `{"summary":"clear, concise Markdown explanation using headings/bullets/inline code where helpful","actions":[{"type":"write"|"delete"|"mkdir","path":"relative/path","content":"full file text or empty string"}],"commands":["optional short shell command"]}`,
    mode === 'build'
      ? `In BUILD mode, when asked to create, build, implement, refactor, or fix files, emit complete, runnable, polished file contents in "actions" using type "write". Return full updated contents when editing existing files. Never emit placeholders or TODO stubs. Use "delete" only when explicitly asked. For pure questions or explanations, keep "actions" empty and write a thorough, direct Markdown answer in "summary" (including fenced code blocks if useful).`
      : `In PLAN mode, you are strictly read-only. You MUST return "actions": []. Provide a concrete, well-structured Markdown implementation plan grounded in the actual workspace files.`,
    `Use relative paths inside ${cwd} unless an absolute path inside ${cwd} is explicitly requested.`,
    `Include 0-3 short shell commands in "commands" the user can run next to verify or run the result.`,
  ].join('\n');

  const userContent = [
    `## Workspace Entries in ${cwd}`,
    entryLines.length > 0 ? entryLines.join('\n') : '(empty directory)',
    fileBlocks.length > 0 ? `\n## Attached / Referenced Files\n${fileBlocks.join('\n\n')}` : '',
    `\n## User Request\n${prompt}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'X-Title': 'Terminal OpenCode',
    };
    const appUrl =
      process.env.APP_URL?.trim() ||
      (typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '');
    if (appUrl && /^https?:\/\//i.test(appUrl)) {
      headers['HTTP-Referer'] = appUrl;
    }

    const baseMessages = [
      { role: 'system', content: systemPrompt },
      ...historyMessages,
      { role: 'user', content: userContent },
    ];

    const callOpenRouter = (includeResponseFormat: boolean) =>
      fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          ...(includeResponseFormat ? { response_format: { type: 'json_object' } } : {}),
          messages: baseMessages,
        }),
      });

    let upstream = await callOpenRouter(true);
    let data = (await upstream.json().catch(() => ({}))) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      error?: { message?: string };
    };

    if (
      !upstream.ok &&
      upstream.status === 400 &&
      /response_format|json_object|structured/i.test(data?.error?.message || '')
    ) {
      upstream = await callOpenRouter(false);
      data = (await upstream.json().catch(() => ({}))) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        error?: { message?: string };
      };
    }

    if (!upstream.ok) {
      const msg = data?.error?.message || `OpenRouter request failed (${upstream.status}).`;
      res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({ error: msg });
      return;
    }

    const durationMs = Date.now() - startedAt;
    const usage = {
      promptTokens: Number(data?.usage?.prompt_tokens) || 0,
      completionTokens: Number(data?.usage?.completion_tokens) || 0,
      totalTokens: Number(data?.usage?.total_tokens) || 0,
    };

    let rawText = data?.choices?.[0]?.message?.content?.trim() || '';
    if (!rawText) {
      res.status(502).json({ error: 'Model returned an empty response.' });
      return;
    }

    const fencedMatch = rawText.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fencedMatch) {
      rawText = fencedMatch[1].trim();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      const firstBrace = rawText.indexOf('{');
      const lastBrace = rawText.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          parsed = JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
        } catch {
          parsed = undefined;
        }
      }
      if (!parsed) {
        res.json({
          summary: rawText,
          actions: [],
          commands: [],
          modelUsed: data?.model || model,
          durationMs,
          usage,
        });
        return;
      }
    }

    const obj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
    const summary =
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim()
        : 'Completed request.';
    const rawActions = Array.isArray(obj.actions) ? obj.actions : [];
    const actions: OpencodeAgentAction[] =
      mode === 'plan'
        ? []
        : rawActions
            .slice(0, 12)
            .map((item): OpencodeAgentAction | null => {
              if (!item || typeof item !== 'object') return null;
              const rec = item as Record<string, unknown>;
              const actionType =
                rec.type === 'delete'
                  ? 'delete'
                  : rec.type === 'mkdir'
                  ? 'mkdir'
                  : rec.type === 'write'
                  ? 'write'
                  : null;
              const actionPath = typeof rec.path === 'string' ? rec.path.trim() : '';
              if (!actionType || !actionPath || actionPath.includes('\0')) return null;
              const content = typeof rec.content === 'string' ? rec.content : '';
              return { type: actionType, path: actionPath, content };
            })
            .filter((a): a is OpencodeAgentAction => a !== null);

    const commands = Array.isArray(obj.commands)
      ? obj.commands
          .filter((c): c is string => typeof c === 'string' && c.trim().length > 0 && c.length <= 200)
          .map((c) => c.trim())
          .slice(0, 3)
      : [];

    res.json({
      summary,
      actions,
      commands,
      modelUsed: data?.model || model,
      durationMs,
      usage,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to reach OpenRouter.';
    res.status(502).json({ error: message });
  }
}

async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, sshProxy: true, allowPrivateSsh: ALLOW_PRIVATE_SSH });
  });

  app.get('/api/opencode/status', (_req, res) => {
    res.json({
      configured: Boolean(getOpenRouterApiKey()),
      model: getOpenRouterModel(),
      provider: 'openrouter',
    });
  });

  app.get('/api/opencode/models', async (_req, res) => {
    const models = await fetchOpenRouterFreeModels();
    res.json({
      defaultModel: getOpenRouterModel(),
      models,
    });
  });

  app.post('/api/opencode/agent', express.json({ limit: '1mb' }), (req, res) => {
    void handleOpencodeAgentRequest(req, res);
  });

  app.get('/install', (_req, res) => {
    const installFile = IS_PROD
      ? path.resolve(__dirname, 'dist', 'install')
      : path.resolve(__dirname, 'public', 'install');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.sendFile(installFile);
  });

  const server = http.createServer(app);
  attachSshWebSocketServer(server);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
