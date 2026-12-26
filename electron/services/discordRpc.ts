import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { SilveriumConfig } from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { loadConfig } from './storage';
import { IS_WINDOWS } from './linuxSupport';

export interface RpcActivityState {
  activeModCount: number;
  totalModCount: number;
  gameRunning: boolean;
}

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

let socket: net.Socket | null = null;
let connected = false;
let connecting = false;
let useMinimalPayload = false;
let activeClientId = '';
let lastRpcError: string | undefined;
let sessionStartSec = Math.floor(Date.now() / 1000);
let pollTimer: NodeJS.Timeout | null = null;
let stateProvider: (() => RpcActivityState) | null = null;
let statusChangeCb: ((isConnected: boolean) => void) | null = null;

function resolveClientId(cfg: SilveriumConfig): string {
  const custom = (cfg as SilveriumConfig & { discordClientId?: string }).discordClientId?.trim();
  return custom || SILVERIUM_BRANDING.discordClientId;
}

function encodeIpcFrame(op: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf-8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function setConnected(next: boolean): void {
  if (connected !== next) {
    connected = next;
    if (statusChangeCb) {
      statusChangeCb(next);
    }
  }
}

function destroySocket(): void {
  if (socket) {
    try {
      socket.removeAllListeners();
      socket.destroy();
    } catch {
      // ignore
    }
    socket = null;
  }
  setConnected(false);
}

function getDiscordIpcCandidates(): string[] {
  if (IS_WINDOWS) {
    return Array.from({ length: 10 }, (_, i) => `\\\\.\\pipe\\discord-ipc-${i}`);
  }

  const bases = Array.from(
    new Set(
      [
        process.env.XDG_RUNTIME_DIR,
        process.env.TMPDIR,
        process.env.TMP,
        process.env.TEMP,
        '/tmp',
      ].filter((p): p is string => Boolean(p))
    )
  );

  const subdirs = [
    '',
    'app/com.discordapp.Discord',
    'app/dev.vencord.Vesktop',
    'snap.discord',
  ];

  const existing: string[] = [];
  for (const base of bases) {
    for (const sub of subdirs) {
      const dir = sub ? path.join(base, sub) : base;
      for (let i = 0; i < 10; i++) {
        const sockPath = path.join(dir, `discord-ipc-${i}`);
        try {
          if (fs.existsSync(sockPath)) {
            existing.push(sockPath);
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return existing;
}

function tryConnectPipe(index = 0, candidates?: string[]): void {
  const cfg = loadConfig();
  if (cfg.discordRpcEnabled === false) {
    connecting = false;
    lastRpcError = undefined;
    destroySocket();
    return;
  }

  const clientId = resolveClientId(cfg);
  if (!/^\d{17,20}$/.test(clientId)) {
    connecting = false;
    lastRpcError = 'Invalid Discord Application ID format.';
    setConnected(false);
    return;
  }

  const list = candidates ?? getDiscordIpcCandidates();
  if (index >= list.length) {
    connecting = false;
    if (!lastRpcError) {
      lastRpcError = IS_WINDOWS
        ? 'Discord Desktop IPC pipe not found (open Discord Desktop app).'
        : 'Discord Desktop IPC socket not found (open Discord / Vesktop).';
    }
    setConnected(false);
    return;
  }

  const pipePath = list[index];
  const client = net.createConnection(pipePath);

  const onError = () => {
    client.removeAllListeners();
    client.destroy();
    tryConnectPipe(index + 1, list);
  };

  client.once('error', onError);
  client.once('connect', () => {
    client.removeListener('error', onError);
    socket = client;
    activeClientId = clientId;
    connecting = false;

    let readBuf = Buffer.alloc(0);

    client.on('data', (chunk: Buffer) => {
      readBuf = Buffer.concat([readBuf, chunk]);
      while (readBuf.length >= 8) {
        const op = readBuf.readInt32LE(0);
        const len = readBuf.readInt32LE(4);
        if (len < 0 || len > 1024 * 1024) {
          destroySocket();
          return;
        }
        if (readBuf.length < 8 + len) break;
        const body = readBuf.subarray(8, 8 + len).toString('utf-8');
        readBuf = readBuf.subarray(8 + len);

        if (op === OP_CLOSE) {
          try {
            const closeMsg = JSON.parse(body) as { message?: string; code?: number };
            lastRpcError =
              closeMsg.message ||
              `Discord rejected Application ID ${clientId} (code ${closeMsg.code ?? 'unknown'}). Create a free app at discord.com/developers/applications and paste its Application ID in Settings.`;
          } catch {
            lastRpcError = `Discord closed RPC pipe for Application ID ${clientId}.`;
          }
          destroySocket();
          return;
        }

        if (op === OP_FRAME) {
          try {
            const msg = JSON.parse(body) as {
              evt?: string;
              cmd?: string;
              data?: { message?: string };
            };
            if (msg.evt === 'READY') {
              lastRpcError = undefined;
              setConnected(true);
              sendActivityUpdate();
            } else if (msg.evt === 'ERROR' && msg.cmd === 'SET_ACTIVITY') {
              if (!useMinimalPayload) {
                useMinimalPayload = true;
                sendActivityUpdate();
              } else {
                lastRpcError = msg.data?.message || 'Discord rejected SET_ACTIVITY payload.';
              }
            }
          } catch {
            // ignore malformed frame
          }
        }
      }
    });

    client.on('close', () => {
      socket = null;
      setConnected(false);
    });

    client.on('error', () => {
      destroySocket();
    });

    try {
      client.write(
        encodeIpcFrame(OP_HANDSHAKE, {
          v: 1,
          client_id: clientId,
        })
      );
    } catch {
      destroySocket();
    }
  });
}

function sendActivityUpdate(): void {
  const cfg = loadConfig();
  if (cfg.discordRpcEnabled === false) {
    destroySocket();
    return;
  }
  if (!socket || !connected || !stateProvider) return;

  const st = stateProvider();
  const details = st.gameRunning
    ? `Playing Silver Palace • ${st.activeModCount} mod${st.activeModCount === 1 ? '' : 's'} active`
    : `Managing ${st.totalModCount} mod${st.totalModCount === 1 ? '' : 's'} (${st.activeModCount} active)`;

  const activity: Record<string, unknown> = {
    details,
    state: `Silverium v${SILVERIUM_BRANDING.version}`,
    timestamps: { start: sessionStartSec },
  };

  if (!useMinimalPayload) {
    activity.assets = {
      large_image: 'silverium_logo',
      large_text: `Silverium v${SILVERIUM_BRANDING.version}`,
    };
  }

  const payload = {
    cmd: 'SET_ACTIVITY',
    args: {
      pid: process.pid,
      activity,
    },
    nonce: crypto.randomUUID(),
  };

  try {
    socket.write(encodeIpcFrame(OP_FRAME, payload));
  } catch {
    destroySocket();
  }
}

export function isDiscordRpcConnected(): boolean {
  return connected;
}

export function getDiscordRpcError(): string | undefined {
  return lastRpcError;
}

export function refreshDiscordRpc(): void {
  const cfg = loadConfig();
  if (cfg.discordRpcEnabled === false) {
    lastRpcError = undefined;
    destroySocket();
    return;
  }
  const desiredId = resolveClientId(cfg);
  if (connected && socket && activeClientId !== desiredId) {
    useMinimalPayload = false;
    lastRpcError = undefined;
    destroySocket();
  }
  if (connected && socket) {
    sendActivityUpdate();
  } else if (!connecting) {
    connecting = true;
    tryConnectPipe(0);
  }
}

export function startDiscordRpc(
  getState: () => RpcActivityState,
  onStatusChange?: (isConnected: boolean) => void
): void {
  stopDiscordRpc();
  stateProvider = getState;
  statusChangeCb = onStatusChange || null;
  sessionStartSec = Math.floor(Date.now() / 1000);

  refreshDiscordRpc();
  pollTimer = setInterval(() => {
    refreshDiscordRpc();
  }, 15000);
}

export function stopDiscordRpc(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  destroySocket();
}