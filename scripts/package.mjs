import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const staging = path.join(dist, 'vivaldi-ai-panel');
const zip = path.join(dist, 'vivaldi-ai-panel.zip');
const files = [
  'manifest.json', 'background.js', 'panel.html', 'panel.css', 'panel.js', 'README.md', 'package.json', 'install.cmd',
  'assets/icon16.png', 'assets/icon32.png', 'assets/icon48.png', 'assets/icon128.png',
  'bridge/server.js', 'bridge/mail.cjs', 'bridge/mail-send.cjs', 'bridge/mail-send.cjs', 'bridge/start-bridge.cmd',
];
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });
for (const file of files) {
  const target = path.join(staging, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}
fs.rmSync(zip, { force: true });
if (process.platform === 'win32') {
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path ${quote(path.join(staging, '*'))} -DestinationPath ${quote(zip)} -Force`], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('Compress-Archive failed');
} else {
  const result = spawnSync('zip', ['-qr', zip, '.'], { cwd: staging, stdio: 'inherit' });
  if (result.status !== 0) throw new Error('zip failed');
}
console.log(zip);
