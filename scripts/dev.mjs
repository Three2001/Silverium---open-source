import { spawn } from 'node:child_process';
import { createServer } from 'vite';

async function run() {
  // Build Electron main & preload first
  await new Promise((resolve, reject) => {
    const buildProc = spawn(process.execPath, ['scripts/build-electron.mjs'], {
      stdio: 'inherit',
    });
    buildProc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`build-electron exited with code ${code}`));
    });
  });

  const server = await createServer({
    server: { port: 5173, strictPort: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === 'object' && address ? address.port : 5173;
  const devUrl = `http://localhost:${port}`;
  console.log(`[dev] Vite running at ${devUrl}`);

  const electronBin = (await import('electron')).default;
  const childEnv = { ...process.env, VITE_DEV_SERVER_URL: devUrl };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(String(electronBin), ['.'], {
    stdio: 'inherit',
    env: childEnv,
  });

  child.on('exit', async (code) => {
    await server.close();
    process.exit(code ?? 0);
  });
}

run().catch((err) => {
  console.error('[dev] Failed:', err);
  process.exit(1);
});
