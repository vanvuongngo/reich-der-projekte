// Startet die Tauri-CLI mit der Version aus dem letzten Git-Tag (v0.5.1 → 0.5.1), damit
// App und Installer (z. B. Reich.der.Projekte_0.5.1_amd64.AppImage) die Release-Version tragen.
// Die Version in tauri.conf.json ist nur der Rückfall, wenn kein Tag zu finden ist.
//
//   node scripts/tauri.mjs build [weitere Tauri-Argumente]
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const { run, logError } = createRequire(import.meta.url)('@tauri-apps/cli');

function tagVersion() {
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const version = tag.replace(/^v/, '');
    // Nur reine Versionen (1.2.3): MSI unter Windows verträgt keine Zusätze wie -beta.
    return /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

const args = process.argv.slice(2);
// Nur Befehle, die eine App bauen, kennen --config (z. B. `tauri info` nicht).
const version = ['dev', 'build', 'bundle'].includes(args[0]) ? tagVersion() : undefined;
if (version) {
  console.log(`Version aus Git-Tag: ${version}`);
  // Direkt hinter den Befehl (dev/build), nicht hinter ein `--` für Cargo.
  args.splice(1, 0, '--config', JSON.stringify({ version }));
} else if (['dev', 'build', 'bundle'].includes(args[0])) {
  console.warn('Kein Git-Tag der Form v1.2.3 gefunden, Version aus tauri.conf.json.');
}

run(args, `pnpm ${process.env.npm_lifecycle_event ?? 'tauri'}`).catch((err) => {
  logError(err.message);
  process.exit(1);
});
