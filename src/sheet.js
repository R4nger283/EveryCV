// From the data to finished pages.
//
// A CV is turned into "blocks" (a heading, the first lines of a job, one bullet...). They are put on
// a page one by one until the page is full, then the next page begins. What the preview shows is
// therefore exactly what the PDF contains.

// ---------------------------------------------------------------- colours

const toRgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const toHex = rgb => '#' + rgb.map(part => Math.round(part).toString(16).padStart(2, '0')).join('');
const mix = (a, b, share) => { const x = toRgb(a), y = toRgb(b); return toHex(x.map((part, i) => part + (y[i] - part) * share)); };

function brightness(hex) {
  const [r, g, b] = toRgb(hex).map(part => { const v = part / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };

/** All colours of a page come from the one the user picked. They stay readable even if that one is pale. */
function pageColors(color) {
  let ink = color;
  while (contrast(ink, '#ffffff') < 4.6) ink = mix(ink, '#000000', 0.08);
  const on = contrast('#ffffff', color) >= 4.5 || contrast('#ffffff', color) > contrast('#14181a', color) ? '#ffffff' : '#14181a';
  let soft = mix(on, color, 0.22);
  if (contrast(soft, color) < 4.5) soft = on;
  return { '--ink': ink, '--fill': color, '--on': on, '--on-soft': soft, '--on-line': mix(on, color, 0.62) };
}

// ---------------------------------------------------------------- text

/** Makes pasted text predictable: joined accents, no invisible characters, ordinary spaces. */
const tidy = text => String(text)
  .normalize('NFC')
  .replace(/[\uD800-\uDFFF]/gu, '') // halves of a character
  .replace(/[\u00AD\u200B\u2060\uFEFF]/g, '')
  .replace(/([\u0000-\u024F])[\u200C\u200D]+/g, '$1')
  .replace(/[\t\u00A0\u2000-\u200A\u202F]/g, ' ')
  .replace(/ {2,}/g, ' ')
  .trim();

const LINE_END = /\r\n|\r|\n|\u2028|\u2029/;
const tidyLines = text => String(text).split(LINE_END).map(tidy).filter(Boolean);

function showDate(date, words) {
  const [year, month] = date.split('-');
  if (!/^\d{4}$/.test(year)) return '';
  return month ? fill(words.date, { year, month: words.months[month - 1], mm: month, m: Number(month) }) : year;
}

function showPeriod(item, words) {
  const from = showDate(item.from, words);
  const to = item.now ? words.now : showDate(item.to, words);
  return from && to && from !== to ? `${from} – ${to}` : from || to;
}

function webLink(value, home) {
  const bare = value.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
  if (!bare || /\s/.test(bare)) return { text: value };
  const full = home && !/[./]/.test(bare) ? `${home}/${bare}` : bare;
  if (!/^[^/]+\.[^/]{2,}/.test(full)) return { text: value };
  const scheme = /^http:\/\//i.test(value) ? 'http://' : 'https://';
  return { text: full, href: scheme + (/^(https?:\/\/)?www\./i.test(value) ? 'www.' : '') + full };
}

/** Email, phone and so on, split into the ways to reach the person and the facts about them. */
function personParts(cv, words) {
  const { person } = cv;
  const contact = [], personal = [];
  const add = (kind, value, link = {}, label) => {
    if (!value) return;
    (PERSONAL_KINDS.includes(kind) ? personal : contact).push({ kind, label: label || extraName(kind, words), text: value, ...link });
  };
  const email = tidy(person.email), phone = tidy(person.phone);
  add('email', email, /^[^\s@]+@[^\s@]+$/.test(email) ? { href: `mailto:${email}` } : {});
  add('phone', phone, /\d{5}/.test(phone.replace(/\D/g, '')) ? { href: `tel:${phone.replace(/(?!^\+)\D/g, '')}` } : {});
  add('city', tidy(person.city));
  for (const extra of person.extras) {
    const value = tidy(extra.value);
    const homes = { linkedin: 'linkedin.com/in', github: 'github.com', website: '' };
    if (value) add(extra.kind, value, extra.kind in homes ? webLink(value, homes[extra.kind]) : {}, extra.kind === 'other' ? tidy(extra.label) : '');
  }
  return { contact, personal };
}

/** Addresses and numbers are read from left to right in every language. */
const linked = part => (part.href ? h('a', { href: part.href, tabindex: '-1', dir: 'ltr' }, part.text) : h('span', { dir: part.kind === 'phone' ? 'ltr' : null }, part.text));

// ---------------------------------------------------------------- blocks

/** keep: must not be the last thing on a page. text: the element whose words may continue on the next page. */
const block = (className, ...children) => ({ el: h('div', { class: 'b ' + className }, ...children), keep: false, text: null });
const heading = text => ({ el: h('h2', { class: 'b' }, text), keep: true, text: null });

function paragraph(className, words, dot = false) {
  const text = h('div', { class: 't' }, words);
  return {
    el: h('div', { class: 'b ' + className }, dot && h('span', { class: 'dot' }, '•'), text),
    keep: false,
    text,
    rest: more => paragraph(className.replace(/ ?\bmore\b/, '') + ' more', more),
  };
}

function textBlocks(text, extra = '') {
  return tidyLines(text).map(line => {
    const bullet = line.match(/^[-–—•*·・●○■□◆▪◦‣]\s*(\S.*)$/);
    return bullet && !/^-\d/.test(line) ? paragraph('li' + extra, bullet[1], true) : paragraph('p' + extra, line);
  });
}

const inRows = (cells, perRow) => {
  const rows = [];
  for (let at = 0; at < cells.length; at += perRow) rows.push(cells.slice(at, at + perRow));
  return rows;
};

function sectionBlocks(section, words, narrow, language) {
  const items = section.items.filter(item => !itemIsBlank(item));

  switch (section.kind) {
    case 'interest':
    case 'custom':
      return items.flatMap(item => textBlocks(item.text));

    case 'skill':
    case 'language': {
      const cells = items.filter(item => tidy(item.name)).map(item => ({ name: tidy(item.name), level: levelText(section.kind, item.level, words), step: Number(item.level) }));
      if (narrow) {
        return cells.map(cell => block('pair',
          h('div', { class: 'name' }, cell.name),
          cell.level && (section.kind === 'skill'
            ? h('div', { class: 'bar' }, [1, 2, 3, 4].map(step => h('i', { class: step <= cell.step ? 'on' : '' })))
            : h('div', { class: 'level' }, cell.level))));
      }
      if (!cells.some(cell => cell.level)) return cells.length ? [paragraph('p', listed(cells.map(cell => cell.name), language))] : [];
      return inRows(cells, 3).map(row => block('cells three', row.map(cell =>
        h('div', null, h('div', { class: 'name' }, cell.name), cell.level && h('div', { class: 'level' }, cell.level)))));
    }

    case 'reference':
      return inRows(items, 2).map(row => block('cells two', row.map(item => h('div', null,
        h('div', { class: 'name' }, tidy(item.name)),
        tidy(item.place) && h('div', { class: 'place' }, tidy(item.place)),
        tidy(item.link) && h('div', { class: 'level' }, tidy(item.link))))));

    default:
      return items.flatMap(item => {
        const place = listed([tidy(item.place), tidy(item.city)], language);
        const name = tidy(item.name);
        const link = tidy(item.link) && webLink(tidy(item.link));
        const date = showPeriod(item, words);
        const lines = textBlocks(item.text);
        const head = (name || place || date || link) && block('entry',
          h('div', { class: 'row' },
            h('div', { class: 'name' }, name || place),
            date && h('div', { class: 'date' }, date)),
          name && place && h('div', { class: 'place' }, place),
          link && h('div', { class: 'link' }, linked(link)));
        if (!head) return lines;
        head.keep = lines.length > 0;
        return [head, ...lines];
      });
  }
}

/** "Good" for a skill, "Intermediate (B1)" for a language. */
function levelText(kind, level, words) {
  if (!level) return '';
  if (kind === 'skill') return words.skillLevels[level];
  return words.languageLevels[level] + (level === 'native' ? '' : ` (${level})`);
}

const sectionTitle = (section, words) => tidy(section.title) || words.sections[section.kind];

// ---------------------------------------------------------------- the five designs

const TEMPLATE_FONT = { plain: 'sans', side: 'sans', split: 'round', band: 'round', classic: 'serif' };
// The last ones are for letters our fonts do not have, such as Arabic and Chinese.
const FONT_FAMILY = { sans: '"CV Sans", system-ui, sans-serif', serif: '"CV Serif", "CV Sans", serif', round: '"CV Round", "CV Sans", system-ui, sans-serif' };
const ASIDE_KINDS = ['skill', 'language', 'interest'];

function photoBox(photo, ratio) {
  if (!photo) return null;
  // The picture always covers its frame; zoom and position come from the user.
  const scale = Math.max(ratio / photo.width, 1 / photo.height) * photo.zoom;
  const width = photo.width * scale / ratio, height = photo.height * scale;
  const img = h('img', { src: photo.data, alt: '' });
  for (const [name, value] of [['width', width], ['height', height], ['left', (1 - width) * photo.x], ['top', (1 - height) * photo.y]]) {
    img.style.setProperty(name, `${value * 100}%`);
  }
  return h('div', { class: 'photo' }, img);
}

/** Describes a CV as columns of blocks plus a function that makes an empty page for them. */
function design(cv) {
  const { template, language } = cv.look;
  const words = LANGUAGES[language].cv;
  const { contact, personal } = personParts(cv, words);
  const person = { name: tidy(cv.person.name), title: tidy(cv.person.title) };
  const { photo } = cv.person;
  // Three of the designs show it right under the name, larger and without a heading. In "split" it is
  // then part of the header, which cannot continue on a second page, so a very long one stays a section.
  const isLead = template === 'plain' || template === 'side' || (template === 'split' && cv.summary.length < 900 && (person.name || person.title));
  const summary = textBlocks(cv.summary, isLead ? ' lead' : '');

  const titleOf = template === 'classic' ? text => heading(inCapitals(text, language)) : heading;
  const names = () => [
    person.name && h('h1', null, person.name),
    person.title && h('div', { class: 'title' }, person.title),
  ];
  const contactLine = () => contact.length > 0 && h('div', { class: 'contact' }, contact.map(linked));
  const personalLine = () => personal.length > 0 && h('div', { class: 'contact facts' },
    personal.map(part => h('span', null, labelled(part.label, part.text, language))));
  const stacked = parts => parts.map(part => block('fact',
    h('div', { class: 'level' }, part.label), h('div', { class: 'value' }, linked(part))));

  const withTitle = (title, blocks) => (blocks.length ? [titleOf(title), ...blocks] : []);
  const sections = (list, narrow) => list.flatMap(section => withTitle(sectionTitle(section, words), sectionBlocks(section, words, narrow, language)));
  const headerIsNeeded = person.name || person.title || contact.length || personal.length || photo;

  if (template === 'side' || template === 'band') {
    const isAside = section => ASIDE_KINDS.includes(section.kind);
    const main = sections(cv.sections.filter(section => !isAside(section)), false);
    const aside = sections(cv.sections.filter(isAside), true);

    if (template === 'side') {
      const top = person.name || person.title ? [block('head', names())] : [];
      return {
        flows: [
          [...top, ...summary, ...main],
          [...withTitle(words.contact, stacked(contact)), ...withTitle(words.personal, stacked(personal)), ...aside],
        ],
        page: index => {
          const first = h('div', { class: 'col' }), second = h('div', { class: 'col' });
          const picture = index === 0 && photoBox(photo, 1);
          return { parts: [h('div', { class: 'main' }, first), h('div', { class: 'aside' }, picture, second)], columns: [first, second] };
        },
      };
    }
    return {
      flows: [
        [...withTitle(words.summary, summary), ...main],
        [...withTitle(words.personal, stacked(personal)), ...aside],
      ],
      page: index => {
        const first = h('div', { class: 'col' }), second = h('div', { class: 'col' });
        const band = index === 0 && headerIsNeeded && h('div', { class: 'band' }, h('div', { class: 'who' }, names(), contactLine()), photoBox(photo, 0.8));
        return { parts: [band, h('div', { class: 'body' }, first, second)], columns: [first, second] };
      },
    };
  }

  const single = flow => ({
    flows: [flow],
    page: () => { const column = h('div', { class: 'col' }); return { parts: [column], columns: [column] }; },
  });

  if (template === 'split') {
    // The heading stands to the left of the first block of its section.
    const beside = (title, blocks) => blocks.map((part, at) => (at ? part : { ...part, el: h('div', { class: 'b beside' }, title, part.el) }));
    const flow = [];
    if (headerIsNeeded) {
      const left = h('div', { class: 'left' }, photoBox(photo, 0.8),
        contact.length > 0 && h('div', { class: 'list' }, contact.map(part => h('div', null, linked(part)))),
        personal.length > 0 && h('div', { class: 'list level' }, personal.map(part => h('div', null, labelled(part.label, part.text, language)))));
      flow.push(block('beside head', left, h('div', null, names(), isLead && summary.map(part => part.el))));
    }
    if (summary.length && !isLead) flow.push(...beside(h('h2', null, words.summary), summary));
    for (const section of cv.sections) {
      const blocks = sectionBlocks(section, words, false, language);
      if (blocks.length) flow.push(...beside(h('h2', null, sectionTitle(section, words)), blocks));
    }
    return single(flow);
  }

  const head = headerIsNeeded ? [block('head', h('div', { class: 'who' }, names(), contactLine(), personalLine()), photoBox(photo, 0.8))] : [];
  return single([
    ...head,
    ...(template === 'plain' ? summary : withTitle(words.summary, summary)),
    ...sections(cv.sections, false),
  ]);
}

/** The cover letter below the name: who it is for, what it is about, and the text the way it was typed. */
function letterBlocks(cv) {
  const { letter } = cv, usual = usualWords(cv.look);
  const said = key => tidy(letter[key] ?? usual[key]);
  const to = tidyLines(letter.to), date = said('date'), subject = tidy(letter.subject);
  const greeting = said('greeting'), closing = said('closing'), name = tidy(cv.person.name);
  const blocks = [];
  const add = (part, keep = false) => blocks.push({ ...part, keep });
  if (subject) add(block('subject', subject), true);
  if (greeting) add(block('p gap', greeting), true);
  // An empty line makes a new paragraph, a single line break only a new line.
  let gap = true;
  for (const line of letter.text.split(LINE_END)) {
    const [part] = textBlocks(line, gap ? ' gap' : '');
    if (part) add(part);
    gap = !part;
  }
  if (closing) add(block('p closing', closing), Boolean(name));
  if (name) add(block('sign', name));

  if (!to.length && !date) return blocks;
  const meta = [h('div', null, to.map(line => h('div', null, line))), date && h('div', { class: 'date' }, date)];
  if (cv.look.template !== 'split') return [block('meta', meta), ...blocks];
  // There is a column for this, next to the text.
  const [first = block('p'), ...others] = blocks;
  return [{ ...first, el: h('div', { class: 'b beside' }, h('div', { class: 'meta' }, meta), first.el) }, ...others];
}

/** A letter begins like the CV, but only says how to reach the person: the photo and the facts are in the CV. */
function designLetter(cv) {
  const { person } = cv;
  const extras = person.extras.filter(extra => !PERSONAL_KINDS.includes(extra.kind));
  const plan = design({ ...cv, summary: '', sections: [], person: { ...person, photo: null, extras } });
  plan.flows[0].push(...letterBlocks(cv));
  return plan;
}

// ---------------------------------------------------------------- filling the pages

const overflows = column => column.scrollHeight > column.clientHeight + 1;

// Chinese and Japanese have no spaces, so there every letter counts as a word, together with the full stop or bracket after it.
const WORD = /(?:[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[^\s\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]+)[、。，．！？：；・ー）」』】〕〉》]*\s*/gu;

/** Leaves as many words of the block as fit in the column and returns a block with the remaining ones. */
function splitText(part, column, alone) {
  const { text } = part;
  if (!text) return null;
  const all = text.textContent;
  const words = all.match(WORD) || [];
  const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
  const lineCount = () => Math.round(text.getBoundingClientRect().height / lineHeight);
  const show = count => { text.textContent = words.slice(0, count).join('').trimEnd(); };
  const largest = fits => {
    let low = 0, high = words.length - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; show(middle); if (fits()) low = middle; else high = middle - 1; }
    return low;
  };

  const total = lineCount();
  let count = largest(() => !overflows(column));
  // No single line may be left behind at the bottom of a page or at the top of the next one.
  if (count && !alone) {
    show(count);
    if (total - lineCount() < 2) count = largest(() => !overflows(column) && lineCount() <= total - 2);
    show(count);
    if (lineCount() < 2) count = 0;
  }
  if (!count) { text.textContent = all; return null; }
  show(count);
  return part.rest(words.slice(count).join(''));
}

function fillColumns(blocks, columnAt) {
  const waiting = [...blocks];
  let index = 0, column = columnAt(0), placed = [];
  while (waiting.length) {
    const part = waiting.shift();
    column.append(part.el);
    placed.push(part);
    if (!overflows(column)) continue;

    const rest = splitText(part, column, placed.length === 1);
    if (rest) waiting.unshift(rest);
    else if (placed.length > 1) {
      // Move it to the next page, together with the headings right above it.
      let from = placed.length - 1;
      while (from > 0 && placed[from - 1].keep) from--;
      if (from === 0) from = placed.length - 1;
      const moving = placed.splice(from);
      for (const { el } of moving) el.remove();
      waiting.unshift(...moving);
    }
    if (waiting.length) { index++; column = columnAt(index); placed = []; }
  }
}

/** Which part of a CV holds the size and the spacing: the letter has its own, so that each can be made to fit one page. */
const sizesOf = part => (part === 'letter' ? 'letter' : 'look');

/**
 * Returns the finished pages of the CV or of the letter that goes with it (part: "cv" or "letter").
 * They are laid out inside `host`, which must be in the document at real size.
 */
function layOut(cv, host, part = 'cv') {
  const plan = part === 'letter' ? designLetter(cv) : design(cv);
  const { look } = cv, { size, gap } = cv[sizesOf(part)];
  const pages = [];
  const pageAt = index => {
    while (pages.length <= index) {
      const { parts, columns } = plan.page(pages.length);
      const el = h('div', { class: `sheet t-${look.template} ${look.paper} ${part}`, lang: look.language, dir: directionOf(look.language) }, ...parts);
      for (const [name, value] of Object.entries(pageColors(look.color))) el.style.setProperty(name, value);
      el.style.setProperty('--k', size / 100);
      el.style.setProperty('--g', GAPS[gap]);
      el.style.setProperty('font-family', FONT_FAMILY[look.font || TEMPLATE_FONT[look.template]]);
      host.append(el);
      pages.push({ el, columns });
    }
    return pages[index];
  };
  pageAt(0);
  plan.flows.forEach((blocks, at) => fillColumns(blocks, index => pageAt(index).columns[at]));
  if (pages.length > 1) {
    pages.forEach(({ el }, index) => el.append(h('div', { class: 'number' },
      h('span', null, tidy(cv.person.name)), h('span', null, `${index + 1}/${pages.length}`))));
  }
  return pages.map(page => page.el);
}

/** The largest text, then the loosest spacing, that brings everything onto one page; null if nothing does. */
function fitOnePage(cv, host, part) {
  const sizes = sizesOf(part);
  const count = change => {
    const pages = layOut({ ...cv, [sizes]: { ...cv[sizes], ...change } }, host, part);
    for (const page of pages) page.remove();
    return pages.length;
  };
  const { size, gap } = cv[sizes];
  const tries = [];
  for (let now = size; now >= Math.min(size, 94); now -= SIZE.step) tries.push({ size: now, gap });
  for (let now = size; now >= SIZE.min; now -= SIZE.step) tries.push({ size: now, gap: 'tight' });
  return tries.find(change => count(change) === 1) || null;
}
