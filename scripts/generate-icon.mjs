import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const srcPngPath = resolve(rootDir, 'public/icon.png');
const outIcoPath = resolve(rootDir, 'build/icon.ico');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const workDir = mkdtempSync(join(tmpdir(), 'silverium-ico-'));

try {
  const psScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${srcPngPath.replace(/'/g, "''")}')
try {
  foreach ($s in ${sizes.join(',')}) {
    $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($src, 0, 0, $s, $s)
    $outPath = Join-Path '${workDir.replace(/'/g, "''")}' ("icon_" + $s + ".png")
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
  }
} finally {
  $src.Dispose()
}
`;

  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: 'inherit',
  });

  const frames = sizes.map((size) => {
    const data = readFileSync(join(workDir, `icon_${size}.png`));
    return { size, data };
  });

  // 6-byte ICONDIR: reserved(2)=0, type(2)=1 (ICO), count(2)=frames.length
  const iconDir = Buffer.alloc(6);
  iconDir.writeUInt16LE(0, 0);
  iconDir.writeUInt16LE(1, 2);
  iconDir.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = 6 + frames.length * 16;

  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size; // width
    entry[1] = frame.size >= 256 ? 0 : frame.size; // height
    entry[2] = 0; // colorCount
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bitCount
    entry.writeUInt32LE(frame.data.length, 8); // bytesInRes
    entry.writeUInt32LE(offset, 12); // imageOffset
    entries.push(entry);
    offset += frame.data.length;
  }

  mkdirSync(dirname(outIcoPath), { recursive: true });
  const icoBuffer = Buffer.concat([iconDir, ...entries, ...frames.map((f) => f.data)]);
  writeFileSync(outIcoPath, icoBuffer);

  console.log(
    `[generate-icon] Wrote multi-resolution ${outIcoPath} (${icoBuffer.length} bytes, sizes: ${sizes.join(', ')} px)`
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
