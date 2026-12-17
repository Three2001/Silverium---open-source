import * as net from 'node:net';
import * as crypto from 'node:crypto';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { loadConfig } from './storage';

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
let sessionStartSec = Math.floor(Date.now() / 1000);
let pollTimer: NodeJS.Timeout | null = null;
let stateProvider: (() => RpcActivityState) | null = null;
let statusChangeCb: ((isConnected: boolean) => void) | null = null;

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

function tryConnectPipe(index = 0): void {
  const cfg = loadConfig();
  if (cfg.discordRpcEnabled === false) {
    connecting = false;
    destroySocket();
    return;
  }
  if (index > 9) {
    connecting = false;
    setConnected(false);
    return;
  }

  // Standard Windows named pipe prefix for Discord Desktop / PTB / Canary
  const pipePath = `\\\\.\\pipe\\discord-ipc-${index}`;
  const client = net.createConnection(pipePath);

  const onError = () => {
    client.removeAllListeners();
    client.destroy();
    tryConnectPipe(index + 1);
  };

  client.once('error', onError);
  client.once('connect', () => {
    client.removeListener('error', onError);
    socket = client;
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
          destroySocket();
          return;
        }
        if (op === OP_FRAME) {
          try {
            const msg = JSON.parse(body) as { evt?: string; cmd?: string };
            if (msg.evt === 'READY') {
              setConnected(true);
              sendActivityUpdate();
            } else if (msg.evt === 'ERROR' && msg.cmd === 'SET_ACTIVITY' && !useMinimalPayload) {
              // Retry without custom Rich Presence asset keys if the app has no uploaded image key
              useMinimalPayload = true;
              sendActivityUpdate();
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
          client_id: SILVERIUM_BRANDING.discordClientId,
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
    ? `Playing Silver Palace • ${st.activeModCount} mod${st.activeModCount === 1 ? '' : 's'} on`
    : `Managing ${st.totalModCount} mod${st.totalModCount === 1 ? '' : 's'} (${st.activeModCount} on)`;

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

export function refreshDiscordRpc(): void {
  const cfg = loadConfig();
  if (cfg.discordRpcEnabled === false) {
    destroySocket();
    return;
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