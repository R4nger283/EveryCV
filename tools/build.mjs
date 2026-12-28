// Puts everything into one file that works by double-clicking it: dist/EveryCV.html
// The same file is the website (GitHub Pages shows the docs folder): docs/index.html
//   node tools/build.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...path) => readFileSync(join(root, 'src', ...path), 'utf8').replace(/\r\n/g, '\n');
const SCRIPTS = ['language.js', 'model.js', 'store.js', 'dom.js', 'sheet.js', 'pdf.js', 'form.js', 'app.js'];

export function build() {
  const fonts = Object.fromEntries(readdirSync(join(root, 'src', 'fonts')).filter(name => name.endsWith('.ttf')).sort()
    .map(name => [name.replace('.ttf', ''), readFileSync(join(root, 'src', 'fonts', name)).toString('base64')]));
  const languages = Object.fromEntries(readdirSync(join(root, 'src', 'languages')).filter(name => name.endsWith('.json'))
    .map(name => [name.replace('.json', ''), JSON.parse(read('languages', name))])
    .sort(([, a], [, b]) => new Intl.Collator('en').compare(a.name, b.name)));
  const style = `\n${read('sheet.css')}\n${read('style.css')}`;
  const script = `'use strict';\n(() => {\nconst CV_FONTS = ${JSON.stringify(fonts)};\nconst LANGUAGES = ${JSON.stringify(languages)};\n${SCRIPTS.map(name => read(name)).join('\n')}})();\n`;
  if (/<\/script/i.test(script)) throw new Error('a script contains </script>');

  // The browser itself makes sure that nothing the user types can be sent anywhere:
  // no connections, no forms, and no code other than exactly this script.
  const hash = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  const policy = `default-src 'none'; script-src ${hash(script)}; style-src ${hash(style)}; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`;

  const notice = '<!--\n  EveryCV, MIT License, Copyright (c) 2026 R4nger283\n'
    + '  Fonts: cut-down copies of Source Sans 3, Source Serif 4 (Adobe) and Commissioner (The Commissioner Project Authors), SIL Open Font License 1.1, https://openfontlicense.org\n-->\n';
  const page = read('index.html')
    .replace('<head>\n', () => `<head>\n${notice}`)
    .replace('<!--policy-->', () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace('<!--style-->', () => `<style>${style}</style>`)
    .replace('<!--script-->', () => `<script>${script}</script>`);
  const [target, website] = [join(root, 'dist', 'EveryCV.html'), join(root, 'docs', 'index.html')];
  for (const file of [target, website]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page);
  }
  return { target, address: pathToFileURL(target).href, size: Buffer.byteLength(page) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { target, size } = build();
  console.log(`${target}  ${Math.round(size / 1024)} KB`);
}
