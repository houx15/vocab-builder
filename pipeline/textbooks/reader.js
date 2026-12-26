const get = (id) => document.getElementById(id);
const audio = get('audio');
const state = {
  unit: null, section: null, mode: 'text', active: null,
  heard: new Set(), player: 0, cancelClip: null, deadline: 0, timer: null, rehearsed: false,
};

let manifest;

function node(tag, value, className) {
  const result = document.createElement(tag);
  if (value) result.textContent = value;
  if (className) result.className = className;
  return result;
}

function button(value, action, className) {
  const result = node('button', value, className);
  result.type = 'button';
  result.addEventListener('click', action);
  return result;
}

function status(message) {
  get('status').textContent = message;
}

function selectOptions(select, records, title) {
  select.replaceChildren(...records.map((record) => new Option(title(record), record.id)));
}

function taskKey() {
  return `${manifest.book.edition}:${manifest.pdfSha256}:${state.section.id}`;
}

function complete() {
  try { return localStorage.getItem(taskKey()) === 'complete'; } catch { return false; }
}

function practiceSeconds() {
  const count = state.section.sentences.reduce((sum, sentence) => sum + sentence.text.split(/\s+/u).length, 0);
  return Math.min(60, Math.max(10, Math.ceil(count * 0.9)));
}

function showTask() {
  const done = complete();
  const total = state.section.sentences.length;
  const remaining = Math.max(0, Math.ceil((state.deadline - Date.now()) / 1000));
  get('task-progress').textContent = done ? '已完成'
    : `已听 ${state.heard.size}/${total} · ${state.rehearsed ? '跟读时间已完成' : `跟读 ${state.deadline ? remaining : practiceSeconds()} 秒`}`;
  get('timer').disabled = !!state.deadline;
  get('finish').disabled = done || !(state.rehearsed && state.heard.size === total);
}

function resetSection() {
  stop();
  clearInterval(state.timer);
  state.deadline = 0;
  state.rehearsed = false;
  state.heard.clear();
  status('');
}

function loadSection(section) {
  resetSection();
  state.section = section;
  get('section').value = section.id;
  get('section-title').textContent = section.title;
  get('page-label').textContent = `教材第 ${section.printedPage} 页`;
  renderMode();
  showTask();
}

function loadUnit(unit) {
  state.unit = unit;
  get('unit').value = unit.id;
  selectOptions(get('section'), unit.sections, (section) => `${section.printedPage} · ${section.title}`);
  get('detail').hidden = true;
  loadSection(unit.sections[0]);
}

function wordById(id) {
  return state.unit.words.find((word) => word.id === id);
}

function markActive(id) {
  state.active = id;
  for (const item of document.querySelectorAll('[data-reading]')) {
    item.classList.toggle('active', item.dataset.reading === id);
  }
}

function stop() {
  state.player++;
  state.cancelClip?.();
  audio.pause();
  markActive(null);
  get('listen').textContent = '听读一遍';
}

async function clip(path, generation) {
  if (generation !== state.player) return false;
  audio.src = path;
  return new Promise((resolve) => {
    const settle = (played) => {
      audio.removeEventListener('ended', ended);
      audio.removeEventListener('error', failed);
      if (state.cancelClip === failed) state.cancelClip = null;
      resolve(played && generation === state.player);
    };
    const ended = () => settle(true);
    const failed = () => settle(false);
    state.cancelClip = failed;
    audio.addEventListener('ended', ended, { once: true });
    audio.addEventListener('error', failed, { once: true });
    audio.play().catch(failed);
  });
}

async function playReadings(sentences, sequence = false) {
  stop();
  const generation = state.player;
  if (sequence) get('listen').textContent = '停止播放';
  status('');
  for (const sentence of sentences) {
    get('page').querySelector('.reading-words')?.remove();
    const words = document.getElementById(sentence.id)?.querySelector('.reading-words');
    if (words) words.hidden = true;
    markActive(sentence.id);
    const played = await clip(sentence.audio, generation);
    if (generation !== state.player) return;
    if (!played) {
      status('音频播放失败，请再点一次。');
      break;
    }
    state.heard.add(sentence.id);
    if (words) words.hidden = false;
    if (state.mode === 'page') get('page').append(wordButtons(sentence));
    showTask();
  }
  stop();
}

async function playAsset(path) {
  stop();
  const generation = state.player;
  if (!(await clip(path, generation)) && generation === state.player) status('音频播放失败，请再点一次。');
}

function showWord(word, moveFocus = false) {
  const detail = get('detail');
  const title = node('h2', word.text);
  title.tabIndex = -1;
  const figure = node('img');
  if (word.image && word.imageSource.kind !== 'textbookContext') figure.src = word.image;
  else figure.hidden = true;
  figure.alt = word.imageSource.caption;
  const gloss = node('p', `${word.pos}  ${word.zh}`);
  const ipaScope = word.textbookIpaScope === word.text ? '' : `${word.textbookIpaScope} `;
  const pronunciation = node('p', word.textbookIpa && !/^[-—–]+$/.test(word.textbookIpa)
    ? `教材标音 ${ipaScope}/${word.textbookIpa}/`
    : `教学音标 ${word.ipa}`, 'source');
  const chunks = node('div');
  for (const chunk of word.readingChunks) {
    const part = button(chunk.text.trim(), () => playAsset(chunk.audio), 'phrase');
    part.title = `/${chunk.ipa}/`;
    chunks.append(part);
  }
  const parts = node('div');
  for (const part of word.wordParts) {
    parts.append(button(`${part.text} · ${part.zh}`, () => playAsset(part.audio), 'phrase'));
  }
  const contexts = word.contexts.filter((context, index, all) =>
    all.findIndex((item) => item.sentenceId === context.sentenceId) === index);
  detail.replaceChildren(title, button('读单词', () => playAsset(word.audio)), gloss, pronunciation, figure, chunks);
  if (parts.children.length) detail.append(parts);
  if (word.inflectedForms?.length) {
    detail.append(node('p', `课文词形 ${word.inflectedForms.join(' · ')}`, 'source'));
  }
  for (const form of word.formPronunciations ?? []) {
    detail.append(button(`${form.labelZh} ${form.text} /${form.textbookIpa}/`,
      () => playAsset(form.audio), 'phrase'));
  }
  if (word.grammar) detail.append(node('p', word.grammar.noteZh, 'grammar'));
  if (word.glossaryOnlyExample) detail.append(node('p', '本册可定位出处为单元词汇表。', 'source'));
  detail.append(node('p', `词表第 ${word.source.appendixPage} 页 · 初见第 ${word.source.firstPage} 页`, 'source'));
  const examples = node('details');
  examples.append(node('summary', `课文原句 · ${contexts.length}`));
  for (const context of contexts) {
    examples.append(button(`第 ${context.printedPage} 页 · ${context.surface}`, () => {
      setMode('text');
      loadSection(state.unit.sections.find((section) => section.id === context.sectionId));
      const turn = state.section.sentences.find(s => s.ids.includes(context.sentenceId));
      const line = turn && document.getElementById(turn.id);
      line?.scrollIntoView({ block: 'center' });
      line?.querySelector('button')?.focus({ preventScroll: true });
    }, 'context'));
    if (context.usageZh) examples.append(node('p', context.usageZh, 'source'));
  }
  detail.append(examples);
  detail.hidden = false;
  if (moveFocus) title.focus();
}

function groupReadings(lines) {
  const turns = [];
  for (let i = 0; i < lines.length;) {
    const first = lines[i];
    const parts = lines.slice(i, i + (first.turn?.count ?? 1));
    turns.push({
      ...first, ...first.turn,
      ids: parts.map(s => s.id), zh: parts.map(s => s.zh).join(''),
      targets: parts.flatMap(s => s.targets),
      semanticChunks: parts.flatMap(s => s.semanticChunks),
    });
    i += parts.length;
  }
  return turns;
}

function wordButtons(sentence) {
  const row = node('div', null, 'reading-words');
  row.setAttribute('aria-label', '重点单词');
  for (const id of new Set(sentence.targets.map(hit => hit.wordId))) {
    const word = wordById(id);
    if (word.text.toLowerCase() !== sentence.text.toLowerCase()) {
      row.append(button(word.text + ' · ' + word.zh, () => playAsset(word.audio), 'word-hit'));
    }
  }
  return row;
}

function textLine(sentence) {
  const line = node('article', null, sentence.isKeySentence ? 'line key' : 'line');
  line.dataset.reading = sentence.id;
  line.id = sentence.id;
  if (sentence.speaker) line.append(node('p', sentence.speaker, 'label'));
  const english = node('div', null, 'line-text');
  english.lang = 'en';
  const play = () => playReadings([sentence]);
  const mainButton = button('播放', play, 'clip');
  mainButton.setAttribute('aria-label', `朗读 ${sentence.text}`);
  english.append(mainButton);
  english.append(button(sentence.text, play, 'sentence-text'));
  const words = wordButtons(sentence);
  words.hidden = !state.heard.has(sentence.id);
  line.append(english, node('p', sentence.zh, 'zh'), words);
  if (sentence.sourceNoteZh) line.append(node('p', sentence.sourceNoteZh, 'label'));
  for (const chunk of sentence.semanticChunks) {
    const phrase = button('', () => playAsset(chunk.audio), 'phrase');
    const text = node('span', chunk.en);
    text.lang = 'en';
    phrase.append(text, node('span', chunk.zh, 'label'));
    line.append(phrase);
  }
  return line;
}

function position(element, box) {
  const [x, y, width, height] = box;
  Object.assign(element.style, {
    left: `${x*100}%`, top: `${y*100}%`, width: `${width*100}%`, height: `${height*100}%`,
  });
}

function renderPage() {
  const page = manifest.pages[state.section.pdfPage];
  const figure = node('figure', null, 'figure');
  const img = node('img');
  img.src = page.image;
  img.alt = `教材第 ${state.section.printedPage} 页`;
  img.width = page.width;
  img.height = page.height;
  figure.append(img);
  for (const sentence of state.section.sentences) {
    for (const [index, box] of sentence.boxes.entries()) {
      const hotspot = button('', () => playReadings([sentence]), sentence.isKeySentence ? 'hotspot key' : 'hotspot');
      hotspot.dataset.reading = sentence.id;
      hotspot.setAttribute('aria-label', `朗读 ${sentence.text}`);
      if (index > 0) hotspot.tabIndex = -1;
      position(hotspot, box);
      figure.append(hotspot);
    }
  }
  get('page').replaceChildren(figure);
}

function renderMode() {
  for (const mode of ['text', 'page', 'word']) {
    get(`${mode}-mode`).setAttribute('aria-pressed', String(mode === state.mode));
  }
  get('text').hidden = state.mode !== 'text';
  get('page').hidden = state.mode !== 'page';
  get('words').hidden = state.mode !== 'word';
  get('listen').hidden = state.mode === 'word';
  get('task').hidden = state.mode === 'word';
  get('section-title').textContent = state.mode === 'word' ? '单元词表' : state.section.title;
  get('page-label').hidden = state.mode === 'word';
  if (state.mode === 'text') get('text').replaceChildren(...state.section.sentences.map(textLine));
  if (state.mode === 'page') renderPage();
  if (state.mode === 'word') {
    const list = node('div', null, 'word-list');
    for (const word of state.unit.words) {
      const card = button(word.text, () => showWord(word, true), 'word-card');
      card.append(node('span', word.zh));
      list.append(card);
    }
    get('words').replaceChildren(list.children.length ? list : node('p', '复习单元沿用前六个单元的词表。'));
  }
  markActive(state.active);
}

function setMode(mode) {
  state.mode = mode;
  renderMode();
}

get('timer').addEventListener('click', () => {
  state.rehearsed = false;
  state.deadline = Date.now() + practiceSeconds() * 1000;
  state.timer = setInterval(() => {
    if (Date.now() >= state.deadline) {
      clearInterval(state.timer);
      state.deadline = 0;
      state.rehearsed = true;
    }
    showTask();
  }, 200);
  showTask();
});
get('finish').addEventListener('click', () => {
  try {
    localStorage.setItem(taskKey(), 'complete');
    showTask();
  } catch {
    status('浏览器无法保存完成状态。');
  }
});
get('listen').addEventListener('click', () => {
  if (get('listen').textContent === '停止播放') stop();
  else void playReadings(state.section.sentences, true);
});
get('unit').addEventListener('change', ({ target }) => loadUnit(manifest.units.find((unit) => unit.id === target.value)));
get('section').addEventListener('change', ({ target }) => {
  if (state.mode === 'word') state.mode = 'text';
  loadSection(state.unit.sections.find((section) => section.id === target.value));
});
for (const mode of ['text', 'page', 'word']) get(`${mode}-mode`).addEventListener('click', () => setMode(mode));

try {
  const response = await fetch('./reader.json');
  if (!response.ok) throw new Error(response.status);
  manifest = await response.json();
  for (const unit of manifest.units) {
    for (const section of unit.sections) section.sentences = groupReadings(section.sentences);
  }
  get('book').textContent = manifest.book.title;
  selectOptions(get('unit'), manifest.units, (unit) => unit.title);
  loadUnit(manifest.units[0]);
} catch {
  status('无法打开教材。请从本地 HTTP 预览打开此页面。');
}
