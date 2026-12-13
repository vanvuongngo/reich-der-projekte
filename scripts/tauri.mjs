// Startet die Tauri-CLI mit der Version aus dem letzten Git-Tag (v0.5.1 → 0.5.1), damit
// App und Installer (z. B. Reich.der.Projekte_0.5.1_amd64.AppImage) die Release-Version tragen.
// Ohne passendes Tag gilt der Platzhalter 0.0.0 aus src-tauri/Cargo.toml.
//
// Updater: Ist TAURI_UPDATER_PUBKEY gesetzt (öffentlicher Schlüssel aus `pnpm tauri signer
// generate`), sucht die App beim Start im neuesten GitHub-Release nach latest.json. Beim Bauen
// entstehen dann zusätzlich signierte Update-Dateien (.sig), dafür braucht es
// TAURI_SIGNING_PRIVATE_KEY (und ggf. TAURI_SIGNING_PRIVATE_KEY_PASSWORD). Ohne Schlüssel baut die
// App wie bisher, nur ohne Updater.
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

const UPDATE_URL =
  'https://github.com/vanvuongngo/reich-der-projekte/releases/latest/download/latest.json';

const args = process.argv.slice(2);
// Nur Befehle, die eine App bauen, kennen --config (z. B. `tauri info` nicht).
const builds = ['dev', 'build', 'bundle'].includes(args[0]);
const config = {};
const version = builds ? tagVersion() : undefined;
if (version) {
  console.log(`Version aus Git-Tag: ${version}`);
  config.version = version;
} else if (builds) {
  console.warn('Kein Git-Tag der Form v1.2.3 gefunden, Version 0.0.0.');
}
const pubkey = process.env.TAURI_UPDATER_PUBKEY?.trim();
if (builds && pubkey) {
  console.log('Updater an: sucht neue Versionen im GitHub-Release.');
  config.plugins = { updater: { pubkey, endpoints: [UPDATE_URL] } };
  // Signierte Update-Dateien nur beim Bauen; ohne privaten Schlüssel bricht der Build sonst ab.
  if (args[0] !== 'dev') {
    if (process.env.TAURI_SIGNING_PRIVATE_KEY) config.bundle = { createUpdaterArtifacts: true };
    else console.warn('TAURI_SIGNING_PRIVATE_KEY fehlt: keine signierten Update-Dateien.');
  }
}
if (Object.keys(config).length) {
  // Direkt hinter den Befehl (dev/build), nicht hinter ein `--` für Cargo.
  args.splice(1, 0, '--config', JSON.stringify(config));
}

run(args, `pnpm ${process.env.npm_lifecycle_event ?? 'tauri'}`).catch((err) => {
  logError(err.message);
  process.exit(1);
});
