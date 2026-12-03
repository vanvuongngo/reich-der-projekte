// Legt für die Entwicklung unter Linux eine .desktop-Datei an, damit GNOME/KDE unter
// Wayland das Icon der Desktop-App in der Taskleiste zeigen. Installierte Pakete
// (.rpm/.deb aus `pnpm desktop.build`) bringen ihre eigene Datei mit.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const conf = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const bin = /^name\s*=\s*"([^"]+)"/m.exec(
  readFileSync(join(root, 'src-tauri/Cargo.toml'), 'utf8')
)[1];

const dir = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'applications');
// Dateiname = App-ID unter Wayland (identifier), StartupWMClass = Programmname (X11/XWayland).
const file = join(dir, `${conf.identifier}.desktop`);

if (process.argv.includes('--remove')) {
  rmSync(file, { force: true });
  console.log(`entfernt: ${file}`);
} else {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    [
      '[Desktop Entry]',
      'Type=Application',
      `Name=${conf.productName}`,
      `Icon=${join(root, 'src-tauri/icons/icon.png')}`,
      `Exec=${join(root, 'src-tauri/target/debug', bin)}`,
      `StartupWMClass=${bin}`,
      'Categories=Office;',
      '',
    ].join('\n')
  );
  console.log(`angelegt: ${file}`);
}
