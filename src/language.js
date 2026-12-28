// The languages. Each one has a file in src/languages, and tools/build.mjs collects them in LANGUAGES.
//
// `say` holds the texts of the program and `terms` the words for a CV, both in the language the program
// is used in. A CV has a language of its own (cv.look.language), because somebody may use the program in
// English to write a German CV.

const LANGUAGE_STORE = 'everycv-language';
const RIGHT_TO_LEFT = ['ar'];

let language, say, terms;

function speak(code) {
  language = code;
  say = LANGUAGES[code].program;
  terms = LANGUAGES[code].cv;
}

const directionOf = code => (RIGHT_TO_LEFT.includes(code) ? 'rtl' : 'ltr');

/** fill('Pages: {n}', { n: 2 }) is "Pages: 2". */
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);

/** The language picked last time. Until somebody picks one it is English. */
function findLanguage() {
  let picked = null;
  try { picked = localStorage.getItem(LANGUAGE_STORE); } catch { /* storing is switched off */ }
  return Object.hasOwn(LANGUAGES, picked) ? picked : 'en';
}

/** What a language is called in another one: nameOfLanguage('de', 'en') is "German". */
function nameOfLanguage(code, inLanguage) {
  const name = new Intl.DisplayNames([inLanguage], { type: 'language' }).of(code);
  if (name === code) return LANGUAGES[code].name; // Chrome knows no Azerbaijani words
  return name[0].toLocaleUpperCase(inLanguage) + name.slice(1);
}

// Where a comma or the colon after a label is written in another way.
const COMMAS = { ar: '، ', ja: '、', zh: '，' };
const COLONS = { fr: '\u00A0: ', ja: '：', zh: '：' };
const listed = (parts, code) => parts.filter(Boolean).join(COMMAS[code] || ', ');
const labelled = (label, text, code) => label + (COLONS[code] || ': ') + text;

/** Greek capitals have no accents, but "άι" needs two dots then: Μάιος, ΜΑΪΟΣ. Firefox does not know that. */
function inCapitals(text, code) {
  if (code === 'el') text = text.normalize('NFD').replace(/([αεοΑΕΟ])\u0301([ιυ])(?![\u0301\u0308])/g, '$1$2\u0308').replace(/\u0301/g, '').normalize('NFC');
  return text.toLocaleUpperCase(code);
}

// Names that are the same everywhere.
const NAME = 'EveryCV';
const SITES = { linkedin: 'LinkedIn', github: 'GitHub' };
const extraName = (kind, words) => SITES[kind] || words.extras[kind] || words.sections.custom;

speak(findLanguage());
