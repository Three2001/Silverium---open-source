import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const outDir = resolve(rootDir, 'public/characters');
mkdirSync(outDir, { recursive: true });

const PORTRAITS = [
  {
    id: 'cinderella',
    initials: 'CA',
    color: '#f06a5a',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/8/81/Cinderella_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'red-rose',
    initials: 'RR',
    color: '#e05263',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/f/f4/Red_Rose_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'alf',
    initials: 'AF',
    color: '#ec7c54',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/d/d3/Alf_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'cordelia',
    initials: 'CD',
    color: '#e86862',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/2/24/Cordelia_Character_Card.png/revision/latest',
    crop: { cx: 0.335, cy: 0.262, sz: 0.34 },
  },
  {
    id: 'gratia',
    initials: 'GR',
    color: '#6ec8f5',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/d/df/Gratia_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'argos',
    initials: 'AG',
    color: '#58b4e6',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/9/90/Argos_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'bentham',
    initials: 'BT',
    color: '#7fd1f7',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/e/ee/Bentham_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'firtho',
    initials: 'FT',
    color: '#f2c15a',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/3/3c/Firtho_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'captain-kaboom',
    initials: 'CK',
    color: '#f0b14b',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/6/64/Captain_Kaboom_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'skink',
    initials: 'SK',
    color: '#e5c17b',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/c/c7/Skink_%28Character_Card%29.jpg/revision/latest',
    crop: { cx: 0.515, cy: 0.205, sz: 0.33 },
  },
  {
    id: 'cynthia-ii',
    initials: 'C2',
    color: '#dce8ff',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/6/6b/Cynthia_II_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'tinsley',
    initials: 'TN',
    color: '#cbdcf7',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/5/59/Tinsley_%28Character_Card%29.jpg/revision/latest',
    crop: { cx: 0.425, cy: 0.220, sz: 0.36 },
  },
  {
    id: 'gucia',
    initials: 'GC',
    color: '#e4ecfc',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/e/e1/Gucia_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'detective-female',
    initials: 'MN',
    color: '#a884f3',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/f/f9/Munin_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'detective-male',
    initials: 'HG',
    color: '#9472e6',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/c/c8/Hugin_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'feys',
    initials: 'FY',
    color: '#8d6ce0',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/2/29/Feys_%28Character_Card%29.jpg/revision/latest',
    crop: { cx: 0.520, cy: 0.222, sz: 0.36 },
  },
  {
    id: 'susan',
    initials: 'SS',
    color: '#9c7ae8',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/d/d1/Susan_%28Character_Card%29.jpg/revision/latest',
    crop: { cx: 0.540, cy: 0.222, sz: 0.36 },
  },
  {
    id: 'bunsen',
    initials: 'BN',
    color: '#b594f6',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/c/c9/Bunsen_%28Character_Card%29.png/revision/latest',
    crop: { cx: 0.495, cy: 0.245, sz: 0.33 },
  },
  {
    id: 'rex',
    initials: 'RX',
    color: '#6ce2d6',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/3/35/Rex_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'lorin',
    initials: 'LR',
    color: '#56d1c5',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/f/ff/Lorin_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'grimm',
    initials: 'GM',
    color: '#7be8de',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/3/3a/Grimm_%28Character_Avatar%29.png/revision/latest',
  },
  {
    id: 'morgane',
    initials: 'MG',
    color: '#c9885b',
    url: 'https://static.wikia.nocookie.net/silverpalace/images/5/50/Morgane_%28Character_Card%29.jpg/revision/latest',
    crop: { cx: 0.525, cy: 0.208, sz: 0.31 },
  },
];

async function downloadAll(workDir) {
  const manifest = [];
  let fetched = 0;
  let fallback = 0;

  await Promise.all(
    PORTRAITS.map(async (item) => {
      const rawPath = join(workDir, `${item.id}.raw`);
      const outPath = join(outDir, `${item.id}.png`);
      let ok = false;

      try {
        const fetchUrl = item.url.includes('?') ? item.url : `${item.url}?format=original`;
        const res = await fetch(fetchUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            Accept: 'image/png,image/jpeg',
          },
          redirect: 'follow',
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 256) {
            writeFileSync(rawPath, buf);
            ok = true;
            fetched++;
          }
        }
      } catch (err) {
        console.warn(`[fetch-portraits] Failed fetch for ${item.id}: ${err.message}`);
      }

      if (!ok) {
        fallback++;
      }

      manifest.push({
        id: item.id,
        initials: item.initials,
        color: item.color,
        crop: item.crop || null,
        rawPath: ok ? rawPath : '',
        outPath,
      });
    })
  );

  return { manifest, fetched, fallback };
}

async function run() {
  const workDir = mkdtempSync(join(tmpdir(), 'silverium-portraits-'));
  try {
    const { manifest, fetched, fallback } = await downloadAll(workDir);
    const manifestPath = join(workDir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

    const psScript = `
Add-Type -AssemblyName System.Drawing
$items = Get-Content -Raw -Path '${manifestPath.replace(/'/g, "''")}' | ConvertFrom-Json
foreach ($item in $items) {
  $bmp = New-Object System.Drawing.Bitmap(160, 160, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $drawn = $false

  if ($item.rawPath -and (Test-Path $item.rawPath)) {
    try {
      $src = [System.Drawing.Image]::FromFile($item.rawPath)
      try {
        if ($item.crop) {
          $side = [int][Math]::Round($src.Width * [double]$item.crop.sz)
          $cropX = [int][Math]::Round($src.Width * [double]$item.crop.cx - $side / 2.0)
          $cropY = [int][Math]::Round($src.Height * [double]$item.crop.cy - $side / 2.0)
          if ($cropX -lt 0) { $cropX = 0 }
          if ($cropY -lt 0) { $cropY = 0 }
          if ($cropX + $side -gt $src.Width) { $cropX = $src.Width - $side }
          if ($cropY + $side -gt $src.Height) { $cropY = $src.Height - $side }
          $srcRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $side, $side)
          $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
          $g.Clear([System.Drawing.Color]::FromArgb(255, 11, 14, 23))
          $ringBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 29, 31, 38))
          $g.FillEllipse($ringBrush, 0, 0, 160, 160)
          $ringBrush.Dispose()
          $clipPath = New-Object System.Drawing.Drawing2D.GraphicsPath
          $clipPath.AddEllipse(8, 8, 144, 144)
          $g.SetClip($clipPath)
          $g.DrawImage($src, (New-Object System.Drawing.Rectangle(8, 8, 144, 144)), $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
          $g.ResetClip()
          $clipPath.Dispose()
        } else {
          $side = [Math]::Min($src.Width, $src.Height)
          $cropX = [int][Math]::Floor(($src.Width - $side) / 2.0)
          $cropY = 0
          if ($src.Height -gt $src.Width) {
            # Top-center crop favoring face/head framing
            $cropY = [int][Math]::Floor(($src.Height - $side) * 0.08)
          }
          $srcRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $side, $side)
          $dstRect = New-Object System.Drawing.Rectangle(0, 0, 160, 160)
          $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 19, 36))
          $g.DrawImage($src, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
        }
        $drawn = $true
      } finally {
        $src.Dispose()
      }
    } catch {
      Write-Warning ("Decode failed for " + $item.id + ": " + $_.Exception.Message)
    }
  }

  if (-not $drawn) {
    $bgColor = [System.Drawing.Color]::FromArgb(255, 19, 24, 44)
    $accent = [System.Drawing.ColorTranslator]::FromHtml($item.color)
    $g.Clear($bgColor)
    $pen = New-Object System.Drawing.Pen($accent, 4)
    $g.DrawRectangle($pen, 6, 6, 148, 148)
    $font = New-Object System.Drawing.Font("Georgia", 46, [System.Drawing.FontStyle]::Bold)
    $brush = New-Object System.Drawing.SolidBrush($accent)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
    $g.DrawString($item.initials, $font, $brush, (New-Object System.Drawing.RectangleF(0, 0, 160, 160)), $sf)
    $pen.Dispose()
    $font.Dispose()
    $brush.Dispose()
    $sf.Dispose()
  }

  $bmp.Save($item.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
}
`;

    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      stdio: 'inherit',
    });

    const verified = PORTRAITS.filter((p) => {
      const f = join(outDir, `${p.id}.png`);
      return existsSync(f) && statSync(f).size > 200;
    }).length;

    console.log(
      `[fetch-portraits] Complete: ${verified}/${PORTRAITS.length} portraits saved (${fetched} downloaded, ${fallback} monogram fallback).`
    );
    if (verified !== PORTRAITS.length) {
      process.exit(1);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('[fetch-portraits] Fatal error:', err);
  process.exit(1);
});
