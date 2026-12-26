import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = resolve(process.cwd());
const srcDir = join(rootDir, 'native', 'SilveriumRuntime');
const buildDir = join(srcDir, 'build-mingw');
const outAsi = join(rootDir, 'resources', 'runtime', 'SilveriumRuntime.asi');

const llvmBin = process.env.LLVM_MINGW_BIN || '/opt/llvm-mingw/bin';
const useLlvm = existsSync(join(llvmBin, 'x86_64-w64-mingw32-clang++'));

const cc = useLlvm ? join(llvmBin, 'x86_64-w64-mingw32-clang') : 'x86_64-w64-mingw32-gcc';
const cxx = useLlvm ? join(llvmBin, 'x86_64-w64-mingw32-clang++') : 'x86_64-w64-mingw32-g++';
const rc = useLlvm ? join(llvmBin, 'x86_64-w64-mingw32-windres') : 'x86_64-w64-mingw32-windres';
const stripBin = useLlvm ? join(llvmBin, 'llvm-strip') : 'x86_64-w64-mingw32-strip';

console.log(`[runtime-linux] Cross-compiling SilveriumRuntime.asi using ${cxx}`);

execFileSync(
  'cmake',
  [
    '-S',
    srcDir,
    '-B',
    buildDir,
    '-G',
    'Ninja',
    '-DCMAKE_SYSTEM_NAME=Windows',
    `-DCMAKE_C_COMPILER=${cc}`,
    `-DCMAKE_CXX_COMPILER=${cxx}`,
    `-DCMAKE_RC_COMPILER=${rc}`,
    '-DCMAKE_BUILD_TYPE=Release',
  ],
  { stdio: 'inherit' }
);

execFileSync('cmake', ['--build', buildDir], { stdio: 'inherit' });

const builtAsi = join(buildDir, 'SilveriumRuntime.asi');
try {
  execFileSync(stripBin, ['--strip-unneeded', builtAsi], { stdio: 'inherit' });
} catch {
  // non-fatal
}

mkdirSync(join(rootDir, 'resources', 'runtime'), { recursive: true });
copyFileSync(builtAsi, outAsi);
rmSync(buildDir, { recursive: true, force: true });
console.log(`[runtime-linux] Staged ${outAsi}`);
