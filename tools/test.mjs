// Tests the finished file in a real browser.
//   node tools/test.mjs [chromium|firefox|webkit] [part of a test name] [address of a published copy]
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import * as playwright from 'playwright';
import { build } from './build.mjs';
import { readPdf } from './read-pdf.mjs';

const [engine = 'chromium', only = '', published] = process.argv.slice(2);
const { target, address: file } = build();
let address = published || file;
if (engine === 'firefox' && !published) {
  // Playwright now and then loses track of a page that Firefox opens from the disk (the page itself is
  // fine: 64 of 64 reported that they were ready), so Firefox gets it from a server.
  const server = createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(readFileSync(target)); }).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  address = `http://127.0.0.1:${server.address().port}/`;
}
// Pages in one Firefox take the focus away from each other, so there every worker gets its own.
const WORKERS = 4;
const browsers = await Promise.all(Array.from({ length: engine === 'firefox' ? WORKERS : 1 }, () => playwright[engine].launch()));
const TEMPLATES = ['plain', 'side', 'split', 'band', 'classic'];

function check(condition, message) { if (!condition) throw new Error(message); }
const same = (got, wanted, message) => check(JSON.stringify(got) === JSON.stringify(wanted), `${message}\n    got    ${JSON.stringify(got)}\n    wanted ${JSON.stringify(wanted)}`);

const inUse = new AsyncLocalStorage();

async function open({ width = 1440, height = 900, stored, under = 'everycv:0', language, ...options } = {}) {
  const context = await inUse.getStore().newContext({ viewport: { width, height }, acceptDownloads: true, locale: 'en-GB', ...options });
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', error => page.problems.push(error.stack || error.message));
  page.on('console', message => { if (message.type() === 'error') page.problems.push(message.text()); });
  if (stored) await page.addInitScript(([name, text]) => { if (!sessionStorage.getItem('filled')) { sessionStorage.setItem('filled', '1'); localStorage.setItem(name, text); } }, [under, JSON.stringify(stored)]);
  await page.goto(address);
  await page.waitForSelector('body.ready');
  if (language) await page.locator('#language').selectOption(language);
  return page;
}

const item = fields => ({ name: '', place: '', city: '', from: '', to: '', now: false, text: '', link: '', level: '', ...fields });
/** The name and the city have letters that break easily. */
const cvWith = ({ person = {}, look = {}, sections = [], summary = '' } = {}) => ({
  version: 1, summary, sections,
  person: { name: 'Łucja Žáková', title: 'Accountant', email: 'lucja@example.com', phone: '07700 900123', city: 'Gdańsk', extras: [], photo: null, ...person },
  look: { template: 'plain', color: '#1f3f66', font: '', size: 100, gap: 'normal', language: 'en', ...look },
});
const openCv = async (page, cv) => {
  await page.evaluate(() => document.querySelector('#toast').classList.remove('shown'));
  await page.setInputFiles('#open-file', { name: 'cv.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(cv)) });
  await page.waitForFunction(() => document.querySelector('#toast.shown')?.textContent.includes('cv.json opened'));
  await page.evaluate(() => new Promise(done => setTimeout(done, 90))); // the preview follows 60 ms later
};
const downloaded = async (page, press) => {
  const [file] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
};
const pdfOf = async page => { const file = await downloaded(page, () => page.click('#pdf')); return { name: file.name, ...readPdf(file.bytes) }; };
/** The same file without a real download. Hundreds of those keep the disk and the virus scanner busy. */
const pdfInMemory = async page => readPdf(Buffer.from(await page.evaluate(() => new Promise(done => {
  const { createObjectURL } = URL, { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = () => {};
  URL.createObjectURL = blob => {
    Object.assign(URL, { createObjectURL });
    const reader = new FileReader();
    reader.onload = () => { HTMLAnchorElement.prototype.click = click; done(reader.result.split(',')[1]); };
    reader.readAsDataURL(blob);
    return createObjectURL.call(URL, blob);
  };
  document.getElementById('pdf').click();
})), 'base64'));
/** The open CV as it was saved. */
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem(`everycv:${localStorage.getItem('everycv-open')}`)));
const pressMenu = async (page, button) => { await page.click('#menu-button'); await page.click(button); };
/** What the CV or letter on the screen says, for comparing it with the PDF. */
const shownText = page => page.evaluate(() => { const parts = [], walk = document.createTreeWalker(document.querySelector('#pages'), NodeFilter.SHOW_TEXT); while (walk.nextNode()) parts.push(walk.currentNode.data); return parts.join(' '); });
const settle = page => page.waitForTimeout(500); // saving waits 400 ms
const toast = page => page.textContent('#toast.shown');
const wordsOf = text => text.split(/\s+/).filter(Boolean);

const tests = {
  async 'an empty CV shows the example and cannot be downloaded'() {
    const page = await open();
    check((await page.textContent('#pages')).includes('Emma Sample'), 'no example');
    await page.click('#pdf');
    check((await toast(page)).includes('Fill in a few details first'), 'no explanation');
    check(await page.evaluate(() => document.activeElement.dataset.key?.endsWith('.name')), 'the name field should get the focus');
    return page;
  },

  async 'typing shows up, is saved and is still there after a reload'() {
    const page = await open();
    await page.getByLabel('Full name').fill('Zoë Müller');
    await page.getByLabel('Job title').fill('Waiter');
    await page.getByLabel('Email').fill('zoe@');
    await page.getByLabel('Email').blur();
    check(await page.getByText('This email address looks incomplete.').isVisible(), 'a broken address should be pointed out');
    await page.getByLabel('Email').fill('zoe@example.com');
    await page.getByLabel('Email').blur();
    check(!(await page.getByText('This email address looks incomplete.').isVisible()), 'the note should go away');
    await settle(page);
    const preview = await page.textContent('#pages');
    check(preview.includes('Zoë Müller') && !preview.includes('Emma Sample'), 'the preview should show the new name');
    same(await page.textContent('#saved'), 'Saved on this device', 'saved message');
    await page.reload();
    await page.waitForSelector('body.ready');
    same(await page.getByLabel('Full name').inputValue(), 'Zoë Müller', 'name after the reload');
    return page;
  },

  async 'a job can be filled in, moved, deleted and brought back'() {
    const page = await open();
    await page.getByLabel('Full name').fill('Test Person');
    const work = page.locator('section', { has: page.getByRole('heading', { name: 'Work experience' }) });
    await work.getByLabel('Position').fill('Cashier');
    await work.getByLabel('Company').fill('Corner Shop');
    await work.getByLabel('Start: Month').selectOption('March');
    await work.getByLabel('Start: Year').pressSequentially('2x022');
    same(await work.getByLabel('Start: Year').inputValue(), '2022', 'only digits belong into a year');
    await work.getByLabel('End: Year').fill('2021');
    await work.getByLabel('End: Year').blur();
    check(await work.getByText('The end is before the start.').isVisible(), 'the wrong order should be pointed out');
    await work.getByLabel('Still ongoing').check();
    check(await work.getByLabel('End: Year').isDisabled(), 'the end must be switched off');
    await work.getByLabel('What did you do?').fill('- Till\n- Shelves\nNight shift');
    await work.getByRole('button', { name: 'Work experience: Add' }).click();
    check(await page.evaluate(() => document.activeElement.dataset.key?.endsWith('.name')), 'the new job should get the focus');
    await work.getByLabel('Position').fill('Storekeeper');
    await settle(page);
    let preview = await page.textContent('#pages');
    check(preview.includes('Mar 2022 – Present'), 'date');
    check(preview.indexOf('Cashier') < preview.indexOf('Storekeeper'), 'order');
    await work.getByRole('button', { name: 'Move up', exact: true }).click();
    await settle(page);
    preview = await page.textContent('#pages');
    check(preview.indexOf('Storekeeper') < preview.indexOf('Cashier'), 'order after moving');
    await work.getByRole('button', { name: 'Delete', exact: true }).click();
    await settle(page);
    check(!(await page.textContent('#pages')).includes('Storekeeper'), 'deleted');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await settle(page);
    check((await page.textContent('#pages')).includes('Storekeeper'), 'brought back');
    return page;
  },

  async 'skills: Enter adds, commas split, Backspace removes'() {
    const page = await open();
    await page.getByLabel('Skill 1', { exact: true }).fill('Excel, Word; Access');
    await page.keyboard.press('Enter');
    same((await stored(page).catch(() => null))?.sections, undefined, 'nothing is saved yet');
    await settle(page);
    same((await stored(page)).sections[2].items.map(one => one.name), ['Excel', 'Word', 'Access'], 'three skills');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Presenting');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Backspace');
    await settle(page);
    same((await stored(page)).sections[2].items.map(one => one.name), ['Excel', 'Word', 'Access', 'Presenting'], 'four skills');
    await page.getByLabel('Excel: Level').selectOption('Very good');
    await settle(page);
    check((await page.textContent('#pages')).includes('Very good'), 'level');
    return page;
  },

  async 'extra details, new sections, own titles'() {
    const page = await open();
    await page.getByLabel('Full name').fill('Test Person');
    await page.getByRole('button', { name: 'LinkedIn', exact: true }).click();
    await page.keyboard.type('test-person');
    await page.getByRole('button', { name: 'Driving licence', exact: true }).click();
    await page.keyboard.type('B');
    await page.getByRole('button', { name: 'Your own section' }).click();
    await page.keyboard.type('Volunteering');
    await page.getByLabel('Content').fill('- Weekends at the animal shelter');
    await page.getByRole('button', { name: 'Work experience: Change title' }).click();
    await page.keyboard.type('Internships');
    await page.getByLabel('Position').fill('Trainee');
    await settle(page);
    const text = await page.textContent('#pages');
    for (const part of ['linkedin.com/in/test-person', 'Driving licence: B', 'Volunteering', 'Weekends at the animal shelter', 'Internships']) check(text.includes(part), `${part} is missing`);
    await page.getByRole('button', { name: 'LinkedIn: Delete' }).click();
    await settle(page);
    check(!(await page.textContent('#pages')).includes('linkedin'), 'removed');
    return page;
  },

  async 'every look setting changes the page'() {
    const page = await open({ stored: cvWith({ sections: [{ kind: 'work', title: '', items: [item({ name: 'Specialist', from: '2020-05', now: true })] }] }) });
    await page.click('#tab-look');
    const sheet = page.locator('#pages .sheet').first();
    const css = name => sheet.evaluate((el, key) => getComputedStyle(el).getPropertyValue(key).trim(), name);
    for (const [index, name] of ['Simple', 'Sidebar', 'Columns', 'Banner', 'Classic'].entries()) {
      await page.locator('.templates').getByText(name, { exact: true }).click();
      await settle(page);
      check((await sheet.getAttribute('class')).includes(`t-${TEMPLATES[index]}`), name);
    }
    same(await page.locator('.thumb .sheet').count(), 5, 'pictures of the designs');
    check((await css('font-family')).startsWith('"CV Serif"') || (await css('font-family')).startsWith('CV Serif'), 'Classic comes with its own font');
    await page.locator('.segments').getByText('Round').click();
    await page.locator('.swatches label[title=Burgundy]').click();
    await page.getByRole('slider', { name: 'Text size' }).fill('110');
    await page.locator('.segments').getByText('Wide').click();
    await settle(page);
    const before = await page.textContent('#pages');
    check(before.includes('WORK EXPERIENCE') && before.includes('May 2020 – Present'), 'English');
    await page.getByLabel('Language of the headings').selectOption('Deutsch');
    await settle(page);
    check((await css('font-family')).includes('CV Round'), 'font');
    same(await css('--fill'), '#7b2436', 'colour');
    same(await css('--k'), '1.1', 'size');
    same(await css('--g'), '1.3', 'spacing');
    const text = await page.textContent('#pages');
    check(text.includes('BERUFSERFAHRUNG') && text.includes('05/2020 – heute'), 'German');
    return page;
  },

  async 'capital letters follow the language of the CV'() {
    const sections = [{ kind: 'interest', title: '', items: [item({ text: 'Kitab' })] }, { kind: 'skill', title: 'Rəqəmsal işlər', items: [item({ name: 'Excel' })] }];
    const page = await open({ stored: cvWith({ look: { template: 'classic', language: 'az' }, sections }) });
    const text = await page.textContent('#pages');
    check(text.includes('MARAQLAR') && text.includes('RƏQƏMSAL İŞLƏR'), `Azerbaijani capitals: ${text}`);
    return page;
  },

  async 'the PDF has the same text, links, title and picture'() {
    const page = await open({ stored: cvWith({ person: { extras: [{ kind: 'website', label: '', value: 'https://www.example.com/(cv)/' }, { kind: 'github', label: '', value: 'lucja' }] }, summary: 'İşıq, Gəncə, Gdańsk, Łódź, Straße, façade, Ελλάδα, Київ; 1,200 € — “quoted”, 1.200 ₴…',
      sections: [{ kind: 'work', title: '', items: [item({ name: 'Specialist', place: 'Company', from: '2020-05', to: '2024-01', text: '- One\n- Two' })] }] }) });
    for (const template of TEMPLATES) {
      await page.click('#tab-look');
      await page.locator(`.thumb[data-template=${template}]`).click();
      const pdf = await pdfOf(page);
      same(pdf.name, 'Łucja Žáková CV.pdf', 'file name');
      same(pdf.title, 'Łucja Žáková CV', 'title');
      same(pdf.pages.length, 1, 'pages');
      const shown = await page.evaluate(() => { const parts = [], walk = document.createTreeWalker(document.querySelector('#pages .sheet'), NodeFilter.SHOW_TEXT); while (walk.nextNode()) parts.push(walk.currentNode.data); return parts.join(' '); });
      same(wordsOf(pdf.pages[0].text), wordsOf(shown), `${template}: text`);
      same([...pdf.pages[0].links].sort(), ['https://github.com/lucja', 'https://www.example.com/\\(cv\\)', 'mailto:lucja@example.com', 'tel:07700900123'], `${template}: links`);
    }
    return page;
  },

  async 'letters that are not in the fonts lead to the print dialog'() {
    const page = await open({ stored: { ...cvWith({ summary: 'العربية' }), letter: { text: 'Hello' } } });
    let files = 0;
    page.on('download', () => { files++; });
    await page.click('#pdf');
    await page.waitForSelector('#toast.shown');
    check((await toast(page)).includes("Our fonts don't have these letters"), 'explanation');
    check(await page.locator('#toast').getByRole('button', { name: 'Print' }).isVisible(), 'button');
    await page.waitForTimeout(300);
    same(files, 0, 'no file without those letters');
    // The print dialog gets what was asked for, and that also names the file.
    await page.evaluate(() => { window.print = () => { window.printed = [document.title, [...document.querySelectorAll('#print .sheet')].map(el => (el.classList.contains('letter') ? 'letter' : 'cv'))]; }; });
    const print = async () => { await page.locator('#toast').getByRole('button', { name: 'Print' }).click(); return page.evaluate(() => { const { printed } = window; dispatchEvent(new Event('afterprint')); return [...printed, document.title, document.querySelectorAll('#print .sheet').length]; }); };
    same(await print(), ['Łucja Žáková CV', ['cv'], 'EveryCV: Free CV and resume maker', 1], 'the CV');
    await pressMenu(page, '#both');
    await page.waitForSelector('#toast.shown');
    same(await print(), ['Łucja Žáková Cover letter + CV', ['letter', 'cv'], 'EveryCV: Free CV and resume maker', 1], 'both');
    return page;
  },

  async 'a long CV is squeezed onto one page and back'() {
    const text = Array.from({ length: 6 }, (_, at) => `- Thing ${at + 1} I did and its result`).join('\n');
    const page = await open({ stored: cvWith({ sections: [{ kind: 'work', title: '', items: Array.from({ length: 5 }, (_, at) => item({ name: `Job ${at + 1}`, place: 'Place', from: '2020', to: '2021', text })) }] }) });
    same(await page.textContent('#page-count'), 'Pages: 2', 'before');
    await page.click('#fit');
    await settle(page);
    same(await page.textContent('#page-count'), 'Pages: 1', 'after');
    check(await page.locator('#fit').isHidden(), 'the button should go away');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await settle(page);
    same(await page.textContent('#page-count'), 'Pages: 2', 'taken back');
    return page;
  },

  async 'saving to a file and opening it again'() {
    const page = await open({ stored: cvWith({ summary: 'A short summary' }) });
    await page.click('#menu-button');
    const file = await downloaded(page, () => page.click('#save-file'));
    same(file.name, 'Łucja Žáková CV (editable).json', 'file name');
    await page.click('#menu-button');
    await page.click('#clear');
    await settle(page);
    check((await page.textContent('#pages')).includes('Emma Sample'), 'cleared');
    await page.setInputFiles('#open-file', { name: file.name, mimeType: 'application/json', buffer: file.bytes });
    await settle(page);
    check((await page.textContent('#pages')).includes('A short summary'), 'opened');
    return page;
  },

  async 'a broken or hostile file does no harm'() {
    const page = await open({ stored: cvWith() });
    for (const content of ['', 'not json', '[]', '{"person":1}', 'null', '{"person":{},"sections":{}}']) {
      await page.setInputFiles('#open-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(content) });
      await page.waitForFunction(() => document.querySelector('#toast.shown')?.textContent.includes('could not be opened'));
      await page.evaluate(() => document.querySelector('#toast').classList.remove('shown'));
    }
    check((await page.textContent('#pages')).includes('Łucja Žáková'), 'the CV must still be there');
    const evil = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
    const cv = Object.assign(cvWith({ summary: evil, person: { name: evil, extras: [{ kind: 'website', label: '', value: 'javascript:window.hacked=1' }, { kind: 'nonsense', value: 'x' }, 7] },
      look: { template: 'nonsense', color: 'red;}', size: 1e9, gap: 'toString', font: '__proto__', language: 'constructor' },
      sections: [{ kind: 'work', title: evil, items: [item({ name: evil, text: evil, link: 'javascript:alert(1)', from: 'x', level: {} }), null, 5] }, { kind: 'nonsense', items: [] }, null] }), { label: evil, letter: { to: [evil], subject: evil, text: evil, greeting: 7, date: evil, size: '1', gap: 'constructor' } });
    await openCv(page, cv);
    same(await page.evaluate(() => [window.hacked, document.querySelectorAll('#pages script, #pages img').length]), [undefined, 0], 'nothing may run');
    check(!(await page.locator('#pages a').evaluateAll(links => links.map(link => link.href))).some(link => /^javascript/i.test(link)), 'no script links');
    await settle(page);
    const { look, letter } = await stored(page);
    same(look, { template: 'plain', color: '#1f3f66', font: '', size: 116, gap: 'normal', paper: 'a4', language: 'en' }, 'look');
    same(letter, { to: '', date: evil, subject: evil, greeting: null, text: evil, closing: null, size: 100, gap: 'normal' }, 'letter');
    for (const tab of ['#tab-letter', '#cvs-button']) await page.click(tab);
    await settle(page);
    same(await page.evaluate(() => [window.hacked, document.querySelectorAll('main script, main img').length]), [undefined, 0], 'nothing may run in the letter and the list either');
    return page;
  },

  async 'the photo is kept, moved, zoomed and put into the PDF'() {
    const page = await open({ stored: cvWith() });
    const picture = Buffer.from(await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 1500; canvas.height = 2000; const pen = canvas.getContext('2d'); pen.fillStyle = '#c33'; pen.fillRect(0, 0, 1500, 1000); pen.fillStyle = '#33c'; pen.fillRect(0, 1000, 1500, 1000); return canvas.toDataURL('image/png').split(',')[1]; }), 'base64');
    await page.setInputFiles('#photo-file', { name: 'photo.png', mimeType: 'image/png', buffer: picture });
    await page.waitForSelector('.crop img');
    await settle(page);
    let { photo } = (await stored(page)).person;
    same([photo.width, photo.height, photo.zoom], [675, 900, 1], 'made smaller');
    await page.getByLabel('Zoom').fill('2');
    const box = await page.locator('.crop').boundingBox();
    await page.mouse.move(box.x + 50, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 20, { steps: 4 });
    await page.mouse.up();
    await page.locator('.crop').press('ArrowLeft');
    await settle(page);
    const before = photo;
    ({ photo } = (await stored(page)).person);
    check(photo.zoom === 2 && photo.x < before.x && photo.y > before.y, `moved: ${JSON.stringify({ ...photo, data: 0 })}`);
    same((await pdfOf(page)).pictures, 1, 'picture in the PDF');
    await page.setInputFiles('#photo-file', { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('nonsense') });
    await page.waitForFunction(() => document.querySelector('#toast.shown')?.textContent.includes('This picture could not be opened'));
    check(await page.locator('.crop img').isVisible(), 'the old photo stays');
    await page.locator('.photo-form').getByRole('button', { name: 'Delete' }).click();
    await settle(page);
    same((await stored(page)).person.photo, null, 'removed');
    return page;
  },

  async 'nothing can be sent anywhere'() {
    const page = await open();
    const results = await page.evaluate(async () => {
      const tries = {
        fetch: () => fetch('https://example.com/?x=1', { mode: 'no-cors' }),
        beacon: () => { if (navigator.sendBeacon('https://example.com/', 'x')) throw new Error('blocked later'); },
        image: () => new Promise((done, fail) => { const image = new Image(); image.onload = done; image.onerror = () => fail(new Error('blocked')); image.src = 'https://example.com/x.png'; }),
      };
      const seen = [];
      document.addEventListener('securitypolicyviolation', event => seen.push(event.effectiveDirective));
      for (const attempt of Object.values(tries)) await Promise.resolve().then(attempt).catch(() => {});
      await new Promise(done => setTimeout(done, 200));
      return [...new Set(seen)].sort();
    });
    same(results, ['connect-src', 'img-src'], 'the browser must refuse');
    page.problems.length = 0; // the refusals themselves are reported as errors
    return page;
  },

  async 'fits every screen, and the preview has its own tab on a phone'() {
    const long = 'Averylongwordwithoutanyspaces'.repeat(3);
    const page = await open({ width: 390, height: 780, stored: cvWith({ person: { name: `Name ${long}` }, sections: [{ kind: 'work', title: long, items: [item({ name: long, place: long, from: '2020-01', now: true, text: long }), item({ name: 'Second' })] }, { kind: 'skill', title: '', items: [item({ name: long })] }, { kind: 'language', title: '', items: [item({ name: 'German', level: 'B2' })] }] }) });
    for (const width of [320, 390, 768, 959, 960, 1280, 1920]) {
      await page.setViewportSize({ width, height: 780 });
      for (const tab of width < 960 ? ['info', 'letter', 'look', 'cvs', 'preview'] : ['info', 'letter', 'look', 'cvs']) {
        if (tab === 'cvs') await page.evaluate(() => document.querySelector('#cvs-item').click()); else await page.click(`#tab-${tab}`);
        await page.waitForTimeout(60);
        const wide = await page.evaluate(() => ['info', 'letter', 'look', 'cvs', 'preview'].map(id => document.getElementById(id)).concat(document.documentElement).filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.id || 'page'));
        same(wide, [], `${width} px, ${tab}: scrolls sideways`);
        if (tab === 'preview' || width >= 960) check(await page.locator('#pages .sheet').first().isVisible(), `${width} px: no preview`);
      }
    }
    return page;
  },

  async 'the print dialog gets whole pages, A4 or US Letter'() {
    if (engine !== 'chromium') return null; // only Chromium can print to a file from here
    const text = '- One of the many things done there\n'.repeat(30);
    const page = await open({ stored: cvWith({ look: { template: 'side' }, sections: [{ kind: 'work', title: '', items: [item({ name: 'Job', text }), item({ name: 'Job', text })] }] }) });
    const shown = await page.locator('#pages .sheet').count();
    const printed = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    same((printed.match(/\/Type\s*\/Page\b/g) || []).length, shown, 'pages');
    check(shown > 1 && /\/MediaBox\s*\[0 0 59[45][.\d]* 84[12][.\d]*\]/.test(printed), 'A4');
    await page.click('#tab-look');
    await page.locator('.segments').getByText('US Letter').click();
    await settle(page);
    const onLetter = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    same((onLetter.match(/\/Type\s*\/Page\b/g) || []).length, await page.locator('#pages .sheet').count(), 'pages on US Letter');
    check(/\/MediaBox\s*\[0 0 612 792\]/.test(onLetter), 'US Letter');
    return page;
  },
};

// ---------------------------------------------------------------- languages

const folder = new URL('../src/languages/', import.meta.url);
const LANGUAGES = Object.fromEntries(readdirSync(folder).map(name => [name.replace('.json', ''), JSON.parse(readFileSync(new URL(name, folder), 'utf8'))]));
const BY_PRINTING = ['ar', 'hi', 'ja', 'ko', 'zh']; // their letters are not in our fonts

tests['all languages have the same texts'] = async () => {
  const shape = value => (Array.isArray(value) ? value.map(shape) : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, key === 'to' ? '' : shape(one)])) // an address has as many lines as is usual there
    : (value.match(/\{\w+\}/g) || []).sort().join());
  const texts = value => (typeof value === 'string' ? [value] : Object.values(value).flatMap(texts));
  const wanted = { ...shape(LANGUAGES.en), cv: { ...shape(LANGUAGES.en.cv), date: '' } };
  for (const [code, language] of Object.entries(LANGUAGES)) {
    same({ ...shape(language), cv: { ...shape(language.cv), date: '' } }, wanted, code);
    same(texts(language).filter(text => !text || text !== text.trim() || text !== text.normalize('NFC')), [], `${code}: empty or untidy`);
    check(language.program.openFailed.includes(language.program.saveFile), `${code}: a message calls the button by another name`);
    check(/\{year\}/.test(language.cv.date) && /\{(month|mm|m)\}/.test(language.cv.date), `${code}: date`);
    const months = Array.from({ length: 12 }, (_, at) => new Intl.DateTimeFormat(code, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, at, 15))));
    // Greek has another form of the name for use in a date, only the beginning is the same.
    const start = name => name.normalize('NFD').replace(/\u0301/g, '').toLowerCase().slice(0, code === 'el' ? 3 : 99);
    same(language.program.months.map(start), months.map(start), `${code}: months`);
  }
  return null;
};

// One test for each language, so that the four workers have the same amount to do.
for (const code of Object.keys(LANGUAGES)) {
  tests[`the program in ${LANGUAGES[code].name}`] = async () => {
    const { program, cv, example } = LANGUAGES[code];
    const page = await open({ width: 360, height: 740, locale: code, language: code });
    await page.waitForFunction(wanted => document.querySelector('#pages .sheet')?.lang === wanted, code);
    same(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir, document.title, document.querySelector('#language').value]), [code, code === 'ar' ? 'rtl' : 'ltr', `EveryCV: ${program.title}`, code], `${code}: language of the page`);
    check((await page.textContent('#pages')).includes(example.name), `${code}: the example is in another language`);
    for (const width of [320, 360, 768, 1280]) {
      await page.setViewportSize({ width, height: 740 });
      const wide = await page.evaluate(async tabs => {
        const found = [];
        for (const tab of tabs) {
          document.getElementById(tab === 'cvs' ? 'cvs-item' : `tab-${tab}`).click();
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const parts = [document.documentElement, ...document.querySelectorAll('.pane, #preview, .top, .tabs, .tabs button, .switch, .segments, .chips, .item-tools, .card-new')];
          found.push(...parts.filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => `${tab}: ${el.id || el.className || 'page'}`));
          if (document.querySelector('.top').offsetHeight > 72) found.push(`${tab}: the bar at the top is too high`);
        }
        return found;
      }, width < 960 ? ['info', 'letter', 'preview', 'cvs', 'look'] : ['info', 'letter', 'cvs', 'look']);
      same(wide, [], `${code}, ${width} px: scrolls sideways`);
    }
    // The example as if somebody had written it, once in every design.
    const look = await page.evaluate(() => document.querySelector('#pages .sheet').lang);
    same(look, code, `${code}: language of the CV`);
    const level = { skill: '3', language: 'B1' };
    const written = Object.assign(cvWith({ look: { language: code }, summary: example.summary, person: { ...example, email: 'a@example.com', extras: Object.keys(cv.extras).slice(3).map(kind => ({ kind, label: '', value: 'x' })) },
      sections: Object.keys(cv.sections).map(kind => ({ kind, title: '', items: [item({ ...example.job, text: example.job.done.map(line => `- ${line}`).join('\n'), from: '2020-08', now: true, level: level[kind] })] })) }), { letter: { to: example.letter.to.join('\n'), subject: example.letter.subject, text: example.letter.text.join('\n\n') } });
    for (const template of TEMPLATES) {
      written.look.template = template;
      await page.setInputFiles('#open-file', { name: 'cv.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(written)) });
      await page.waitForFunction(wanted => document.querySelector(`#pages .sheet.t-${wanted}`) && !document.querySelector('#pages.example'), template);
      const text = await shownText(page);
      const bars = template === 'side' || template === 'band'; // instead of a word for the level of a skill
      for (const part of [example.job.name, cv.now, bars ? '' : cv.skillLevels[3], `${cv.languageLevels.B1} (B1)`, cv.extras.birth]) check(text.includes(part), `${code}, ${template}: "${part}" is missing`);
      const upper = one => (template === 'classic' ? one.toLocaleUpperCase(code) : one);
      for (const part of Object.values(cv.sections)) check(text.includes(upper(part)), `${code}, ${template}: "${part}" is missing`);
      await page.evaluate(() => document.querySelector('#toast').classList.remove('shown'));
      if (BY_PRINTING.includes(code)) {
        await page.click('#pdf');
        await page.waitForSelector('#toast.shown');
        check(await page.locator('#toast').getByRole('button', { name: program.print, exact: true }).isVisible(), `${code}: no way to the print dialog`);
        check((await toast(page)).length < 330, `${code}: message too long`);
      } else {
        const pdf = await pdfInMemory(page);
        // without the spaces, because a word like "demi-journée" may be divided at the end of a line
        same(wordsOf(pdf.pages.map(one => one.text).join('')).join(''), wordsOf(text).join(''), `${code}, ${template}: PDF`);
      }
    }
    // The letter, every language in another design.
    const template = TEMPLATES[Object.keys(LANGUAGES).indexOf(code) % TEMPLATES.length];
    await page.evaluate(wanted => document.querySelector(`.thumb[data-template=${wanted}]`).closest('label').click(), template);
    await page.evaluate(() => document.querySelector('#switch [data-part=letter]').click());
    await page.waitForFunction(wanted => document.querySelector(`#pages .sheet.letter.t-${wanted}`), template);
    const text = await shownText(page);
    const date = new Intl.DateTimeFormat(`${code === 'en' ? 'en-GB' : code}-u-nu-latn`, { dateStyle: 'long' }).format(new Date());
    for (const part of [example.name, date, cv.greeting, cv.closing, example.letter.subject, ...example.letter.to, ...example.letter.text]) check(text.includes(part), `${code}, letter: "${part}" is missing`);
    same(await page.locator('#pages .sheet').count(), 1, `${code}: pages of the letter`);
    if (!BY_PRINTING.includes(code)) same(wordsOf((await pdfInMemory(page)).pages[0].text).join(''), wordsOf(text).join(''), `${code}: PDF of the letter`);
    return page;
  };
}

Object.assign(tests, {
  async 'the page opens in English everywhere'() {
    for (const locale of ['de-DE', 'fr-CA', 'ar', 'ja']) {
      const page = await open({ locale });
      same(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir, document.title, document.querySelector('#title').textContent, document.querySelector('#pages .sheet').lang]),
        ['en', 'ltr', 'EveryCV: Free CV and resume maker', 'EveryCV', 'en'], `a browser in ${locale}`);
      same(page.problems, [], 'errors in the console');
      await page.context().close();
    }
    return null;
  },

  async 'another language can be picked and is remembered'() {
    const page = await open();
    const shown = () => page.evaluate(() => [document.documentElement.lang, document.querySelector('#tab-look').textContent]);
    await page.locator('#language').selectOption('Deutsch');
    same(await shown(), ['de', LANGUAGES.de.program.look], 'German');
    await settle(page);
    check((await page.textContent('#pages')).includes(LANGUAGES.de.example.name), 'the headings of an empty CV follow');
    await page.getByLabel(LANGUAGES.de.program.fullName).fill('Test Person');
    await page.locator('#language').selectOption('Italiano');
    await settle(page);
    same((await stored(page)).look.language, 'it', 'the headings follow');
    check((await toast(page)).includes(`${LANGUAGES.it.program.headingsLanguage}: Italiano`), 'and the message says so');
    await page.locator('#toast').getByRole('button', { name: LANGUAGES.it.program.undo }).click();
    await settle(page);
    same((await stored(page)).look.language, 'de', 'taken back');
    await page.locator('#language').selectOption('Polski');
    await settle(page);
    same((await stored(page)).look.language, 'de', 'a CV with a language of its own keeps it');
    await page.reload();
    await page.waitForSelector('body.ready');
    same([...await shown(), await page.locator('#saved').textContent()], ['pl', LANGUAGES.pl.program.look, LANGUAGES.pl.program.saved], 'after a reload');
    return page;
  },

  async 'the one CV of the first versions is still there'() {
    const kept = page => page.evaluate(() => Object.keys(localStorage).map(key => key.replace(/:.+/, ':')).sort());
    for (const under of ['my-cv', 'everycv']) {
      const page = await open({ under, stored: cvWith({ look: { language: 'de' }, summary: 'Written before' }) });
      check((await page.textContent('#pages')).includes('Written before'), 'it must be shown');
      same(await kept(page), ['everycv:'], 'it moves to its new place');
      await page.reload();
      await page.waitForSelector('body.ready');
      check((await page.textContent('#pages')).includes('Written before'), 'and stays there');
      same(page.problems, [], 'errors in the console');
      await page.context().close();
    }
    const other = await open({ under: 'my-cv', stored: cvWith({ look: { language: 'de' }, person: { name: '', title: '', email: '', phone: '', city: '' } }) });
    check((await other.textContent('#pages')).includes('Emma Sample'), 'one without a word in it is not taken over');
    return other;
  },

  async 'Arabic runs from right to left'() {
    const page = await open({ language: 'ar', stored: cvWith({ look: { language: 'ar', template: 'side' }, person: { phone: '+44 7700 900123' } }) });
    const places = await page.evaluate(() => {
      const box = selector => { const { left, right, top } = document.querySelector(selector).getBoundingClientRect(); return { left, right, top }; };
      return { paper: box('#pages .paper'), sheet: box('#pages .sheet'), aside: box('#pages .aside'), main: box('#pages .main'), form: box('#info'), preview: box('#preview') };
    });
    check(Math.abs(places.paper.left - places.sheet.left) < 1 && Math.abs(places.paper.right - places.sheet.right) < 1, `the page must fill its paper: ${JSON.stringify(places)}`);
    check(places.aside.left > places.main.left && places.form.left > places.preview.left, 'the other way round');
    same(await page.locator('#pages [dir=ltr]').allTextContents(), ['lucja@example.com', '+44 7700 900123'], 'addresses and numbers stay as they are');
    same(await page.evaluate(() => [...document.querySelectorAll('#info input[type=email], #info textarea')].slice(0, 2).map(el => [Boolean(el.value), getComputedStyle(el).direction])), [[true, 'ltr'], [false, 'rtl']], 'an empty field begins on the right');
    return page;
  },

  async 'a long text without spaces continues on the next page'() {
    const text = '営業とお客様対応を担当しました。見積もりから納品まで、約束した日を守ります。'.repeat(90);
    const page = await open({ stored: cvWith({ look: { language: 'ja' }, summary: text }) });
    const parts = await page.evaluate(() => [...document.querySelectorAll('#pages .sheet .t')].map(el => el.textContent));
    same(parts.join(''), text, 'every letter');
    check(parts.length > 1 && parts.every(part => !/^[、。]/.test(part)), `no page may begin with a full stop: ${parts.map(part => part.slice(0, 3))}`);
    const outside = await page.evaluate(() => [...document.querySelectorAll('#pages .col')].filter(col => col.scrollHeight > col.clientHeight + 1).length);
    same(outside, 0, 'sticks out');
    return page;
  },
});

// ---------------------------------------------------------------- the letter, several CVs, paper

Object.assign(tests, {
  async 'the letter: example, usual words, own words, PDF, both in one file'() {
    const page = await open(), form = page.locator('#letter');
    const today = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date());
    await page.click('#tab-letter');
    await settle(page);
    let text = await shownText(page);
    for (const part of ['Emma Sample', today, 'Dear Hiring Manager,', 'Kind regards,', 'Application for Business Sales Specialist']) check(text.includes(part), `example: ${part}`);
    check((await page.textContent('#page-count')).startsWith('Example letter.'), 'note');
    await page.click('#pdf');
    check((await toast(page)).includes('Fill in a few details first'), 'nothing to download yet');
    check(await page.evaluate(() => document.querySelector('#letter').contains(document.activeElement)), 'the first field of the letter should get the focus');

    await page.click('#tab-info');
    await page.getByLabel('Full name').fill('Zoë Müller');
    await page.click('#tab-letter');
    await settle(page);
    check((await shownText(page)).includes('Zoë Müller') && (await shownText(page)).includes('Example Lighting'), 'the example letter with the own name');
    check(await page.locator('#letter-tools').isHidden(), 'nothing to delete yet');
    same(await form.getByLabel('Date').inputValue(), today, 'date');
    await form.getByLabel('Recipient').fill('Corner Shop\nMs Miller\n\nLeeds');
    await form.getByLabel('Subject').fill('Your advertisement');
    await form.getByLabel('Text', { exact: true }).fill('First line\nsecond line\n\nNew paragraph\n- one\n- two');
    await settle(page);
    const lines = () => page.evaluate(() => [...document.querySelectorAll('#pages .letter .p, #pages .letter .li')].map(el => `${el.classList.contains('gap') ? '| ' : ''}${el.textContent}`));
    same(await lines(), ['| Dear Hiring Manager,', '| First line', 'second line', '| New paragraph', '•one', '•two', 'Kind regards,'], 'lines and paragraphs');
    await form.getByLabel('Greeting').fill('Dear Ms Miller,');
    await form.getByLabel('Closing').fill('');
    await settle(page);
    same(await lines(), ['| Dear Ms Miller,', '| First line', 'second line', '| New paragraph', '•one', '•two'], 'own greeting, no closing');
    same((await stored(page)).letter, { to: 'Corner Shop\nMs Miller\n\nLeeds', date: null, subject: 'Your advertisement', greeting: 'Dear Ms Miller,', text: 'First line\nsecond line\n\nNew paragraph\n- one\n- two', closing: '', size: 100, gap: 'normal' }, 'saved');

    text = await shownText(page);
    const letter = await pdfOf(page);
    same([letter.name, letter.title], ['Zoë Müller Cover letter.pdf', 'Zoë Müller Cover letter'], 'name of the file');
    same(wordsOf(letter.pages[0].text), wordsOf(text), 'text of the PDF');
    await page.locator('#switch').getByRole('button', { name: 'CV' }).click();
    check(!(await shownText(page)).includes('Corner Shop'), 'the CV is shown again');
    same((await pdfOf(page)).name, 'Zoë Müller CV.pdf', 'name of the CV');
    await page.click('#menu-button');
    const both = await downloaded(page, () => page.click('#both'));
    const { pages } = readPdf(both.bytes);
    same([both.name, pages.length, pages[0].text.includes('Corner Shop'), pages[1].text.includes('Corner Shop')], ['Zoë Müller Cover letter + CV.pdf', 2, true, false], 'both in one file');

    await page.click('#tab-letter');
    await page.locator('#letter-tools').getByRole('button', { name: 'Delete' }).click();
    await settle(page);
    check((await shownText(page)).includes('Example Lighting') && await form.getByLabel('Recipient').inputValue() === '', 'deleted');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await settle(page);
    check((await shownText(page)).includes('Corner Shop'), 'brought back');
    await page.reload();
    await page.waitForSelector('body.ready');
    check((await shownText(page)).includes('Zoë Müller') && !(await shownText(page)).includes('Corner Shop'), 'after a reload it starts with the CV');
    await page.locator('#switch').getByRole('button', { name: 'Letter' }).click();
    check((await shownText(page)).includes('Corner Shop'), 'and the letter is still there');
    return page;
  },

  async 'the letter has a text size of its own'() {
    const text = Array.from({ length: 16 }, (_, at) => `Paragraph ${at + 1}. ${'Something about the work and what came of it. '.repeat(4)}`).join('\n\n');
    const page = await open({ stored: { ...cvWith(), letter: { text } } });
    await page.click('#tab-letter');
    await settle(page);
    same(await page.textContent('#page-count'), 'Pages: 2', 'before');
    same(await page.locator('#pages .number').allTextContents(), ['Łucja Žáková1/2', 'Łucja Žáková2/2'], 'page numbers');
    same((await pdfOf(page)).pages.length, 2, 'pages of the PDF');
    await page.click('#fit');
    await settle(page);
    same(await page.textContent('#page-count'), 'Pages: 1', 'after');
    const { letter, look } = await stored(page);
    check(letter.size < 100 && look.size === 100 && look.gap === 'normal', 'the size of the CV must stay');
    await page.click('#tab-look');
    same(await page.getByRole('slider', { name: 'Text size' }).inputValue(), String(letter.size), 'the slider belongs to what is shown');
    await page.locator('#switch').getByRole('button', { name: 'CV' }).click();
    same(await page.getByRole('slider', { name: 'Text size' }).inputValue(), '100', 'the slider of the CV');
    return page;
  },

  async 'very long words stay inside the letter'() {
    const long = 'Averylongwordwithoutanyspaces'.repeat(8);
    const letter = { to: `${long}\n${long}`, date: long, subject: long, greeting: long, text: `${long} ${long}\n- ${long}`, closing: long };
    for (const paper of ['a4', 'us']) {
      const page = await open({ stored: { ...cvWith({ person: { name: long, title: long, city: long }, look: { paper } }), letter } });
      await page.locator('#switch').getByRole('button', { name: 'Letter' }).click();
      await page.click('#tab-look');
      for (const template of TEMPLATES) {
        await page.locator(`.thumb[data-template=${template}]`).click();
        await page.waitForFunction(wanted => document.querySelector(`#pages .sheet.letter.t-${wanted}`), template);
        same(await page.evaluate(() => [...document.querySelectorAll('#pages .sheet')].flatMap(sheet => {
          const box = sheet.getBoundingClientRect(), range = document.createRange(), outside = [];
          const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) {
            range.selectNodeContents(walk.currentNode);
            if ([...range.getClientRects()].some(one => one.left < box.left + 20 || one.right > box.right - 20)) outside.push(walk.currentNode.parentElement.className);
          }
          return outside;
        })), [], `${paper}, ${template}: sticks out`);
      }
      same(page.problems, [], 'errors in the console');
      await page.context().close();
    }
    return null;
  },

  async 'several CVs: new, duplicate, rename, open, delete, undo'() {
    const page = await open();
    const cards = () => page.locator('.card').evaluateAll(all => all.map(card => { const field = card.querySelector('input'); return (card.classList.contains('current') ? '* ' : '') + (field.value || field.placeholder); }));
    const list = async () => { if (!(await page.locator('#cvs').isVisible())) await page.click('#cvs-button'); await page.waitForTimeout(100); return cards(); };
    same(await list(), [], 'an empty CV is not in the list');
    await page.click('#tab-info');
    await page.getByLabel('Full name').fill('Test Person');
    await page.getByLabel('Job title').fill('Cook');
    same(await list(), ['* Cook, Test Person'], 'one CV');
    same(await page.locator('.card .thumb .sheet').count(), 1, 'its picture');

    await page.getByRole('button', { name: 'Cook, Test Person: Duplicate' }).click();
    await page.keyboard.type('For the hotel');
    await settle(page);
    same(await cards(), ['For the hotel', '* Cook, Test Person'], 'the copy is there, the first one stays open');
    same((await page.textContent('#cvs-name')), 'Your CVs (2)', 'their number');
    await page.getByRole('button', { name: /^Cook, Test Person \(2\): Open$|^For the hotel: Open$/ }).click();
    check(await page.locator('#info').isVisible(), 'the form of the opened CV');
    await page.getByLabel('Job title').fill('Head chef');
    same(await list(), ['* For the hotel', 'Cook, Test Person'], 'only the open one was changed');

    await page.getByRole('button', { name: 'New CV' }).click();
    await settle(page);
    check((await shownText(page)).includes('Emma Sample'), 'a new CV is empty');
    same(await list(), ['For the hotel', 'Cook, Test Person'], 'and not in the list yet');
    await page.getByRole('button', { name: 'For the hotel: Open' }).click();
    await settle(page);
    same(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('everycv:')).length), 2, 'the empty one is gone');

    await list();
    await page.getByRole('button', { name: 'For the hotel: Delete' }).click();
    same(await cards(), ['* Cook, Test Person'], 'deleted, the other one is open');
    await settle(page);
    same(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('everycv:')).length), 1, 'deleted for good');
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await settle(page);
    same(await cards(), ['* For the hotel', 'Cook, Test Person'], 'brought back and open again');
    check((await shownText(page)).includes('Head chef'), 'with what it said');

    // A message may still offer to take something back when another CV is already open.
    await page.click('#tab-info');
    await page.getByRole('button', { name: 'Skills: Delete' }).click();
    await list();
    await page.getByRole('button', { name: 'Cook, Test Person: Open' }).click();
    await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
    await settle(page);
    same([(await stored(page)).person.title, (await stored(page)).sections.length], ['Head chef', 4], 'taken back in the right CV');
    same(await list(), ['* For the hotel', 'Cook, Test Person'], 'which is open again');

    await pressMenu(page, '#clear');
    same(await cards(), ['* Cook, Test Person'], 'the list shows what is left');
    await page.reload();
    await page.waitForSelector('body.ready');
    check((await shownText(page)).includes('Cook'), 'the open one is still there after a reload');
    await pressMenu(page, '#clear');
    check(await page.locator('#info').isVisible() && (await shownText(page)).includes('Emma Sample'), 'nothing left: an empty form');
    return page;
  },

  async 'all CVs in one file, and opening a file adds to what is there'() {
    const page = await open({ stored: cvWith({ person: { name: 'First' } }) });
    await openCv(page, cvWith({ person: { name: 'Second' } }));
    await openCv(page, { ...cvWith({ person: { name: 'Third' } }), label: 'Three', letter: { subject: 'Hello' } });
    await page.click('#cvs-button');
    const names = () => page.locator('.card input').evaluateAll(all => all.map(field => field.value || field.placeholder));
    same(await names(), ['Three', 'Accountant, Second', 'Accountant, First'], 'all three, the newest first');
    const file = await downloaded(page, () => page.getByRole('button', { name: 'Save all to a file' }).click());
    check(/^EveryCV \d{4}-\d\d-\d\d\.json$/.test(file.name), file.name);
    const other = await open();
    await other.setInputFiles('#open-file', { name: file.name, mimeType: 'application/json', buffer: file.bytes });
    await other.waitForFunction(() => document.querySelector('#toast.shown')?.textContent.includes('opened'));
    same(await other.locator('.card input').evaluateAll(all => all.map(field => field.value || field.placeholder)), ['Three', 'Accountant, Second', 'Accountant, First'], 'on another computer');
    await settle(other);
    same((await stored(other)).letter.subject, 'Hello', 'with the letter');
    same(other.problems, [], 'errors in the console');
    await other.context().close();
    return page;
  },

  async 'the same CV in two tabs of the browser'() {
    const page = await open({ stored: cvWith() });
    const other = await page.context().newPage();
    await other.goto(address);
    await other.waitForSelector('body.ready');
    await other.getByLabel('Full name').fill('Changed Over There');
    await page.waitForFunction(() => document.querySelector('#pages').textContent.includes('Changed Over There'));
    same(await page.getByLabel('Full name').inputValue(), 'Changed Over There', 'the form follows');
    return page;
  },

  async 'without storage everything works until the page is closed'() {
    const context = await inUse.getStore().newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' });
    const page = await context.newPage();
    page.problems = [];
    page.on('pageerror', error => page.problems.push(error.stack || error.message));
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError'); } }));
    await page.goto(address);
    await page.waitForSelector('body.ready');
    same(await page.textContent('#saved'), "Can't save here, save to a file", 'said at once');
    await page.getByLabel('Full name').fill('Test Person');
    await page.click('#cvs-button');
    await page.getByRole('button', { name: 'Test Person: Duplicate' }).click();
    await settle(page);
    same(await page.locator('.card').count(), 2, 'two CVs');
    same(await page.textContent('#saved'), "Can't save here, save to a file", 'still said');
    return page;
  },

  async 'US Letter: the usual paper over there, and in the PDF'() {
    for (const [locale, timezoneId, wanted] of [['en-US', 'America/New_York', 'us'], ['fr-CA', 'America/Toronto', 'us'], ['en-US', 'Europe/Berlin', 'a4'], ['de-DE', 'Europe/Berlin', 'a4'], ['pt-BR', 'America/Sao_Paulo', 'a4']]) {
      const other = await open({ locale, timezoneId });
      check((await other.locator('#pages .sheet').getAttribute('class')).split(' ').includes(wanted), `${locale} in ${timezoneId}: ${wanted}`);
      await other.context().close();
    }
    const page = await open({ stored: { ...cvWith(), letter: { text: 'Hello' } } });
    const size = () => page.locator('#pages .paper').evaluate(el => { const { width, height } = el.getBoundingClientRect(); return Math.round(height / width * 1000); });
    const boxes = async part => { const file = await downloaded(page, part ? async () => pressMenu(page, part) : () => page.click('#pdf')); return [...new Set(file.bytes.toString('latin1').match(/\/MediaBox \[[^\]]+\]/g))]; };
    same([await size(), await boxes()], [1414, ['/MediaBox [0 0 595.276 841.89]']], 'an older CV stays on A4');
    await page.click('#tab-look');
    await page.locator('.segments').getByText('US Letter').click();
    await settle(page);
    same([await size(), await boxes(), await boxes('#both')], [1294, ['/MediaBox [0 0 612 792]'], ['/MediaBox [0 0 612 792]']], 'US Letter');
    same(await page.evaluate(() => [...document.querySelectorAll('.thumb')].filter(el => el.clientWidth).map(el => Math.round(el.clientHeight / el.clientWidth * 100)).filter(one => one !== 129)), [], 'pictures of the designs');
    return page;
  },
});

// Random CVs and letters in every design: no word may get lost, nothing may stick out, no heading may stand alone at the bottom.
function randomCv(seed, template) {
  let state = seed * 7919 + 1;
  const random = limit => { state = (state * 48271) % 2147483647; return state % limit; };
  const word = () => ['work', 'customers', 'façade', 'development', 'reporting', 'Łódź', 'process', 'and', 'with', 'management', 'records', 'measured'][random(12)] + random(1000);
  const words = count => Array.from({ length: count }, word).join(' ');
  const text = () => Array.from({ length: random(9) }, () => (random(2) ? '- ' : '') + words(1 + random(random(4) ? 24 : 160))).join('\n');
  const kinds = ['work', 'school', 'project', 'course', 'reference', 'skill', 'language', 'interest', 'custom'];
  const sections = Array.from({ length: 3 + random(6) }, () => {
    const kind = kinds[random(kinds.length)];
    return { kind, title: random(4) ? '' : words(1 + random(5)), items: Array.from({ length: 1 + random(kind === 'work' ? 7 : 5) }, () => item({
      name: words(1 + random(4)), place: words(random(4)), city: random(2) ? word() : '', from: `20${10 + random(9)}-0${1 + random(9)}`, now: !random(3), text: kind === 'reference' ? '' : text(), level: kind === 'skill' ? String(random(5)) : ['', 'A2', 'C1'][random(3)] })) };
  });
  const cv = cvWith({ summary: words(random(2) ? 30 : 260), sections, look: { template, size: 84 + random(17) * 2, gap: ['tight', 'normal', 'wide'][random(3)] },
    person: { extras: random(2) ? [{ kind: 'address', label: '', value: words(12) }, { kind: 'birth', label: '', value: word() }] : [] } });
  const letter = { to: words(random(6)).replaceAll(' ', '\n'), subject: words(random(9)), text: Array.from({ length: 1 + random(4) }, text).join('\n\n'), greeting: random(3) ? null : words(3), closing: random(3) ? null : '', size: cv.look.size, gap: cv.look.gap };
  return { ...cv, letter };
}

for (const template of TEMPLATES) {
  tests[`random CVs and letters in "${template}" keep every word`] = async () => {
    const page = await open({ stored: cvWith() });
    const inspect = () => page.evaluate(() => {
      const sheets = [...document.querySelectorAll('#print .sheet')];
      document.getElementById('print').style.cssText = 'display:block;position:absolute;left:0;top:0;visibility:hidden';
      const report = {
        words: sheets.map(sheet => { const copy = sheet.cloneNode(true); copy.querySelector('.number')?.remove(); const parts = [], walk = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT); while (walk.nextNode()) parts.push(walk.currentNode.data); return parts.join(' '); }).join(' '),
        outside: sheets.flatMap((sheet, page) => [...sheet.querySelectorAll('.col')].filter(col => col.scrollHeight > col.clientHeight + 1 || col.scrollWidth > col.clientWidth + 1).map(() => page + 1)),
        alone: sheets.flatMap((sheet, page) => [...sheet.querySelectorAll('.col')].filter(col => col.lastElementChild?.tagName === 'H2').map(() => page + 1)),
        empty: sheets.filter(sheet => ![...sheet.querySelectorAll('.col')].some(col => col.children.length)).length,
      };
      document.getElementById('print').style.cssText = '';
      return report;
    });
    for (let seed = 1; seed <= 12; seed++) {
      const cv = randomCv(seed, template);
      await openCv(page, cv);
      const examine = (result, text, what) => {
        const has = new Map();
        for (const one of wordsOf(result.words.toLowerCase().replace(/[,•]/g, ' '))) has.set(one, (has.get(one) || 0) + 1);
        const lost = wordsOf(text.toLowerCase().replace(/(^|\s)-(?=\s)/g, ' ')).filter(one => { const left = has.get(one) || 0; has.set(one, left - 1); return left <= 0; });
        same(lost.slice(0, 5), [], `${what} ${seed}: lost words (${lost.length})`);
        same([result.outside, result.alone, result.empty], [[], [], 0], `${what} ${seed}: sticks out / heading alone / empty page`);
      };
      examine(await inspect(), [cv.summary, ...cv.person.extras.map(extra => extra.value), ...cv.sections.flatMap(({ kind, title, items }) => [title, ...items.flatMap(one => {
        if (kind === 'interest' || kind === 'custom') return [one.text];
        if (kind === 'skill' || kind === 'language') return [one.name];
        return kind === 'reference' ? [one.name, one.place] : [one.name, one.place, one.city, one.text];
      })])].join(' '), 'CV');
      await page.evaluate(() => document.querySelector('#switch [data-part=letter]').click());
      const { to, subject, text, greeting, closing } = cv.letter;
      examine(await inspect(), ['łucja žáková', to, subject, text, greeting ?? 'dear hiring manager', closing ?? 'kind regards'].join(' '), 'letter');
    }
    return page;
  };
}

// ---------------------------------------------------------------- four at a time

const waiting = Object.entries(tests).filter(([name]) => name.includes(only));
const total = waiting.length;
let failed = 0;
const began = Date.now();
await Promise.all(Array.from({ length: WORKERS }, (_, worker) => inUse.run(browsers[worker % browsers.length], async () => {
  while (waiting.length) {
    const [name, run] = waiting.shift();
    const started = Date.now();
    try {
      const page = await run();
      if (page) { same(page.problems, [], 'errors in the console'); await page.context().close(); }
      console.log(`ok    ${name}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n    ${error.message.slice(0, 900)}`);
    }
  }
})));
await Promise.all(browsers.map(browser => browser.close()));
console.log(`${engine}: ${total - failed} of ${total} passed in ${((Date.now() - began) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
