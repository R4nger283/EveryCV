// A very small PDF reader, just enough to check the files pdf.js makes: text, links, page count.
import { inflateSync } from 'node:zlib';

export function readPdf(bytes) {
  const file = Buffer.from(bytes);
  const latin = file.toString('latin1');
  if (!latin.startsWith('%PDF-1.7') || !latin.trimEnd().endsWith('%%EOF')) throw new Error('not a complete PDF');

  // Every object must start exactly where the table at the end says.
  const table = Number(latin.match(/startxref\n(\d+)\n%%EOF\s*$/)[1]);
  const rows = [...latin.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map(row => Number(row[1]));
  const objects = new Map(rows.map((start, index) => {
    const id = index + 1, opening = `${id} 0 obj\n`;
    if (latin.slice(start, start + opening.length) !== opening) throw new Error(`object ${id} is not at ${start}`);
    const head = latin.slice(start + opening.length, latin.indexOf('\nendobj', start));
    const length = head.match(/\/Length (\d+) >>\nstream\n/);
    if (!length) return [id, { head }];
    const from = start + opening.length + length.index + length[0].length;
    const raw = file.subarray(from, from + Number(length[1]));
    if (latin.slice(from + raw.length, from + raw.length + 10) !== '\nendstream') throw new Error(`stream ${id} has a wrong length`);
    const dictionary = head.slice(0, length.index);
    return [id, { head: dictionary, data: dictionary.includes('/FlateDecode') ? inflateSync(raw) : raw }];
  }));

  const get = reference => objects.get(Number(reference));
  const unhex = hex => (hex.match(/.{4}/g) || []).map(code => String.fromCharCode(parseInt(code, 16))).join('');
  const pages = [...objects.values()].filter(object => /\/Type \/Page /.test(object.head));
  const resources = get(pages[0].head.match(/\/Resources (\d+)/)[1]).head;
  const letters = {};
  for (const [, key, id] of resources.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const map = get(get(id).head.match(/\/ToUnicode (\d+)/)[1]).data.toString('latin1');
    letters[key] = Object.fromEntries([...map.matchAll(/^<(\w{4})> <(\w+)>$/gm)].map(([, glyph, text]) => [glyph, unhex(text)]));
  }

  return {
    title: unhex(latin.match(/\/Title <FEFF(\w*)>/)[1]),
    fonts: [...new Set([...latin.matchAll(/\/FontName \/(\S+)/g)].map(match => match[1]))],
    pictures: (latin.match(/\/Subtype \/Image/g) || []).length,
    pages: pages.map(page => {
      const content = get(page.head.match(/\/Contents (\d+)/)[1]).data.toString('latin1');
      const lines = [...content.matchAll(/\/(F\d+) ([\d.]+) Tf 1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm \[(.*?)\] TJ/g)].map(([, key, size, x, y, shown]) => ({
        size: Number(size), x: Number(x), y: Number(y),
        text: [...shown.matchAll(/<(\w*)>/g)].flatMap(([, hex]) => hex.match(/.{4}/g) || []).map(glyph => letters[key][glyph] ?? '\uFFFD').join(''),
      }));
      const links = [...(page.head.match(/\/Annots \[(.*?)\]/)?.[1] || '').matchAll(/(\d+) 0 R/g)].map(([, id]) => get(id).head.match(/\/URI \((.*)\) >> >>/)[1]);
      return { lines, links, text: lines.map(line => line.text).join('\n') };
    }),
  };
}
