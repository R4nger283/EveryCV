// Takes the pictures for the README and for links shared in chats. The person in them is made up.
//   node tools/pictures.mjs
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from './build.mjs';

const item = fields => ({ name: '', place: '', city: '', from: '', to: '', now: false, text: '', link: '', level: '', ...fields });
const cv = {
  version: 1,
  person: {
    name: 'Emma Sample', title: 'Sales and Customer Relations Specialist', email: 'emma@example.com', phone: '07700 900123', city: 'Leeds', photo: null,
    extras: [{ kind: 'website', label: '', value: 'emma.example.com' }, { kind: 'licence', label: '', value: 'B' }],
  },
  summary: 'Six years in retail and business sales. I listen to customers, deliver on the day I promised and keep things in writing.',
  sections: [
    { kind: 'work', title: '', items: [
      item({ name: 'Business Sales Specialist', place: 'Sample Furniture', city: 'Leeds', from: '2023-03', now: true, text: '- Look after 45 business customers from quote to delivery\n- Cut the time for a quote from two days to half a day\n- Trained three new colleagues' }),
      item({ name: 'Shop Assistant', place: 'Demo Textiles', city: 'Leeds', from: '2020-06', to: '2023-02', text: '- Till, stock counts and window displays\n- Best sales figures in the shop in 2022' }),
    ] },
    { kind: 'school', title: '', items: [item({ name: 'Business Administration, BA', place: 'Sample University', city: 'Leeds', from: '2016', to: '2020', text: 'Final project on delivery times in furniture shops' })] },
    { kind: 'skill', title: '', items: [['Excel', '4'], ['CRM software', '3'], ['Writing quotes', '4'], ['Presenting', '3']].map(([name, level]) => item({ name, level })) },
    { kind: 'language', title: '', items: [item({ name: 'German', level: 'B2' }), item({ name: 'French', level: 'A2' })] },
  ],
  letter: { to: 'Example Lighting\nHuman Resources\nLeeds', subject: 'Application for Business Sales Specialist', text: 'I was glad to read that you are looking for someone in business sales.' },
  look: { template: 'side', color: '#0d5a63', font: '', size: 100, gap: 'normal', language: 'en' },
};

const { address } = build();
const path = name => fileURLToPath(new URL(`../${name}`, import.meta.url));
mkdirSync(path('images'), { recursive: true });
const browser = await chromium.launch();
await Promise.all([
  ['images/screenshot.png', { viewport: { width: 1360, height: 850 }, deviceScaleFactor: 1.5 }],
  ['docs/share.png', { viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 }],
].map(async ([name, options]) => {
  const page = await (await browser.newContext({ locale: 'en-GB', ...options })).newPage();
  await page.addInitScript(text => localStorage.setItem('everycv:0', text), JSON.stringify(cv));
  await page.goto(address);
  await page.waitForSelector('body.ready');
  await page.click('#tab-look');
  await page.waitForSelector('.thumb .sheet');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path(name) });
}));
await browser.close();
