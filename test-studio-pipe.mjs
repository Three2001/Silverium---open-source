import * as net from 'node:net';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';

function sendPipeCmd(payload) {
  return new Promise((resolve, reject) => {
    let data = '';
    let settled = false;

    const finish = () => {
      if (settled) return;
      const trimmed = data.trim();
      if (trimmed) {
        settled = true;
        client.destroy();
        try {
          resolve(JSON.parse(trimmed));
        } catch (err) {
          reject(err);
        }
      }
    };

    const client = net.createConnection('\\\\.\\pipe\\silverium-studio', () => {
      client.write(JSON.stringify(payload));
    });

    client.on('data', (chunk) => {
      data += chunk.toString('utf-8');
      if (data.includes('\n')) finish();
    });

    client.on('end', finish);
    client.on('close', finish);
    client.on('error', (err) => {
      if (data.trim()) {
        finish();
      } else if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function verifyAesAgainstUtoc(utocPath, hexCandidates) {
  if (!fs.existsSync(utocPath)) return { error: 'utoc not found' };
  const buf = fs.readFileSync(utocPath);
  const version = buf.readUInt8(16);
  const headerSize = buf.readUInt32LE(20);
  const entryCount = buf.readUInt32LE(24);
  const compBlockCount = buf.readUInt32LE(28);
  const compBlockEntrySize = buf.readUInt32LE(32);
  const compMethodCount = buf.readUInt32LE(36);
  const compMethodLen = buf.readUInt32LE(40);
  const dirIndexSize = buf.readUInt32LE(48);
  const seeds = buf.readUInt32LE(84);
  const noPerfect = buf.readUInt32LE(96);

  let off = headerSize + entryCount * 22 + (version >= 5 ? (seeds + noPerfect) * 4 : 0);
  off += compBlockCount * compBlockEntrySize + compMethodCount * compMethodLen;
  const encSlice = buf.subarray(off, off + Math.min(32, dirIndexSize & ~15));

  for (const hex of hexCandidates) {
    const key = Buffer.from(hex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-ecb', key, null);
    decipher.setAutoPadding(false);
    const dec = Buffer.concat([decipher.update(encSlice), decipher.final()]);
    const strLen = dec.readInt32LE(0);
    if (strLen > 0 && strLen < 24) {
      const mountStr = dec.subarray(4, 4 + strLen - 1).toString('ascii');
      if (/^[./A-Za-z0-9_-]+$/.test(mountStr)) {
        return { verifiedKeyHex: `0x${hex}`, decryptedMountPoint: mountStr };
      }
    }
  }
  return { matched: false, testedCount: hexCandidates.length };
}

const status = await sendPipeCmd({ cmd: 'status' });
console.log('1. Live Studio Pipe Status:', status);

const aesRes = await sendPipeCmd({ cmd: 'get_aes_candidates' });
console.log(`2. Captured ${aesRes.candidates?.length || 0} AES candidate(s)`);
const iniUtoc =
  'C:\\Program Files\\SilverPalaceLauncherGlobal\\Silver Palace\\SilverPalace\\Content\\Paks\\pakchunk0-Base-Ini-WindowsClient_10_P.utoc';
if (aesRes.candidates?.length) {
  console.log('   AES Verification:', verifyAesAgainstUtoc(iniUtoc, aesRes.candidates));
}

if (process.argv[2]) {
  console.log('3. Sending Game-Thread Hot Mount for:', process.argv[2]);
  console.log(await sendPipeCmd({ cmd: 'mount_hot', pakPath: process.argv[2] }));
}