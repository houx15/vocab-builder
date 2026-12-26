// Browser smoke check for a loopback shelf built by vocab_pipeline.textbook_library.
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');

async function checkBook(browser, shelfUrl, book) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const errors = [];
  const missing = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) missing.push(response.url());
  });

  try {
    const bookUrl = new URL(book.preview, shelfUrl);
    const response = await page.request.get(new URL('reader.json', bookUrl).href);
    assert.equal(response.ok(), true);
    const manifest = await response.json();
    const unit = manifest.units.find(item => item.words.length > 0);
    const candidates = unit.sections.filter(section => section.sentences.some(s => s.targets.length));
    assert.ok(candidates.length, `${book.title}: missing a source section with targets`);
    const section = candidates.reduce((shortest, item) =>
      item.sentences.length < shortest.sentences.length ? item : shortest);
    const first = section.sentences[0];

    await page.clock.install();
    await page.goto(bookUrl.href);
    await page.locator('#section option').first().waitFor({ state: 'attached' });
    assert.equal(await page.locator('#unit option').count(), manifest.units.length);
    await page.locator('#unit').selectOption(unit.id);
    await page.locator('#section').selectOption(section.id);
    await page.locator('#page-mode').click();
    const image = page.locator('.figure img');
    await image.evaluate(element => element.decode());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    const imageBox = await image.boundingBox();
    const hotspot = page.locator('.hotspot').first();
    const hotspotBox = await hotspot.boundingBox();
    assert.ok(Math.abs(hotspotBox.x - (imageBox.x + (first.turn ?? first).boxes[0][0] * imageBox.width)) < 1);
    assert.ok(Math.abs(hotspotBox.y - (imageBox.y + (first.turn ?? first).boxes[0][1] * imageBox.height)) < 1);
    await hotspot.click();
    await page.waitForFunction(() => {
      const audio = document.querySelector('#audio');
      return !audio.paused && audio.currentTime > 0;
    });
    await page.locator('#listen').click();
    const total = section.sentences.reduce((n, s) => n - ((s.turn?.count ?? 1) - 1), section.sentences.length);
    const heard = `已听 ${total}/${total}`;
    await page.waitForFunction(prefix => document.querySelector('#task-progress').textContent.startsWith(prefix),
      heard, { timeout: 75000 });
    assert.equal(await page.locator('#finish').isEnabled(), false);
    await page.locator('#timer').click();
    await page.clock.fastForward(65000);
    await page.locator('#finish').click();
    assert.equal(await page.locator('#task-progress').textContent(), '已完成');

    await page.reload();
    await page.locator('#section option').first().waitFor({ state: 'attached' });
    await page.locator('#unit').selectOption(unit.id);
    await page.locator('#section').selectOption(section.id);
    assert.equal(await page.locator('#task-progress').textContent(), '已完成');
    await page.locator('#word-mode').click();
    assert.equal(await page.locator('.word-card').count(), unit.words.length);
    await page.locator('.word-card').first().click();
    const art = page.locator('#detail img');
    if (unit.words[0].image) {
      assert.equal(await art.getAttribute('src'), unit.words[0].image);
      await art.evaluate(element => element.decode());
    } else {
      assert.equal(await art.isVisible(), false);
      assert.equal(await art.getAttribute('src'), null);
    }
    assert.equal(await page.locator('#detail h2').textContent(), unit.words[0].text);
    await page.locator('#detail summary').click();
    await page.locator('#detail .context').first().click();
    assert.equal(await page.locator('#text-mode').getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('#text .line').count());

    if (manifest.units.some(item => item.words.some(word => word.inflectedForms?.length))) {
      const formUnit = manifest.units.find(item => item.words.some(word => word.inflectedForms?.length));
      const index = formUnit.words.findIndex(word => word.inflectedForms?.length);
      await page.locator('#unit').selectOption(formUnit.id);
      await page.locator('#word-mode').click();
      await page.locator('.word-card').nth(index).click();
      assert.ok((await page.locator('#detail').textContent()).includes(formUnit.words[index].inflectedForms[0]));
    }

    const figures = manifest.units.flatMap(item => item.words.map(word => word.image).filter(Boolean));
    await page.evaluate(async paths => {
      for (let start = 0; start < paths.length; start += 8) {
        await Promise.all(paths.slice(start, start + 8).map(async path => {
          const image = new Image();
          image.src = path;
          await image.decode();
          if (!image.naturalWidth) throw new Error(`Empty word figure: ${path}`);
        }));
      }
    }, [...new Set(figures)]);

    let formClips = 0;
    for (const entry of manifest.units) {
      for (const [index, word] of entry.words.entries()) {
        if (!word.formPronunciations?.length) continue;
        await page.locator('#unit').selectOption(entry.id);
        await page.locator('#word-mode').click();
        await page.locator('.word-card').nth(index).click();
        for (const form of word.formPronunciations) {
          await page.locator('#detail').getByRole('button', {
            name: `${form.labelZh} ${form.text} /${form.textbookIpa}/`, exact: true,
          }).click();
          await page.waitForFunction(path => {
            const audio = document.querySelector('#audio');
            return audio.currentSrc.endsWith(path) && !audio.paused && audio.currentTime > 0;
          }, form.audio);
          formClips++;
        }
      }
    }

    assert.deepEqual(errors, []);
    assert.deepEqual(missing, []);
    return {
      edition: book.edition,
      section: section.title,
      printedPage: section.printedPage,
      illustratedWords: figures.length,
      formClipsPlayed: formClips,
      checks: ['mobile scan geometry', 'audio playback', 'read-aloud timer', 'completion after reload', 'word card source navigation'],
    };
  } finally {
    await page.close();
  }
}

async function main() {
  const url = new URL(process.argv[2] || 'http://127.0.0.1:8766/');
  if (!['127.0.0.1', '::1', '[::1]', 'localhost'].includes(url.hostname)) throw new Error('Use a local bookshelf URL');
  const browser = await chromium.launch();
  try {
    const shelf = await browser.newPage();
    await shelf.goto(url.href);
    const response = await shelf.request.get(new URL('books.json', url).href);
    assert.ok(response.ok());
    const books = await response.json();
    assert.equal(await shelf.locator('.shelf-link').count(), books.length);
    const outcomes = await Promise.allSettled(books.map(book => checkBook(browser, url, book)));
    const failures = outcomes.filter(outcome => outcome.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(item => item.reason), 'Textbook reader checks failed');
    console.log(JSON.stringify(outcomes.map(item => item.value), null, 2));
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
