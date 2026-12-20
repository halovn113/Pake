import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(desktopDir, '..');
const tauriDir = path.join(repoRoot, 'desktop-tauri');
const iconsDir = path.join(tauriDir, 'icons');
const outputDir = path.join(desktopDir, 'dist-tauri', 'WebAppEz');
const resourcesDir = path.join(outputDir, 'resources');

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function generateAppIcons() {
  await mkdir(iconsDir, { recursive: true });
  const pngPath = path.join(iconsDir, 'icon.png');
  const icoPath = path.join(iconsDir, 'icon.ico');
  if ((await exists(pngPath)) && (await exists(icoPath))) return;

  const require = createRequire(import.meta.url);
  let sharp;
  try {
    sharp = require('sharp');
  } catch {
    sharp = createRequire(path.join(desktopDir, 'deps.local', 'package.json'))('sharp');
  }

  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <defs>
        <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5B4FE9"/>
          <stop offset="100%" stop-color="#8A7BFF"/>
        </linearGradient>
      </defs>
      <rect x="28" y="28" width="456" height="456" rx="116" fill="url(#g)"/>
      <path d="M126 168 L184 352 L256 216 L328 352 L386 168" fill="none" stroke="#FFFFFF" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  );

  await sharp(svg).resize(512, 512).png().toFile(pngPath);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = await Promise.all(sizes.map((size) => sharp(svg).resize(size, size).png().toBuffer()));
  const headerSize = 6 + sizes.length * 16;
  const ico = Buffer.alloc(headerSize + frames.reduce((sum, frame) => sum + frame.length, 0));
  ico.writeUInt16LE(0, 0);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(sizes.length, 4);
  let offset = headerSize;
  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i];
    const frame = frames[i];
    const entry = 6 + i * 16;
    ico.writeUInt8(size === 256 ? 0 : size, entry);
    ico.writeUInt8(size === 256 ? 0 : size, entry + 1);
    ico.writeUInt16LE(1, entry + 4);
    ico.writeUInt16LE(32, entry + 6);
    ico.writeUInt32LE(frame.length, entry + 8);
    ico.writeUInt32LE(offset, entry + 12);
    frame.copy(ico, offset);
    offset += frame.length;
  }
  await writeFile(icoPath, ico);
  console.log('Generated WebAppEz icons in desktop-tauri/icons/');
}

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('Standalone Tauri packaging currently targets Windows.');
  }

  const runtimeExe = path.join(repoRoot, 'src-tauri', 'target', 'release', 'pake.exe');
  const uninstallerExe = path.join(desktopDir, 'bin.local', 'WebAppMaker.Uninstaller.exe');

  if (!(await exists(uninstallerExe))) {
    console.log('Building graphical uninstaller...');
    execFileSync(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(desktopDir, 'build-uninstaller.ps1')],
      { cwd: repoRoot, stdio: 'inherit' },
    );
  }

  if (!(await exists(runtimeExe))) {
    console.log('Building runtime-template pake.exe...');
    execFileSync(
      'cargo',
      ['build', '--release', '--features', 'runtime-template', '--manifest-path', path.join(repoRoot, 'src-tauri', 'Cargo.toml')],
      { cwd: repoRoot, stdio: 'inherit' },
    );
  }

  await generateAppIcons();

  console.log('Building WebAppEz standalone Tauri shell (release)...');
  execFileSync('cargo', ['build', '--release', '--manifest-path', path.join(tauriDir, 'Cargo.toml')], {
    cwd: repoRoot,
    stdio: 'inherit',
  });

  const builtExe = path.join(tauriDir, 'target', 'release', 'WebAppEz.exe');
  if (!(await exists(builtExe))) {
    throw new Error(`Expected built executable at ${builtExe}`);
  }

  console.log('Staging standalone application directory...');
  await rm(outputDir, { recursive: true, force: true });
  await mkdir(path.join(resourcesDir, 'node'), { recursive: true });
  await mkdir(path.join(resourcesDir, 'desktop'), { recursive: true });
  await mkdir(path.join(resourcesDir, 'gallery'), { recursive: true });
  await mkdir(path.join(resourcesDir, 'runtime'), { recursive: true });

  await cp(builtExe, path.join(outputDir, 'WebAppEz.exe'));
  await cp(process.execPath, path.join(resourcesDir, 'node', 'node.exe'));
  await cp(runtimeExe, path.join(resourcesDir, 'runtime', 'pake.exe'));
  await cp(path.join(repoRoot, 'src-tauri', 'pake.json'), path.join(resourcesDir, 'runtime', 'pake.json'));
  await cp(path.join(repoRoot, 'gallery', 'apps'), path.join(resourcesDir, 'gallery', 'apps'), { recursive: true });

  const skipNames = new Set([
    'builds.local',
    'addons.local',
    'dist-tauri',
    'package-tauri.mjs',
    'Uninstaller.cs',
    'UninstallerTestHarness.cs',
    'build-uninstaller.ps1',
    'CHECKLIST.md',
    'README.md',
  ]);

  const desktopEntries = await readdir(desktopDir);
  for (const name of desktopEntries) {
    if (skipNames.has(name) || name.endsWith('.test.mjs')) continue;
    await cp(path.join(desktopDir, name), path.join(resourcesDir, 'desktop', name), { recursive: true });
  }

  console.log(`\nStandalone Tauri app ready:\n  ${path.join(outputDir, 'WebAppEz.exe')}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
