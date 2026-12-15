const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  const exePath = path.join(context.appOutDir, 'Silverium.exe');
  if (!fs.existsSync(exePath)) {
    console.log(`[after-pack] Skipping rcedit (not found: ${exePath})`);
    return;
  }

  const iconPath = path.resolve(__dirname, '../build/icon.ico');
  const rceditMod = require('rcedit');
  const rceditFn =
    typeof rceditMod === 'function'
      ? rceditMod
      : rceditMod.rcedit || rceditMod.default;

  if (typeof rceditFn !== 'function') {
    throw new Error('[after-pack] Unable to resolve rcedit function export');
  }

  console.log(`[after-pack] Patching PE icon & metadata on ${exePath}`);
  await rceditFn(exePath, {
    icon: iconPath,
    'version-string': {
      ProductName: 'Silverium',
      FileDescription: 'Silverium — Silver Palace Mod Hub',
      CompanyName: '3',
      LegalCopyright: 'Copyright (c) 2026 3',
    },
  });
  console.log('[after-pack] Successfully patched Silverium.exe PE icon and version strings');
};
