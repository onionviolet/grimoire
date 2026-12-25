import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const destination = join(cwd, '../../resources/vpkmerge');
const cargo = (...args) => execFileSync('cargo', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const target = JSON.parse(cargo('metadata', '--locked', '--no-deps', '--format-version', '1')).target_directory;
const binary = process.platform === 'win32' ? 'skin-doctor.exe' : 'skin-doctor';
cargo('build', '--locked');
mkdirSync(destination, { recursive: true });
copyFileSync(join(target, 'debug', binary), join(destination, binary));
copyFileSync(join(cwd, 'fit.py'), join(destination, 'skin-doctor-fit.py'));
console.log('Skin Doctor tools ready in', destination);
