// PDF описания и презентации из docs/*.html через установленный Microsoft Edge.
// Необязательный инструмент для материалов сдачи.
//   npm start  ·  npm i --no-save playwright-core
//   node scripts/build-pdf.cjs http://localhost:5173/docs/description.html docs/description.pdf a4
//   node scripts/build-pdf.cjs http://localhost:5173/docs/slides.html docs/presentation.pdf slides
const { chromium } = require('playwright-core');

(async () => {
  const [url, out, kind = 'a4', preview] = process.argv.slice(2);
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: kind === 'slides' ? { width: 1920, height: 1080 } : { width: 1240, height: 1754 } });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  if (preview) await page.screenshot({ path: preview, fullPage: kind !== 'slides' });
  const opts = kind === 'slides'
    ? { path: out, width: '1920px', height: '1080px', printBackground: true, pageRanges: '' }
    : { path: out, format: 'A4', printBackground: true, preferCSSPageSize: true };
  await page.pdf(opts);
  const pages = await page.evaluate(() => document.querySelectorAll('.slide').length);
  console.log('ok', out, kind === 'slides' ? `slides: ${pages}` : '');
  await browser.close();
})();
