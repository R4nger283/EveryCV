// The left side: everything the user fills in and picks, and the list of CVs.
//
// Typing changes the CV object and calls touch(). Only when the form itself changes shape (a job is
// added, moved, opened) is it built again, through rebuild().

/** The fields each kind of section has and what they are called. */
const kindFields = kind => ({
  work: { name: say.position, place: say.company, city: terms.extras.city, period: true, text: say.whatDone, hint: say.linesHint },
  school: { name: say.degree, place: say.school, city: terms.extras.city, period: true, text: say.addition, hint: say.schoolHint },
  project: { name: say.projectName, link: say.link, date: say.date, text: say.whatDone, hint: say.linesHint },
  course: { name: say.course, place: say.issuedBy, date: say.date },
  reference: { name: say.fullName, place: say.referencePlace, link: say.referenceLink },
  skill: { name: say.skill },
  language: { name: say.language },
  interest: { text: say.content },
  custom: { text: say.content, hint: say.linesHint },
}[kind]);

const kindName = kind => (kind === 'custom' ? say.ownSection : terms.sections[kind]);
const extraField = kind => (kind === 'other' ? say.otherInfo : extraName(kind, terms));

// ---------------------------------------------------------------- small parts

let fieldCount = 0;
const keys = new WeakMap();
/** A stable name for an object of the CV, used to find its field again after rebuild(). */
const keyOf = object => { if (!keys.has(object)) keys.set(object, `k${++fieldCount}`); return keys.get(object); };

const iconButton = (name, label, onclick, props) => h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick, ...props }, icon(name));
const addButton = (label, onclick, props) => h('button', { type: 'button', class: 'add', onclick, ...props }, icon('plus'), label);

function field(label, control, { hint, problem, className = '' } = {}) {
  const id = control.id || `f${++fieldCount}`;
  control.id = id;
  const notes = [];
  if (hint) notes.push(h('p', { class: 'hint', id: `${id}-hint` }, hint));
  if (problem) {
    const note = h('p', { class: 'problem', id: `${id}-problem` });
    const check = () => { note.textContent = problem() || ''; };
    control.addEventListener('change', check);
    check();
    notes.push(note);
  }
  if (notes.length) control.setAttribute('aria-describedby', notes.map(note => note.id).join(' '));
  return h('div', { class: `field ${className}` }, h('label', { for: id }, label), control, notes);
}

// With a placeholder, even if it is only a space, the CSS can tell whether a field is empty.
const input = (object, key, props) => h('input', {
  type: 'text', dir: 'auto', autocomplete: 'off', placeholder: ' ', 'data-key': `${keyOf(object)}.${key}`, ...props, value: object[key],
  oninput: event => { object[key] = event.target.value; touch(); },
});

function area(object, key, props) {
  const el = h('textarea', {
    rows: 3, dir: 'auto', placeholder: ' ', 'data-key': `${keyOf(object)}.${key}`, ...props, value: object[key],
    oninput: event => { object[key] = event.target.value; grow(el); touch(); },
  });
  return el;
}
/** Text areas are as tall as their text (up to a limit set in the CSS). */
const grow = el => { el.style.setProperty('height', 'auto'); if (el.scrollHeight) el.style.setProperty('height', `${el.scrollHeight + 2}px`); };

function choices(name, options, current, onpick, className) {
  return h('div', { class: className, role: 'radiogroup', 'aria-labelledby': `${name}-title` }, options.map(({ value, label, content }) =>
    h('label', { class: 'choice', title: content && label },
      h('input', { type: 'radio', name, checked: value === current, 'aria-label': content && label, onchange: () => onpick(value) }),
      content || h('span', null, label))));
}

function dateField(label, item, key, props) {
  const parts = () => { const [year, month = ''] = item[key].split('-'); return { year, month }; };
  const set = (year, month) => { item[key] = year + (month ? `-${month}` : ''); touch(); };
  const month = h('select', {
    'aria-label': `${label}: ${say.month}`, ...props, value: parts().month,
    onchange: event => set(parts().year, event.target.value),
  }, h('option', { value: '' }, say.month), say.months.map((name, at) => h('option', { value: String(at + 1).padStart(2, '0') }, name)));
  month.value = parts().month;
  const year = h('input', {
    type: 'text', inputmode: 'numeric', maxlength: 4, placeholder: say.year, autocomplete: 'off', 'aria-label': `${label}: ${say.year}`,
    'data-key': `${keyOf(item)}.${key}`, ...props, value: parts().year,
    oninput: event => {
      const digits = event.target.value.replace(/\D/g, '');
      if (digits !== event.target.value) event.target.value = digits;
      set(digits, parts().month);
    },
  });
  return h('div', { class: 'field date', role: 'group', 'aria-label': label }, h('span', { class: 'label' }, label), h('div', { class: 'date-parts' }, month, year));
}

// ---------------------------------------------------------------- changing the shape of the CV

const openItems = new WeakSet();
const renamed = new WeakSet();

function move(list, at, by) {
  const [moved] = list.splice(at, 1);
  list.splice(at + by, 0, moved);
  touch();
}

/** Deletes at once instead of asking first; the message offers to take it back. */
function remove(change) {
  const before = structuredClone(state.cv);
  change();
  touch();
  rebuild();
  toast(say.deleted, undo(() => replaceCv(before)));
}

// ---------------------------------------------------------------- the first tab: what the CV says

function infoPane() {
  const { cv } = state;
  const missing = SECTION_KINDS.filter(kind => kind === 'custom' || !cv.sections.some(section => section.kind === kind));
  return [
    h('p', { class: 'promise' }, say.promise),
    personSection(cv),
    h('section', null, h('h2', null, terms.summary),
      field(say.describe, area(cv, 'summary', { rows: 4 }), { hint: say.describeHint })),
    cv.sections.map((section, at) => sectionForm(cv, section, at)),
    h('section', { class: 'more-sections' }, h('h2', null, say.addSection),
      h('div', { class: 'chips' }, missing.map(kind => addButton(kindName(kind), () => {
        const section = newSection(kind);
        cv.sections.push(section);
        openItems.add(section.items[0]);
        touch();
        rebuild(`${keyOf(kind === 'custom' ? section : section.items[0])}.${kind === 'custom' ? 'title' : kind === 'interest' ? 'text' : 'name'}`);
      })))),
  ];
}

function personSection(cv) {
  const { person } = cv;
  const unused = EXTRA_KINDS.filter(kind => kind === 'other' || !person.extras.some(extra => extra.kind === kind));
  const wrongEmail = () => (person.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email.trim()) ? say.emailIncomplete : '');
  return h('section', null,
    h('h2', null, terms.personal),
    h('div', { class: 'grid' },
      field(say.fullName, input(person, 'name', { autocomplete: 'name' }), { className: 'wide' }),
      field(say.jobTitle, input(person, 'title', { autocomplete: 'organization-title' }), { className: 'wide' }),
      field(terms.extras.email, input(person, 'email', { type: 'email', autocomplete: 'email' }), { problem: wrongEmail }),
      field(terms.extras.phone, input(person, 'phone', { type: 'tel', autocomplete: 'tel' })),
      field(terms.extras.city, input(person, 'city', { autocomplete: 'address-level2' })),
      person.extras.map((extra, at) => h('div', { class: extra.kind === 'other' ? 'extra wide' : 'extra' },
        extra.kind === 'other' && field(say.infoName, input(extra, 'label')),
        field(extra.kind === 'other' ? say.infoValue : extraField(extra.kind), input(extra, 'value')),
        iconButton('close', `${extraField(extra.kind)}: ${say.remove}`, () => remove(() => person.extras.splice(at, 1)))))),
    h('div', { class: 'chips', role: 'group', 'aria-label': say.add }, unused.map(kind => addButton(extraField(kind), () => {
      const extra = { kind, label: '', value: '' };
      person.extras.push(extra);
      touch();
      rebuild(`${keyOf(extra)}.${kind === 'other' ? 'label' : 'value'}`);
    }))),
    photoForm(person));
}

function photoForm(person) {
  const picker = h('input', {
    type: 'file', accept: 'image/*', class: 'unseen', id: 'photo-file',
    onchange: async event => {
      const [file] = event.target.files;
      event.target.value = '';
      if (!file) return;
      try { person.photo = await readPhoto(file); } catch { toast(say.photoFailed); return; }
      touch();
      rebuild();
    },
  });
  const { photo } = person;
  const pickLabel = text => h('label', { for: 'photo-file', class: 'button' }, text);
  if (!photo) return h('div', { class: 'photo-form' }, picker, pickLabel(say.pickPhoto), h('p', { class: 'hint' }, say.photoHint));

  const frame = photoBox(photo, 0.8);
  const show = () => { frame.replaceChildren(...photoBox(photo, 0.8).childNodes); touch(); };
  const shift = (dx, dy) => {
    // Dragging moves the picture itself, so a picture much larger than its frame moves in smaller steps.
    const img = frame.firstChild, across = frame.clientWidth - img.offsetWidth, down = frame.clientHeight - img.offsetHeight;
    if (across < -1) photo.x = Math.min(1, Math.max(0, photo.x + dx / across));
    if (down < -1) photo.y = Math.min(1, Math.max(0, photo.y + dy / down));
    show();
  };
  frame.classList.add('crop');
  for (const [name, value] of [['tabindex', '0'], ['role', 'group'], ['aria-label', say.photoMove]]) frame.setAttribute(name, value);
  let held = null;
  frame.addEventListener('pointerdown', event => { frame.setPointerCapture(event.pointerId); held = event; event.preventDefault(); frame.focus(); });
  frame.addEventListener('pointermove', event => { if (held) { shift(event.clientX - held.clientX, event.clientY - held.clientY); held = event; } });
  for (const end of ['pointerup', 'pointercancel']) frame.addEventListener(end, () => { held = null; });
  frame.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[event.key];
    if (step) { event.preventDefault(); shift(...step); }
  });
  return h('div', { class: 'photo-form has' }, picker, frame, h('div', { class: 'photo-tools' },
    field(say.zoom, h('input', { type: 'range', min: 1, max: 3, step: 0.05, value: photo.zoom, oninput: event => { photo.zoom = Number(event.target.value); show(); } })),
    h('p', { class: 'hint' }, say.photoMove),
    h('div', { class: 'buttons' }, pickLabel(say.replace),
      h('button', { type: 'button', class: 'button', onclick: () => remove(() => { person.photo = null; }) }, say.remove))));
}

function sectionForm(cv, section, at) {
  const { kind } = section;
  const fields = kindFields(kind);
  const name = section.title.trim() || kindName(kind);
  const title = h('h2', { id: `${keyOf(section)}-title` }, name);
  const nudge = by => { move(cv.sections, at, by); rebuild(`${keyOf(section)}.${by < 0 ? 'up' : 'down'}`); };
  const isNamed = kind === 'custom' || renamed.has(section);

  const body = kind === 'interest' || kind === 'custom'
    ? field(fields.text, area(section.items[0], 'text'), { hint: fields.hint })
    : LEVELS[kind] ? levelList(section, fields, name) : itemList(section, fields, name);

  return h('section', { 'aria-labelledby': title.id },
    h('div', { class: 'section-head' }, title,
      h('div', { class: 'tools' },
        kind !== 'custom' && iconButton('pen', `${name}: ${say.changeTitle}`, () => {
          if (renamed.has(section)) renamed.delete(section); else renamed.add(section);
          rebuild(renamed.has(section) ? `${keyOf(section)}.title` : `${keyOf(section)}.pen`);
        }, { 'data-key': `${keyOf(section)}.pen`, 'aria-expanded': String(isNamed) }),
        iconButton('up', `${name}: ${say.moveUp}`, () => nudge(-1), { disabled: at === 0, 'data-key': `${keyOf(section)}.up` }),
        iconButton('down', `${name}: ${say.moveDown}`, () => nudge(1), { disabled: at === cv.sections.length - 1, 'data-key': `${keyOf(section)}.down` }),
        iconButton('bin', `${name}: ${say.remove}`, () => remove(() => cv.sections.splice(at, 1))))),
    isNamed && field(say.sectionTitle, input(section, 'title', { placeholder: LANGUAGES[cv.look.language].cv.sections[kind], onchange: () => { title.textContent = section.title.trim() || name; } })),
    body);
}

/** Jobs, schools, projects...: one line each, the open one shows its fields. */
function itemList(section, fields, sectionName) {
  const { items } = section;
  const list = h('div', { class: 'items' }, items.map((item, at) => {
    const label = listed([item.name, item.place].map(tidy), language) || say.newEntry;
    const isOpen = openItems.has(item) || (items.length === 1 && itemIsBlank(item));
    if (isOpen) openItems.add(item);
    const toggle = () => { if (openItems.has(item)) openItems.delete(item); else openItems.add(item); rebuild(`${keyOf(item)}.line`); };
    const nudge = by => { move(items, at, by); rebuild(`${keyOf(item)}.${by < 0 ? 'up' : 'down'}`); };
    return h('div', { class: isOpen ? 'item open' : 'item' },
      h('button', { type: 'button', class: 'line', 'aria-expanded': String(isOpen), 'data-key': `${keyOf(item)}.line`, onclick: toggle },
        icon('open'), h('span', { class: 'line-text' }, label), h('span', { class: 'line-date' }, showPeriod(item, terms))),
      isOpen && h('div', { class: 'item-body' }, itemFields(item, fields),
        h('div', { class: 'item-tools' },
          items.length > 1 && [
            iconButton('up', say.moveUp, () => nudge(-1), { disabled: at === 0, 'data-key': `${keyOf(item)}.up` }),
            iconButton('down', say.moveDown, () => nudge(1), { disabled: at === items.length - 1, 'data-key': `${keyOf(item)}.down` }),
          ],
          h('button', { type: 'button', class: 'button quiet', onclick: () => remove(() => items.splice(at, 1)) }, say.remove))));
  }));
  return [list, addButton(say.add, () => {
    const item = newItem();
    for (const other of items) openItems.delete(other);
    items.push(item);
    openItems.add(item);
    touch();
    rebuild(`${keyOf(item)}.name`);
  }, { 'aria-label': `${sectionName}: ${say.add}` })];
}

function itemFields(item, fields) {
  const wrongOrder = () => (!item.now && /^\d{4}/.test(item.from) && /^\d{4}/.test(item.to) && item.to.slice(0, item.from.length) < item.from.slice(0, item.to.length)
    ? say.wrongOrder : '');
  const dates = [];
  if (fields.date) dates.push(dateField(fields.date, item, 'from'));
  if (fields.period) {
    const end = dateField(say.end, item, 'to', { disabled: item.now });
    const problem = h('p', { class: 'problem wide' }, wrongOrder());
    const check = () => { problem.textContent = wrongOrder(); };
    dates.push(dateField(say.start, item, 'from'), end,
      h('label', { class: 'check wide' }, h('input', { type: 'checkbox', checked: item.now, onchange: event => {
        item.now = event.target.checked;
        for (const control of end.querySelectorAll('select, input')) control.disabled = item.now;
        check();
        touch();
      } }), say.ongoing), problem);
    // Not "change": browsers leave that out when the field was corrected by the program while typing.
    for (const part of dates) part.addEventListener('focusout', check);
  }
  return h('div', { class: 'grid' },
    field(fields.name, input(item, 'name'), { className: fields.place && fields.city ? 'wide' : '' }),
    fields.place && field(fields.place, input(item, 'place')),
    fields.city && field(fields.city, input(item, 'city')),
    fields.link && field(fields.link, input(item, 'link')),
    dates,
    fields.text && field(fields.text, area(item, 'text'), { hint: fields.hint, className: 'wide' }));
}

/** Skills and languages: a short list where Enter adds the next one. */
function levelList(section, fields, sectionName) {
  const { items, kind } = section;
  // "B1 · Intermediate": the code comes first, because the end may be cut off in the narrow list.
  const levels = LEVELS[kind].map(value => [value, kind === 'skill' ? terms.skillLevels[value] : value === 'native' ? terms.languageLevels.native : `${value} · ${terms.languageLevels[value]}`]);
  const add = at => { const item = newItem(); items.splice(at, 0, item); touch(); rebuild(`${keyOf(item)}.name`); };
  const list = h('div', { class: 'levels' }, items.map((item, at) => {
    const name = input(item, 'name', {
      'aria-label': `${fields.name} ${at + 1}`, placeholder: fields.name,
      onchange: () => {
        // "Excel, Word, SQL" in one line becomes three skills.
        const names = item.name.split(/[,;\n]/).map(tidy).filter(Boolean);
        if (names.length < 2) return;
        items.splice(at, 1, ...names.map((part, index) => (index ? { ...newItem(), name: part } : Object.assign(item, { name: part }))));
        touch();
        rebuild(`${keyOf(items[at + names.length - 1])}.name`);
      },
      onkeydown: event => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          if (/[,;]/.test(item.name)) event.target.dispatchEvent(new Event('change'));
          else if (item.name.trim()) add(at + 1);
        } else if (event.key === 'Backspace' && !item.name && items.length > 1) {
          event.preventDefault();
          items.splice(at, 1);
          touch();
          rebuild(`${keyOf(items[Math.max(0, at - 1)])}.name`);
        }
      },
    });
    const level = h('select', { 'aria-label': `${item.name || fields.name}: ${say.level}`, onchange: event => { item.level = event.target.value; touch(); } },
      h('option', { value: '' }, say.noLevel), levels.map(([value, label]) => h('option', { value }, label)));
    level.value = item.level;
    return h('div', { class: 'level-row' }, name, level,
      iconButton('close', `${item.name || fields.name}: ${say.remove}`, () => { if (items.length > 1) remove(() => items.splice(at, 1)); else { items[0] = newItem(); touch(); rebuild(`${keyOf(items[0])}.name`); } }));
  }));
  return [list, addButton(say.add, () => add(items.length), { 'aria-label': `${sectionName}: ${say.add}` })];
}

// ---------------------------------------------------------------- the second tab: the letter that goes with the CV

function letterPane() {
  const { cv } = state, { letter } = cv, usual = usualWords(cv.look);
  // These are filled in already. Whoever types the usual words again gets them back as such.
  const prefilled = key => h('input', {
    type: 'text', dir: 'auto', autocomplete: 'off', 'data-key': `${keyOf(letter)}.${key}`, value: letter[key] ?? usual[key],
    oninput: event => { const { value } = event.target; letter[key] = value === usual[key] ? null : value; touch(); },
  });
  return [
    h('p', { class: 'promise' }, fill(say.letterHint, { info: say.info })),
    h('section', null, h('h2', null, terms.letter),
      h('div', { class: 'grid' },
        field(say.recipient, area(letter, 'to'), { hint: say.recipientHint }),
        field(say.date, prefilled('date')),
        field(say.subject, input(letter, 'subject'), { className: 'wide' }),
        field(say.greeting, prefilled('greeting'), { className: 'wide' }),
        field(say.letterText, area(letter, 'text', { rows: 8, class: 'tall' }), { hint: say.letterTextHint, className: 'wide' }),
        field(say.closing, prefilled('closing'), { className: 'wide' })),
      h('div', { class: 'item-tools', id: 'letter-tools', hidden: letterIsBlank(letter) },
        h('button', { type: 'button', class: 'button quiet', onclick: () => remove(() => { cv.letter = newLetter(); }) }, say.remove))),
  ];
}

// ---------------------------------------------------------------- the third tab: what both look like

const languageOptions = () => Object.entries(LANGUAGES).map(([value, { name }]) => h('option', { value, lang: value }, name));

function lookPane() {
  const { look } = state.cv;
  const sizes = state.cv[sizesOf(state.shown)];
  const pick = key => value => { look[key] = value; touch(); if (key === 'paper' || (key === 'template' && !look.font)) rebuild(); };
  const thumb = template => {
    const el = h('span', { class: `thumb ${look.paper}`, 'data-template': template });
    drawings.set(el, () => { const cv = displayed(); return [{ ...cv, look: { ...cv.look, template } }, state.shown]; });
    return el;
  };
  const group = (name, title, ...content) => h('section', null, h('h2', { id: `${name}-title` }, title), ...content);
  const isOwnColor = !COLORS.includes(look.color);
  const percent = new Intl.NumberFormat(`${language}-u-nu-latn`, { style: 'percent' });
  const size = h('output', null, percent.format(sizes.size / 100));
  const headings = h('select', { 'aria-labelledby': 'headings-title', onchange: event => { look.language = event.target.value; touch(); rebuild(); } }, languageOptions());
  headings.value = look.language;

  return [
    group('template', say.design, choices('template', TEMPLATES.map(value => ({
      value, label: say.designs[value],
      content: [thumb(value), h('span', { class: 'choice-name' }, say.designs[value])],
    })), look.template, pick('template'), 'templates')),
    group('color', say.color, h('div', { class: 'colors' },
      choices('color', COLORS.map((value, at) => {
        const dot = h('span', { class: 'dot' });
        dot.style.setProperty('background', value);
        return { value, label: say.colors[at], content: dot };
      }), look.color, value => { look.color = value; touch(); rebuild(); }, 'swatches'),
      h('label', { class: isOwnColor ? 'own-color picked' : 'own-color' },
        h('input', { type: 'color', value: look.color, oninput: event => { look.color = event.target.value; event.target.parentElement.classList.add('picked'); touch(); }, onchange: () => rebuild() }), say.ownColor))),
    group('font', say.font, choices('font', ['sans', 'round', 'serif'].map(value => ({
      value, label: say.fonts[value], content: h('span', { class: `font-${value}` }, say.fonts[value]),
    })), look.font || TEMPLATE_FONT[look.template], pick('font'), 'segments')),
    group('size', say.size, h('div', { class: 'slider' },
      h('input', { type: 'range', min: SIZE.min, max: SIZE.max, step: SIZE.step, 'aria-labelledby': 'size-title', value: sizes.size,
        oninput: event => { sizes.size = Number(event.target.value); size.textContent = percent.format(sizes.size / 100); touch(); } }), size)),
    group('gap', say.gap, choices('gap', Object.keys(GAPS).map(value => ({ value, label: say.gaps[value] })), sizes.gap, value => { sizes.gap = value; touch(); }, 'segments')),
    group('paper', say.paper, choices('paper', [{ value: 'a4', label: 'A4' }, { value: 'us', label: say.usPaper }], look.paper, pick('paper'), 'segments')),
    group('headings', say.headingsLanguage, h('div', { class: 'field' }, headings), h('p', { class: 'hint' }, say.headingsHint)),
  ];
}

// ---------------------------------------------------------------- the list of CVs

/** The small pictures of pages and what belongs on them: a function that returns a CV and the part of it. */
const drawings = new WeakMap();

/** The job title comes first, because the CVs of one person all have the same name on them. */
const usualLabel = cv => listed([cv.person.title, cv.person.name].map(tidy), language) || say.newCv;
const labelOf = cv => tidy(cv.label) || usualLabel(cv);

function cvsPane() {
  const ids = written();
  const cards = ids.map(id => {
    const cv = state.cvs.get(id), label = labelOf(cv);
    const thumb = h('span', { class: `thumb ${cv.look.paper}` });
    drawings.set(thumb, () => [cv, cvIsBlank(cv) ? 'letter' : 'cv']);
    return h('li', { class: id === state.id ? 'card current' : 'card' },
      h('button', { type: 'button', class: 'card-open', 'aria-label': `${label}: ${say.open}`, 'aria-current': id === state.id && 'true', onclick: () => openCv(id) }, thumb),
      h('input', { type: 'text', dir: 'auto', autocomplete: 'off', maxlength: 100, 'aria-label': `${label}: ${say.cvName}`, title: say.cvName, placeholder: usualLabel(cv), value: cv.label, 'data-key': `label.${id}`,
        oninput: event => { cv.label = event.target.value; keep(id); } }),
      h('div', { class: 'tools' },
        iconButton('copy', `${label}: ${say.duplicate}`, () => duplicateCv(id)),
        iconButton('bin', `${label}: ${say.remove}`, () => deleteCv(id))));
  });
  return [
    h('section', null, h('h2', { id: 'cvs-title', tabindex: '-1' }, say.cvs),
      h('ul', { class: 'cards', role: 'list' },
        h('li', null, h('button', { type: 'button', class: 'card-new', onclick: () => openCv() }, icon('plus'), say.newCv)), cards),
      ids.length > 0 && h('p', { class: 'hint' }, say.cvsHint),
      ids.length > 1 && h('div', { class: 'buttons' }, h('button', { type: 'button', class: 'button', onclick: saveAll }, say.saveAll))),
  ];
}
