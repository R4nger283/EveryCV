// The CV as data: what it consists of, how it is read back safely, and the example. The cover letter is part of it.

const SECTION_KINDS = ['work', 'school', 'skill', 'language', 'project', 'course', 'reference', 'interest', 'custom'];
const EXTRA_KINDS = ['linkedin', 'website', 'github', 'address', 'birth', 'licence', 'military', 'nation', 'other'];
const PERSONAL_KINDS = ['birth', 'licence', 'military', 'nation', 'other'];
const TEMPLATES = ['plain', 'side', 'split', 'band', 'classic'];
const FONT_KEYS = ['sans', 'serif', 'round'];
const GAPS = { tight: 0.72, normal: 1, wide: 1.3 };
const COLORS = ['#1f3f66', '#0d5a63', '#2c5a3a', '#7b2436', '#a2401c', '#5a3d6e', '#3a4349', '#111111'];
const SIZE = { min: 84, max: 116, step: 2 };
const LEVELS = { skill: ['1', '2', '3', '4'], language: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'native'] };

// In millimetres: A4 and US Letter, which is the usual paper in these countries.
const PAPERS = { a4: { width: 210, height: 297 }, us: { width: 215.9, height: 279.4 } };
const US_PAPER_IN = ['US', 'CA', 'MX', 'PR', 'BZ', 'CL', 'CO', 'CR', 'GT', 'NI', 'PA', 'PH', 'SV', 'VE'];
/** Browsers all over the world are set to American English, so for that one the time zone has to fit too. */
function usualPaper() {
  const country = navigator.language.match(/-([a-z]{2})\b/i)?.[1].toUpperCase();
  const isAmerica = /^(America|Pacific)\//.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return US_PAPER_IN.includes(country) && (country !== 'US' || isAmerica) ? 'us' : 'a4';
}

const newItem = () => ({ name: '', place: '', city: '', from: '', to: '', now: false, text: '', link: '', level: '' });

const newSection = kind => ({ kind, title: '', items: [newItem()] });

/** null stands for the usual words (see usualWords), so that they change with the language and the day. */
const newLetter = () => ({ to: '', date: null, subject: '', greeting: null, text: '', closing: null, size: 100, gap: 'normal' });

/** label is what the user calls this CV. It is not printed anywhere. */
const emptyCv = () => ({
  version: 1,
  label: '',
  person: { name: '', title: '', email: '', phone: '', city: '', extras: [], photo: null },
  summary: '',
  sections: ['work', 'school', 'skill', 'language'].map(newSection),
  letter: newLetter(),
  look: { template: 'plain', color: COLORS[0], font: '', size: 100, gap: 'normal', paper: usualPaper(), language },
});

/** Turns anything that was stored or opened from a file into a proper CV; throws if it is not one. */
function readCv(raw) {
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(raw) || !isObject(raw.person) || !Array.isArray(raw.sections)) throw new Error('not a CV');

  const text = (value, limit = 300) => (typeof value === 'string' ? value.slice(0, limit) : '');
  const oneOf = (value, list, otherwise) => (list.includes(value) ? value : otherwise);
  const between = (value, low, high, otherwise) =>
    (typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : otherwise);

  const cv = emptyCv();
  cv.label = text(raw.label, 100);
  for (const key of ['name', 'title', 'email', 'phone', 'city']) cv.person[key] = text(raw.person[key]);
  cv.person.extras = (Array.isArray(raw.person.extras) ? raw.person.extras : [])
    .filter(extra => isObject(extra) && EXTRA_KINDS.includes(extra.kind))
    .slice(0, 30)
    .map(extra => ({ kind: extra.kind, label: text(extra.label, 60), value: text(extra.value) }));

  const photo = raw.person.photo;
  if (isObject(photo) && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo.data)) {
    cv.person.photo = {
      data: photo.data,
      width: between(photo.width, 1, 10000, 1),
      height: between(photo.height, 1, 10000, 1),
      zoom: between(photo.zoom, 1, 4, 1),
      x: between(photo.x, 0, 1, 0.5),
      y: between(photo.y, 0, 1, 0.3),
    };
  }

  cv.summary = text(raw.summary, 10000);
  cv.sections = raw.sections
    .filter(section => isObject(section) && SECTION_KINDS.includes(section.kind))
    .slice(0, 40)
    .map(section => ({
      kind: section.kind,
      title: text(section.title, 100),
      items: (Array.isArray(section.items) ? section.items : [])
        .filter(isObject)
        .slice(0, 200)
        .map(item => ({
          name: text(item.name), place: text(item.place), city: text(item.city),
          from: readDate(item.from), to: readDate(item.to), now: item.now === true,
          text: text(item.text, 10000), link: text(item.link), level: oneOf(item.level, LEVELS[section.kind] || [], ''),
        })),
    }));
  for (const section of cv.sections) if (!section.items.length) section.items.push(newItem());

  const letter = isObject(raw.letter) ? raw.letter : {};
  const orUsual = value => (typeof value === 'string' ? text(value) : null);
  cv.letter = {
    to: text(letter.to, 1000), date: orUsual(letter.date), subject: text(letter.subject),
    greeting: orUsual(letter.greeting), text: text(letter.text, 20000), closing: orUsual(letter.closing),
    size: between(letter.size, SIZE.min, SIZE.max, 100), gap: oneOf(letter.gap, Object.keys(GAPS), 'normal'),
  };

  const look = isObject(raw.look) ? raw.look : {};
  cv.look = {
    template: oneOf(look.template, TEMPLATES, 'plain'),
    color: /^#[0-9a-f]{6}$/i.test(look.color) ? look.color.toLowerCase() : COLORS[0],
    font: oneOf(look.font, FONT_KEYS, ''),
    size: between(look.size, SIZE.min, SIZE.max, 100),
    gap: oneOf(look.gap, Object.keys(GAPS), 'normal'),
    paper: oneOf(look.paper, Object.keys(PAPERS), 'a4'),
    language: oneOf(look.language, Object.keys(LANGUAGES), language),
  };
  return cv;
}

/** A date is "2024-03", "2024" or, while it is being typed, "-03" and "202". */
const readDate = value => (typeof value === 'string' && /^\d{0,4}(-(0[1-9]|1[0-2]))?$/.test(value) ? value : '');

const itemIsBlank = item => !['name', 'place', 'city', 'from', 'to', 'text', 'link'].some(key => item[key].trim());

function cvIsBlank(cv) {
  const { person } = cv;
  return !['name', 'title', 'email', 'phone', 'city'].some(key => person[key].trim())
    && !person.photo && !person.extras.some(extra => extra.value.trim())
    && !cv.summary.trim() && cv.sections.every(section => section.items.every(itemIsBlank));
}

const letterIsBlank = ({ to, subject, text, date, greeting, closing }) =>
  ![to, subject, text].some(part => part.trim()) && [date, greeting, closing].every(part => part === null);

const isEmpty = cv => cvIsBlank(cv) && letterIsBlank(cv.letter);

/** What a letter says until the user writes something else there: today's date, "Dear Hiring Manager," and "Kind regards,". */
function usualWords({ language: code, paper }) {
  const { greeting, closing } = LANGUAGES[code].cv, now = new Date();
  const place = code !== 'en' ? code : paper === 'us' ? 'en-US' : 'en-GB';
  let date = new Intl.DateTimeFormat(`${place}-u-nu-latn`, { dateStyle: 'long' }).format(now);
  // Chrome has no Azerbaijani month names and writes "2026 M12 28".
  if (/\bM\d\d\b/.test(date)) date = `${now.getDate()} ${LANGUAGES[code].program.months[now.getMonth()]} ${now.getFullYear()}`;
  return { date, greeting, closing };
}

/** Shown in the preview until the first letter is typed, in the language of the CV. */
function exampleCv(look) {
  const { name, title, city, summary, job, earlierJob, school, skills, course, letter } = LANGUAGES[look.language].example;
  const item = fields => ({ ...newItem(), ...fields });
  const jobItem = ({ name, place, done }, dates) => item({ name, place, city, ...dates, text: done.map(line => `- ${line}`).join('\n') });
  const others = ['en', 'de', 'fr'].filter(code => code !== look.language);
  const cv = emptyCv();
  return {
    ...cv, look, summary,
    letter: { ...cv.letter, to: letter.to.join('\n'), subject: letter.subject, text: letter.text.join('\n\n') },
    person: { ...cv.person, name, title, city, email: 'mail@example.com', phone: '000 000 0000', extras: [{ kind: 'linkedin', label: '', value: 'linkedin.com/in/example' }] },
    sections: Object.entries({
      work: [jobItem(job, { from: '2023-03', now: true }), jobItem(earlierJob, { from: '2020-06', to: '2023-02' })],
      school: [item({ ...school, city, from: '2016', to: '2020' })],
      skill: skills.map((skill, at) => item({ name: skill, level: at % 2 ? '3' : '4' })),
      language: [item({ name: nameOfLanguage(others[0], look.language), level: 'B2' }), item({ name: nameOfLanguage(others[1], look.language), level: 'A2' })],
      course: [item({ name: course, from: '2021-04' })],
    }).map(([kind, items]) => ({ kind, title: '', items })),
  };
}
