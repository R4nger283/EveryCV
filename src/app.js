// Keeps everything together: the CVs, saving, the preview and the buttons at the top.

const $ = id => document.getElementById(id);

/** cvs: all of them by id. id: the open one. shown: "cv" or "letter". saved: by id, whether the last try to save it worked. */
const state = {
  cvs: new Map(), id: '', shown: 'cv', saved: new Map(), fonts: {},
  get cv() { return this.cvs.get(this.id); },
  set cv(cv) { this.cvs.set(this.id, cv); },
};

// ---------------------------------------------------------------- fonts

/** window.CV_FONTS is filled in by tools/build.mjs: { 'sans-400': base64, ... } */
async function loadFonts() {
  const families = { sans: 'CV Sans', serif: 'CV Serif', round: 'CV Round' };
  await Promise.all(Object.entries(CV_FONTS).map(async ([key, base64]) => {
    const [short, weight] = key.split('-');
    const bytes = readBase64(base64);
    const family = families[short];
    const face = new FontFace(family, bytes, { weight });
    document.fonts.add(await face.load());
    (state.fonts[family] ||= {})[weight] = new TrueType(`${family.replace(' ', '')}-${weight === '400' ? 'Regular' : 'SemiBold'}`, bytes, family, weight);
  }));
}

// ---------------------------------------------------------------- the language of the program

/** Fills in the texts of index.html. The form and the preview are written again by rebuild() and render(). */
function translatePage() {
  document.documentElement.lang = language;
  document.documentElement.dir = directionOf(language);
  document.title = `${NAME}: ${say.title}`;
  for (const el of document.querySelectorAll('[data-say]')) el.textContent = say[el.dataset.say];
  for (const el of document.querySelectorAll('[data-label]')) {
    el.setAttribute('aria-label', say[el.dataset.label]);
    if (el.localName === 'button') el.title = say[el.dataset.label]; // some show only an icon
  }
  $('language').value = language;
  $('language-name').textContent = LANGUAGES[language].name;
  showSaved();
}

function changeLanguage(code) {
  const before = state.cv.look.language;
  const headingsFollow = before === language; // not if the CV was given a language of its own
  speak(code);
  try { localStorage.setItem(LANGUAGE_STORE, code); } catch { /* then it only lasts until the page is closed */ }
  translatePage();
  const setHeadings = to => { state.cv.look.language = to; touch(); rebuild(); };
  if (!headingsFollow) { rebuild(); render(); return; }
  setHeadings(code);
  if (!cvIsBlank(state.cv)) toast(`${say.headingsLanguage}: ${LANGUAGES[code].name}`, undo(() => setHeadings(before)));
}

// ---------------------------------------------------------------- saving

let saveTimer = 0, renderTimer = 0;
const changed = new Set();

/** Saves a CV a moment later. */
function keep(id) {
  changed.add(id);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

/** Call after every change that can be seen on a page. */
function touch(id = state.id) {
  keep(id);
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 60);
}

function save() {
  clearTimeout(saveTimer);
  for (const id of changed) state.saved.set(id, writeCv(id, state.cvs.get(id)));
  changed.clear();
  withStorage(storage => storage.setItem(OPEN_STORE, state.id));
  showSaved();
}

function showSaved() {
  const failed = [...state.saved.values()].includes(false), count = written().length;
  $('saved').textContent = failed ? say.notSaved : state.saved.get(state.id) ? say.saved : '';
  $('saved').classList.toggle('failed', failed);
  for (const id of ['cvs-name', 'cvs-item']) $(id).textContent = count > 1 ? `${say.cvs} (${count})` : say.cvs;
}

function load() {
  state.cvs = readCvs();
  for (const id of state.cvs.keys()) state.saved.set(id, true);
  const open = withStorage(storage => storage.getItem(OPEN_STORE));
  state.id = state.cvs.has(open) ? open : written()[0] || newId();
  state.cv ||= emptyCv();
  if (!withStorage(storage => storage.length >= 0, false)) state.saved.set(state.id, false);
}

function replaceCv(cv) {
  state.cv = cv;
  touch();
  rebuild();
}

/** The button in a message that takes a change back. By then another CV may be open, so it first returns to this one. */
function undo(run) {
  const { id } = state;
  return { label: say.undo, run: () => { if (id !== state.id) openCv(id); run(); } };
}

// ---------------------------------------------------------------- several CVs

/** The newest one first. A CV that nothing was written in does not count. */
const written = () => [...state.cvs.keys()].filter(id => !isEmpty(state.cvs.get(id))).sort().reverse();

/** An empty CV that looks like the one before. Its size was made for another text, so that starts anew. */
const emptyLike = ({ look }) => ({ ...emptyCv(), look: { ...look, size: 100, gap: 'normal' } });

function forget(id) {
  state.cvs.delete(id);
  state.saved.delete(id);
  changed.delete(id);
  dropCv(id);
}

/** Opens a CV, or a new one. An empty one that is left behind is not kept. */
function openCv(id = newId(), tab = 'info') {
  if (id !== state.id) {
    save();
    const before = state.cv;
    if (isEmpty(before)) forget(state.id);
    state.id = id;
    state.cv ||= emptyLike(before);
    withStorage(storage => storage.setItem(OPEN_STORE, id));
  }
  state.shown = 'cv';
  showTab(tab);
  rebuild();
  render();
  showSaved();
}

/** "Emma Sample (2)", with the first number that is free. */
function duplicateCv(id) {
  const copy = structuredClone(state.cvs.get(id)), made = newId();
  const labels = [...state.cvs.values()].map(labelOf), name = labelOf(copy).replace(/ \(\d+\)$/, '').slice(0, 90);
  let number = 2;
  while (labels.includes(`${name} (${number})`)) number++;
  copy.label = `${name} (${number})`;
  state.cvs.set(made, copy);
  touch(made);
  rebuild(`label.${made}`);
  document.activeElement.select?.();
  showSaved();
}

/** Deletes at once, like everything else here; the message offers to take it back. The list shows what is left. */
function deleteCv(id = state.id) {
  const cv = state.cvs.get(id), wasOpen = id === state.id, { tab } = document.body.dataset;
  forget(id);
  if (wasOpen) {
    state.id = written()[0] || newId();
    state.cv ||= emptyLike(cv);
    state.shown = 'cv';
    showTab(tab === 'cvs' || written().length ? 'cvs' : 'info');
    render();
  }
  rebuild();
  save();
  toast(say.deleted, { label: say.undo, run: () => { state.cvs.set(id, cv); touch(id); if (wasOpen) openCv(id, tab); else rebuild(); } });
}

// ---------------------------------------------------------------- the form

const PANES = { info: infoPane, letter: letterPane, look: lookPane, cvs: cvsPane };

function rebuild(focusKey) {
  for (const [id, pane] of Object.entries(PANES)) {
    const scroll = $(id).scrollTop;
    const active = $(id).contains(document.activeElement) ? document.activeElement : null;
    const again = active && active.type === 'radio' ? `input[name="${active.name}"]:checked` : null;
    $(id).replaceChildren(...pane().flat(3).filter(Boolean));
    $(id).scrollTop = scroll;
    if (again) $(id).querySelector(again)?.focus();
  }
  growAll();
  fillThumbs();
  const target = focusKey && document.querySelector(`[data-key="${focusKey}"]`);
  if (target) (target.disabled ? target.parentElement.querySelector('button:not(:disabled)') || target : target).focus();
}

const growAll = () => { for (const el of document.querySelectorAll('.pane textarea')) grow(el); };

// ---------------------------------------------------------------- the preview

const paper = sheet => h('div', { class: `paper ${state.cv.look.paper}` }, sheet);

/** The open CV. What the user has not written yet, the CV or the letter, comes from the example. */
function displayed() {
  const { cv, shown } = state;
  if (shown === 'cv' ? !cvIsBlank(cv) : !letterIsBlank(cv.letter)) return cv;
  const example = exampleCv(cv.look);
  Object.assign(example.letter, { size: cv.letter.size, gap: cv.letter.gap });
  return cvIsBlank(cv) ? example : { ...cv, letter: example.letter };
}

/** The rule for the print dialog. Browsers that do not know "size" there leave it to the user. */
const printRule = [...document.styleSheets[0].cssRules].find(rule => rule.cssText.startsWith('@page'));

function render() {
  clearTimeout(renderTimer);
  const { cv, shown } = state;
  const hasLetter = !letterIsBlank(cv.letter), isExample = shown === 'cv' ? cvIsBlank(cv) : !hasLetter;
  const sheets = layOut(displayed(), $('bench'), shown);
  // The print dialog (Ctrl+P) gets its own copy at real size.
  $('print').replaceChildren(...sheets.map(sheet => sheet.cloneNode(true)));
  printRule.style.setProperty('size', cv.look.paper === 'us' ? '8.5in 11in' : 'A4');
  $('pages').replaceChildren(...sheets.map(paper));
  $('pages').classList.toggle('example', isExample);
  $('page-count').textContent = !isExample ? fill(say.pages, { n: sheets.length }) : shown === 'cv' ? say.exampleNote : say.exampleLetter;
  $('fit').hidden = isExample || sheets.length < 2;
  $('switch').hidden = shown === 'cv' && !hasLetter;
  for (const button of $('switch').children) button.setAttribute('aria-pressed', String(button.dataset.part === shown));
  $('both').hidden = !hasLetter || cvIsBlank(cv);
  $('letter-tools').hidden = !hasLetter;
  fitPreview();
  fillThumbs();
}

/** Changes between the CV and the letter. The form follows, because each has a text size of its own. */
function show(part) {
  if (state.shown === part) return;
  state.shown = part;
  rebuild();
  render();
}

let thumbTimer = 0;
/** The small pictures show the user's own pages, so they are only drawn while they can be seen. */
function fillThumbs() {
  clearTimeout(thumbTimer);
  const spots = [...document.querySelectorAll(`#${document.body.dataset.tab} .thumb`)];
  if (!spots.length) return;
  thumbTimer = setTimeout(() => {
    for (const spot of spots) {
      const [cv, part] = drawings.get(spot)();
      const [first, ...others] = layOut(cv, $('bench'), part);
      for (const page of others) page.remove();
      spot.replaceChildren(first);
    }
    fitPreview();
  }, 30);
}

function fitPreview() {
  const room = $('preview').clientWidth, margin = room < 560 ? 12 : 40;
  if (room) $('preview').style.setProperty('--zoom', Math.min(1.15, (room - margin * 2) * 25.4 / 96 / PAPERS[state.cv.look.paper].width).toFixed(4));
  // The lines on the mat begin at the corner of the paper.
  $('mat').style.setProperty('--top', `${Math.round($('pages').getBoundingClientRect().top - $('mat').getBoundingClientRect().top)}px`);
  for (const spot of document.querySelectorAll('.thumb')) {
    if (spot.clientWidth && spot.firstChild) spot.style.setProperty('--thumb', (spot.clientWidth / spot.firstChild.offsetWidth).toFixed(4));
  }
}

function showTab(tab) {
  document.body.dataset.tab = tab;
  const buttons = [...document.querySelectorAll('[role=tab]')];
  for (const button of buttons) {
    const chosen = button.dataset.tab === tab;
    button.setAttribute('aria-selected', chosen);
    button.tabIndex = chosen ? 0 : -1;
  }
  if (tab === 'cvs') buttons[0].tabIndex = 0; // the list is not one of the tabs, but the way back must stay open
  $('cvs-button').setAttribute('aria-expanded', String(tab === 'cvs'));
  if (tab === 'info') show('cv');
  if (tab === 'letter') show('letter');
  if (tab === 'cvs') rebuild(); // what was typed since then belongs in the list
  fillThumbs();
  growAll();
  fitPreview();
}

// ---------------------------------------------------------------- messages

let toastTimer = 0;
const hideToast = () => { clearTimeout(toastTimer); $('toast').classList.remove('shown'); };

function toast(text, action) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(h('span', null, text), action ? h('button', { type: 'button', onclick: () => { hideToast(); action.run(); } }, action.label) : '');
  $('toast').classList.add('shown');
  toastTimer = setTimeout(hideToast, action ? 9000 : 6000);
}

// ---------------------------------------------------------------- files

/** "Emma Sample CV.pdf". part: "cv", "letter" or "both". */
function fileName(ending, part = state.shown) {
  const name = tidy(state.cv.person.name).replace(/[\\/:*?"<>|\u0000-\u001F]/g, '').replace(/^\.+/, '').slice(0, 80).trim();
  const { letter } = LANGUAGES[state.cv.look.language].cv;
  return `${name ? `${name} ` : ''}${{ cv: 'CV', letter, both: `${letter} + CV` }[part]}${ending}`;
}

function download(blob, name) {
  const link = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

async function downloadPdf(part = state.shown) {
  const { cv } = state;
  if (part === 'letter' ? letterIsBlank(cv.letter) : cvIsBlank(cv)) {
    const tab = part === 'letter' ? 'letter' : 'info';
    showTab(tab);
    toast(say.fillFirst);
    $(tab).querySelector('input, textarea')?.focus();
    return;
  }
  const button = $('pdf');
  button.disabled = true;
  const sheets = (part === 'both' ? ['letter', 'cv'] : [part]).flatMap(one => layOut(cv, $('bench'), one));
  try {
    const file = await makePdf(sheets, state.fonts, { title: fileName('', part), author: tidy(cv.person.name), language: cv.look.language });
    download(file, fileName('.pdf', part));
    toast(fill(say.downloaded, { file: fileName('.pdf', part) }));
  } catch (error) {
    const print = { label: say.print, run: () => printCv(part) };
    if (error instanceof MissingLetters) {
      toast(fill(say.missingLetters, { letters: error.letters }), print);
    } else {
      console.error(error);
      toast(say.pdfFailed, print);
    }
  } finally {
    for (const sheet of sheets) sheet.remove();
    button.disabled = false;
  }
}

function printCv(part = state.shown) {
  const before = document.title;
  render();
  if (part !== state.shown) {
    const parts = part === 'both' ? ['letter', 'cv'] : [part];
    $('print').replaceChildren(...parts.flatMap(one => layOut(state.cv, $('bench'), one)));
  }
  document.title = fileName('', part); // browsers suggest it as the file name
  // Not right after print(): on a phone that returns before the dialog has read the title.
  addEventListener('afterprint', () => { document.title = before; render(); }, { once: true });
  window.print();
}

const saveJson = (data, name) => download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), name);
const saveFile = () => saveJson(state.cv, fileName(` (${say.editable}).json`, 'cv'));
const saveAll = () => saveJson({ version: 1, cvs: written().reverse().map(id => state.cvs.get(id)) }, `${NAME} ${new Date().toLocaleDateString('sv')}.json`);

/** A file has one CV or all of them. They are added, so nothing that is already there gets lost. */
async function openFile(event) {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 50e6) throw new Error('too large');
    const raw = JSON.parse(await file.text());
    const cvs = (Array.isArray(raw?.cvs) ? raw.cvs.slice(0, 200) : [raw]).map(readCv);
    for (const { person } of cvs) if (person.photo) Object.assign(person.photo, await shrinkPhoto(person.photo.data));
    const ids = cvs.map(cv => { const id = newId(); state.cvs.set(id, cv); touch(id); return id; });
    if (!ids.length) throw new Error('nothing in it');
    openCv(ids.at(-1), ids.length > 1 ? 'cvs' : 'info');
    toast(fill(say.opened, { file: file.name }));
  } catch {
    toast(say.openFailed);
  }
}

/** Makes a photo small enough to keep: at most 900 pixels, always an ordinary JPEG. */
async function shrinkPhoto(source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = h('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL('image/jpeg', 0.88), width: canvas.width, height: canvas.height };
}

async function readPhoto(file) {
  const address = URL.createObjectURL(file);
  try { return { ...await shrinkPhoto(address), zoom: 1, x: 0.5, y: 0.3 }; } finally { URL.revokeObjectURL(address); }
}

// ---------------------------------------------------------------- start

function closeMenu() {
  $('menu').hidden = true;
  $('menu-button').setAttribute('aria-expanded', 'false');
}

function connect() {
  $('pdf').prepend(icon('save'));
  $('pdf').onclick = () => downloadPdf();
  $('cvs-button').prepend(icon('papers'));
  $('language-box').prepend(icon('globe'));
  $('language').append(...languageOptions());
  $('language').onchange = event => changeLanguage(event.target.value);
  $('menu-button').append(icon('more'));
  $('menu-button').onclick = () => {
    $('menu').hidden = !$('menu').hidden;
    $('menu-button').setAttribute('aria-expanded', String(!$('menu').hidden));
  };
  document.addEventListener('pointerdown', event => { if (!event.target.closest('.menu-box')) closeMenu(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('menu').hidden) { closeMenu(); $('menu-button').focus(); } });

  for (const id of ['cvs-button', 'cvs-item']) $(id).onclick = () => {
    closeMenu();
    showTab(id === 'cvs-button' && document.body.dataset.tab === 'cvs' ? 'info' : 'cvs');
    $('cvs-title').focus();
  };
  $('save-file').onclick = () => { closeMenu(); saveFile(); };
  $('open-file').onchange = event => { closeMenu(); openFile(event); };
  $('both').onclick = () => { closeMenu(); downloadPdf('both'); };
  $('print-button').onclick = () => { closeMenu(); printCv(); };
  $('clear').onclick = () => { closeMenu(); deleteCv(); };
  for (const button of $('switch').children) button.onclick = () => show(button.dataset.part);
  $('fit').onclick = () => {
    const { shown } = state, sizes = state.cv[sizesOf(shown)];
    const fitting = fitOnePage(state.cv, $('bench'), shown);
    if (!fitting) { toast(say.tooLong); return; }
    const before = { size: sizes.size, gap: sizes.gap };
    const set = to => { Object.assign(sizes, to); touch(); rebuild(); };
    set(fitting);
    toast(say.fitted, undo(() => set(before)));
  };

  const tabs = [...document.querySelectorAll('[role=tab]')];
  for (const tab of tabs) {
    tab.onclick = () => showTab(tab.dataset.tab);
    tab.onkeydown = event => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key] * (directionOf(language) === 'rtl' ? -1 : 1);
      if (!by) return;
      const seen = tabs.filter(one => one.offsetParent);
      const next = seen[(seen.indexOf(tab) + by + seen.length) % seen.length];
      showTab(next.dataset.tab);
      next.focus();
    };
  }

  $('pages').addEventListener('click', event => { if (event.target.closest('a')) event.preventDefault(); });
  const watcher = new ResizeObserver(fitPreview);
  for (const id of ['preview', 'look', 'cvs']) watcher.observe($(id));
  addEventListener('pagehide', () => { if (changed.size) save(); });
  addEventListener('beforeprint', () => { if (!$('print').children.length) render(); });
  // The same CV open in two tabs: the last change wins in both.
  addEventListener('storage', event => {
    if (!event.key?.startsWith(CV_STORE)) return;
    const id = event.key.slice(CV_STORE.length);
    if (!event.newValue && id === state.id) return; // deleted over there, but still open here
    try {
      if (event.newValue) state.cvs.set(id, readCv(JSON.parse(event.newValue))); else state.cvs.delete(id);
    } catch { return; /* not ours */ }
    if (id === state.id) render();
    rebuild();
    showSaved();
  });
}

async function start() {
  load();
  connect();
  translatePage();
  await loadFonts();
  showTab('info');
  rebuild();
  render();
  document.body.classList.add('ready');
}
start();
