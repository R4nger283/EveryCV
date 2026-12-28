# EveryCV

Some CV sites let you fill in the whole form and then ask for money when you want to download it. This is a free page that does the same job:

https://r4nger283.github.io/EveryCV/

![The page with a finished CV](images/screenshot.png)

You type on the left and the CV appears on the right. There are five layouts, and you can change the colour, the font and the text size. If it runs over to a second page, you get a "Fit on one page" button. When you're done, press "Download PDF" and that's it. The text in the PDF is real text, not a picture, so you can select and copy it. The programs companies use to read CVs need that too.

There's a tab for the cover letter as well. It takes your name, contact details and layout from the CV, so the two look like they belong together. You can download them one by one or as a single PDF.

## How to use it

Open the address above and start typing. Nothing to install, no account. It opens on a phone too.

If you apply for different kinds of jobs, you can keep several CVs. "Your CVs" at the top shows all of them (on a phone it's behind the three dots). Make a copy there, give it a name and change what you need.

The paper is A4, or US Letter if your browser is set to a country that uses it. You can switch in the "Design" tab.

If you want to use it without internet, download `dist/EveryCV.html` and double-click it, it's the same page. On GitHub, open that file and use the download arrow at the top right.

## Where does my data go

Nowhere. The page blocks its own internet access, so it couldn't send anything even if it tried.

What you type is kept in your browser. If you clear your browser data, it's gone. So when you're finished, click the three dots at the top right and choose "Save to a file". Later you can use "Open a file" in the same place and carry on where you stopped, also on another computer. If you have several CVs, there is a button under "Your CVs" that saves all of them to one file.

If other people use the same computer, delete your CV from that menu when you're done.

## Languages

The page opens in English. With the globe at the top you can switch to Arabic, Azerbaijani, Bulgarian, Chinese, Croatian, Czech, Danish, Dutch, Finnish, French, German, Greek, Hindi, Hungarian, Indonesian, Italian, Japanese, Korean, Norwegian, Polish, Portuguese, Romanian, Russian, Slovak, Spanish, Swedish, Turkish, Ukrainian or Vietnamese.

The CV has its own language. You can use the page in English and write a German CV, just pick the language of the headings at the bottom of the "Design" tab. Headings, months and levels change to that language, and so do the date and the greeting in the letter. It doesn't translate what you wrote.

The fonts in the page have no Arabic, Chinese, Japanese, Korean or Hindi letters. For those languages you get the PDF from the print window, with "Save as PDF". If you press "Download PDF", the page tells you so and gives you a button for it.

No native speaker has checked the translations yet. If something is wrong or sounds odd, you can fix the file in `src/languages` and send a pull request.

## If you want to work on the code

```
npm install
npm run build
npm test
```

The files in `src` are put together into one file. That file is both `dist/EveryCV.html` and `docs/index.html`, the website. The tests run the page in a real browser. For Firefox and the Safari engine there is `node tools/test.mjs firefox` and `node tools/test.mjs webkit`. If the test browsers are missing, run `npx playwright install` first.

To add a language, copy `src/languages/en.json` and translate what's in it. It shows up in the list by itself.

## Licence

The code is MIT. The fonts inside are cut-down copies of Source Sans 3, Source Serif 4 and Commissioner. Those come under the SIL Open Font License (`src/fonts/OFL.txt`).
