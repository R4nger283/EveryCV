// Turns finished pages into a PDF file, without the print dialog.
//
// The browser has already placed everything, so the positions are read back and written into the
// file: backgrounds, solid borders, pictures, text and links. The text stays real text (it can be
// searched, copied and read by the programs companies use to scan CVs).

const PT = 0.75; // one CSS pixel in points

/** The CV has letters none of the fonts contain (Arabic, Chinese, emoji...). The print dialog can still do it. */
class MissingLetters extends Error {
  constructor(letters) {
    super('missing letters');
    this.letters = letters.slice(0, 8).join(' ') + (letters.length > 8 ? ' …' : '');
  }
}

/** A plain loop, because Uint8Array.from() with a function takes ten times as long. */
function readBase64(base64) {
  const text = atob(base64), bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
  return bytes;
}

const ruler = document.createElement('canvas').getContext('2d');

/** Reads what a PDF needs to know about a TrueType font. */
class TrueType {
  constructor(name, bytes, family, weight) {
    this.name = name;
    this.css = `${weight} 1000px "${family}"`;
    this.pairs = new Map();
    this.bytes = bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tables = {};
    for (let at = 12, left = view.getUint16(4); left > 0; at += 16, left--) {
      tables[String.fromCharCode(...bytes.subarray(at, at + 4))] = view.getUint32(at + 8);
    }
    const { head, hhea, hmtx, cmap } = tables;
    this.em = view.getUint16(head + 18);
    this.box = [36, 38, 40, 42].map(at => view.getInt16(head + at) * 1000 / this.em);
    this.ascent = view.getInt16(hhea + 4) / this.em;
    this.descent = view.getInt16(hhea + 6) / this.em;

    const measured = view.getUint16(hhea + 34);
    this.width = glyph => view.getUint16(hmtx + Math.min(glyph, measured - 1) * 4) * 1000 / this.em;

    this.glyphs = new Map();
    for (let i = 0; i < view.getUint16(cmap + 2); i++) {
      const table = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
      if (view.getUint16(table) !== 4) continue;
      const doubled = view.getUint16(table + 6);
      const ends = table + 14, starts = ends + doubled + 2, deltas = starts + doubled, offsets = deltas + doubled;
      for (let s = 0; s < doubled; s += 2) {
        const offset = view.getUint16(offsets + s);
        for (let code = view.getUint16(starts + s); code <= view.getUint16(ends + s) && code !== 0xFFFF; code++) {
          let glyph = offset ? view.getUint16(offsets + s + offset + (code - view.getUint16(starts + s)) * 2) : code;
          if (glyph) glyph = (glyph + view.getUint16(deltas + s)) & 0xFFFF;
          if (glyph) this.glyphs.set(code, glyph);
        }
      }
      break;
    }
  }
}

/** How much closer (negative) or further apart two letters stand than their widths say, in 1/1000 of the size. */
function kerning(font, first, second) {
  const pair = first + second;
  if (!font.pairs.has(pair)) {
    ruler.font = font.css;
    ruler.fontKerning = 'normal';
    const width = text => ruler.measureText(text).width;
    font.pairs.set(pair, Math.round(width(pair) - width(first) - width(second)));
  }
  return font.pairs.get(pair);
}

/** Collects the numbered objects of a PDF file and writes them out. */
class PdfFile {
  constructor() { this.objects = []; }

  /** Reserves a number, so that objects can point at each other before they are written. */
  reserve() { return this.objects.push(null); }
  set(id, body) { this.objects[id - 1] = [body]; return id; }
  add(body) { return this.set(this.reserve(), body); }

  async addStream(entries, data, packed = false) {
    let bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    if (!packed && typeof CompressionStream === 'function') {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      entries += ' /Filter /FlateDecode';
    }
    return this.objects.push([`<< ${entries} /Length ${bytes.length} >>\nstream\n`, bytes, '\nendstream']);
  }

  finish(root, info) {
    const encoder = new TextEncoder();
    const parts = [];
    let length = 0;
    const write = part => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; parts.push(bytes); length += bytes.length; };
    write('%PDF-1.7\n');
    write(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // tells file transfer programs that this is not plain text
    const starts = this.objects.map((object, index) => {
      const start = length;
      write(`${index + 1} 0 obj\n`);
      object.forEach(write);
      write('\nendobj\n');
      return start;
    });
    const table = length;
    write(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n`);
    for (const start of starts) write(`${String(start).padStart(10, '0')} 00000 n \n`);
    write(`trailer\n<< /Size ${starts.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${table}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }
}

const num = value => String(Math.round(value * 1000) / 1000);
const hex4 = value => value.toString(16).toUpperCase().padStart(4, '0');
const utf16 = text => [...Array(text.length).keys()].map(i => hex4(text.charCodeAt(i))).join('');
const pdfText = text => `<FEFF${utf16(text)}>`;

function readColor(css) {
  const parts = (css.match(/[\d.]+/g) || []).map(Number);
  return css.startsWith('rgb') && (parts[3] ?? 1) > 0 ? parts.slice(0, 3).map(part => num(part / 255)).join(' ') : null;
}

/** Walks through one page and returns its drawing commands and its links. */
class PagePainter {
  constructor(sheet, fontFor, pictureFor) {
    this.sheet = sheet;
    this.origin = sheet.getBoundingClientRect();
    const { width, height } = PAPERS[sheet.classList.contains('us') ? 'us' : 'a4'];
    [this.width, this.height] = [width, height].map(part => part * 72 / 25.4);
    this.fontFor = fontFor;
    this.pictureFor = pictureFor;
    this.commands = [];
    this.links = [];
    this.missing = new Set();
    this.element(sheet);
  }

  x(value) { return (value - this.origin.left) * PT; }
  y(value) { return this.height - (value - this.origin.top) * PT; }
  box({ left, bottom, width, height }) { return `${num(this.x(left))} ${num(this.y(bottom))} ${num(width * PT)} ${num(height * PT)}`; }

  element(el) {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const fill = readColor(style.backgroundColor);
    if (fill && el !== this.sheet) this.commands.push(`${fill} rg ${this.box(rect)} re f`);

    const top = parseFloat(style.borderTopWidth), bottom = parseFloat(style.borderBottomWidth);
    if (top) this.commands.push(`${readColor(style.borderTopColor)} rg ${this.box({ left: rect.left, bottom: rect.top + top, width: rect.width, height: top })} re f`);
    if (bottom) this.commands.push(`${readColor(style.borderBottomColor)} rg ${this.box({ left: rect.left, bottom: rect.bottom, width: rect.width, height: bottom })} re f`);

    if (el.tagName === 'IMG') {
      const frame = el.parentElement.getBoundingClientRect();
      this.commands.push(`q ${this.box(frame)} re W n ${num(rect.width * PT)} 0 0 ${num(rect.height * PT)} ${num(this.x(rect.left))} ${num(this.y(rect.bottom))} cm /${this.pictureFor(el.src)} Do Q`);
      return;
    }
    if (el.tagName === 'A') for (const part of el.getClientRects()) this.links.push({ href: el.getAttribute('href'), rect: part });
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) this.text(child, style);
      else if (child.nodeType === Node.ELEMENT_NODE) this.element(child);
    }
  }

  /**
   * One command per line of text. The browser says where a line begins and which letters are on it. The
   * distances between the letters are worked out from the font, because Safari reports whole pixels only.
   */
  text(node, style) {
    const family = style.fontFamily, weight = Number(style.fontWeight) >= 550 ? 600 : 400;
    const pixels = parseFloat(style.fontSize), size = pixels * PT;
    const color = readColor(style.color);
    const spacing = (parseFloat(style.letterSpacing) || 0) * PT;
    const range = document.createRange();
    let run = null;
    const finish = () => {
      if (!run) return;
      this.commands.push(`BT ${color} rg /${run.font.key} ${num(size)} Tf 1 0 0 1 ${num(run.x)} ${num(run.y)} Tm [${run.out}>] TJ ET`);
      run = null;
    };

    let at = 0;
    for (const letter of node.data) {
      range.setStart(node, at);
      at += letter.length;
      range.setEnd(node, at);
      const rect = [...range.getClientRects()].find(part => part.width > 0);
      if (!rect) continue; // a space at the end of a line
      const code = letter.codePointAt(0);
      const font = this.fontFor(family, weight, code);
      if (!font) { this.missing.add(letter); continue; }
      const glyph = font.glyphs.get(code);
      font.used.set(glyph, letter);

      const seen = this.x(rect.left);
      if (run && (run.font !== font || Math.abs(rect.top - run.top) > 1 || seen < run.end - size)) finish();
      if (!run) {
        // Browsers put the baseline on the ascent rounded to a whole pixel.
        run = { font, top: rect.top, x: seen, y: this.y(rect.top + Math.round(font.ascent * pixels)), end: seen, last: '', out: '<' };
      } else {
        let gap = spacing + kerning(font, run.last, letter) * size / 1000;
        // Should the browser have placed it differently after all, its word counts.
        if (Math.abs(seen - run.end - gap) > 1.2 * PT) gap = seen - run.end;
        const shift = Math.round(-gap * 1000 / size);
        if (shift) { run.out += `>${shift}<`; run.end -= shift * size / 1000; }
      }
      run.out += hex4(glyph);
      run.end += font.width(glyph) * size / 1000;
      run.last = letter;
    }
    finish();
  }
}

/**
 * sheets: page elements laid out in the document at real size.
 * fonts: { 'CV Sans': { 400: TrueType, 600: TrueType }, ... }
 */
async function makePdf(sheets, fonts, { title, author, language }) {
  const file = new PdfFile();
  const usedFonts = [], pictures = new Map();

  const fontFor = (family, weight, code) => {
    for (const name of family.split(',').map(part => part.trim().replace(/["']/g, ''))) {
      const font = fonts[name] && fonts[name][weight];
      if (!font || !font.glyphs.has(code)) continue;
      if (!usedFonts.includes(font)) { usedFonts.push(font); font.used = new Map(); font.key = `F${usedFonts.length}`; }
      return font;
    }
    return null;
  };
  const pictureFor = source => {
    if (!pictures.has(source)) pictures.set(source, `P${pictures.size + 1}`);
    return pictures.get(source);
  };

  const painted = sheets.map(sheet => new PagePainter(sheet, fontFor, pictureFor));
  const missing = new Set(painted.flatMap(page => [...page.missing]));
  if (missing.size) throw new MissingLetters([...missing]);

  const fontList = [];
  for (const font of usedFonts) fontList.push(`/${font.key} ${await addFont(file, font)} 0 R`);
  const pictureList = [];
  for (const [source, key] of pictures) pictureList.push(`/${key} ${await addPicture(file, source)} 0 R`);
  const resources = file.add(`<< /Font << ${fontList.join(' ')} >> /XObject << ${pictureList.join(' ')} >> >>`);

  const tree = file.reserve();
  const pages = [];
  for (const page of painted) {
    const content = await file.addStream('', page.commands.join('\n'));
    const links = page.links.map(({ href, rect }) => file.add(
      `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${[page.x(rect.left), page.y(rect.bottom), page.x(rect.right), page.y(rect.top)].map(num).join(' ')}]`
      + ` /A << /S /URI /URI (${encodeURI(href).replace(/[\\()]/g, '\\$&')}) >> >>`));
    pages.push(file.add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources ${resources} 0 R /Contents ${content} 0 R`
      + ` /Annots [${links.map(id => `${id} 0 R`).join(' ')}] >>`));
  }
  file.set(tree, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(id => `${id} 0 R`).join(' ')}] >>`);
  const root = file.add(`<< /Type /Catalog /Pages ${tree} 0 R /Lang (${language}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  const now = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const info = file.add(`<< /Title ${pdfText(title)} /Author ${pdfText(author)} /Creator ${pdfText(NAME)} /CreationDate (D:${now}Z) >>`);
  return file.finish(root, info);
}

async function addFont(file, font) {
  const data = await file.addStream(`/Length1 ${font.bytes.length}`, font.bytes);
  const name = '/' + font.name;
  const glyphs = [...font.used.keys()].sort((a, b) => a - b);
  const descriptor = file.add(`<< /Type /FontDescriptor /FontName ${name} /Flags 4 /FontBBox [${font.box.map(num).join(' ')}] /ItalicAngle 0`
    + ` /Ascent ${num(font.ascent * 1000)} /Descent ${num(font.descent * 1000)} /CapHeight 660 /StemV 80 /FontFile2 ${data} 0 R >>`);
  const inner = file.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >>`
    + ` /FontDescriptor ${descriptor} 0 R /CIDToGIDMap /Identity /DW 500 /W [${glyphs.map(glyph => `${glyph} [${num(font.width(glyph))}]`).join(' ')}] >>`);

  // Which letter each glyph stands for. Without this, copied text would be gibberish.
  const lines = glyphs.map(glyph => `<${hex4(glyph)}> <${utf16(font.used.get(glyph))}>`);
  const groups = [];
  for (let at = 0; at < lines.length; at += 100) {
    const group = lines.slice(at, at + 100);
    groups.push(`${group.length} beginbfchar\n${group.join('\n')}\nendbfchar`);
  }
  const letters = await file.addStream('', '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'
    + '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n'
    + `1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${groups.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`);
  return file.add(`<< /Type /Font /Subtype /Type0 /BaseFont ${name} /Encoding /Identity-H /DescendantFonts [${inner} 0 R] /ToUnicode ${letters} 0 R >>`);
}

/** Photos are stored as JPEG, and a PDF takes a JPEG as it is. */
async function addPicture(file, source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const bytes = readBase64(source.split(',')[1]);
  return file.addStream(`/Type /XObject /Subtype /Image /Width ${image.naturalWidth} /Height ${image.naturalHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, bytes, true);
}
