// Copie le worker et le moteur WebAssembly de Tesseract.js dans public/tesseract/
// (lancé avant `dev` et `build`). Servis par le site lui-même, ils respectent la
// CSP (`script-src 'self'`) : par défaut Tesseract les charge depuis un CDN et
// crée son worker depuis une URL blob:, deux choses que la CSP bloque.
// Seules les variantes LSTM sont copiées (OEM par défaut = LSTM_ONLY).
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const tesseract = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(require.resolve('tesseract.js-core/package.json'));
const cible = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'tesseract');

mkdirSync(cible, { recursive: true });
const fichiers = [
  [join(tesseract, 'dist', 'worker.min.js'), 'worker.min.js'],
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']
    .map((f) => [join(core, f), f]),
];
for (const [source, nom] of fichiers) copyFileSync(source, join(cible, nom));
console.log(`Tesseract : ${fichiers.length} fichiers copiés dans public/tesseract/`);
