// ИИ-диспетчер: боковая панель чата. Общая для обоих интерфейсов (ОБХОД и корневая диспетчерская).
// Интерфейс подключает панель через адаптер:
//   mountAssistant({
//     app: 'obhod',
//     snapshot: () => ({...}),            // что сейчас видит диспетчер (уходит модели как данные)
//     tools: { name: async (input) => {...} }, // руки ИИ в интерфейсе
//     toolLabel: (name, input) => 'Открываю «Автопарк»',
//     suggestions: () => ['…'],           // подсказки-вопросы под текущую ситуацию
//     onLayout: () => {},                 // панель открылась/закрылась — перерисовать карту
//   })
// Ключ ИИ живёт на сервере (/api/assistant). Без сервера (GitHub Pages) панель честно говорит, как включить ИИ.

const API = '/api/assistant';
const STORE = 'ai-panel/v1';
const MAX_STEPS = 10;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICONS = {
  spark: '<path d="M12 3.2l1.9 5.2 5.3 1.9-5.3 1.9L12 17.4l-1.9-5.2-5.3-1.9 5.3-1.9z"/><path d="M18.6 15.4l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z"/>',
  send: '<path d="M4.5 12h13M12.5 6l6 6-6 6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 107.5-7.5A7.4 7.4 0 006.6 6.8"/><path d="M4.5 3.5v4.5H9"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5"/><path d="M12 17.2v.3"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
};
const icon = (name, cls = '') => `<svg class="ai-ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

/** Безопасный mini-markdown: **жирный**, `код`, списки «- » и «1. », абзацы. */
function md(text) {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = null;
  const flush = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();
    const ul = /^\s*[-•*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.tag !== tag) {
        flush();
        list = { tag, items: [] };
      }
      list.items.push((ul ?? ol)[1]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    out.push(`<p>${inline(line.replace(/^#+\s*/, ''))}</p>`);
  }
  flush();
  return out.join('');
}

export function mountAssistant(adapter) {
  const saved = (() => {
    try {
      return JSON.parse(sessionStorage.getItem(`${STORE}/${adapter.app}`) ?? 'null');
    } catch {
      return null;
    }
  })();
  const prefs = (() => {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? '{}');
    } catch {
      return {};
    }
  })();

  const S = {
    open: prefs.open ?? window.innerWidth > 1180,
    history: saved?.history ?? [], // сообщения Anthropic Messages API — как есть, вместе с блоками размышлений
    items: saved?.items ?? [], // что показано в ленте
    lastState: saved?.lastState ?? null,
    busy: false,
    online: null,
    model: null,
    abort: null,
  };

  /* ---------------------------------------------------------- разметка */

  const root = document.createElement('aside');
  root.className = 'ai';
  root.setAttribute('aria-label', 'ИИ-диспетчер');
  root.innerHTML = `
    <div class="ai-head">
      <div class="ai-mark">${icon('spark')}</div>
      <div class="ai-title">
        <b>ИИ-диспетчер</b>
        <span class="ai-sub"><i class="ai-led"></i><span class="ai-status">подключаюсь…</span></span>
      </div>
      <button class="ai-hbtn" data-ai="reset" title="Новый диалог">${icon('reset')}</button>
      <button class="ai-hbtn" data-ai="close" title="Свернуть панель (Ctrl + /)">${icon('close')}</button>
    </div>
    <div class="ai-feed" role="log" aria-live="polite"></div>
    <div class="ai-chips"></div>
    <form class="ai-form">
      <textarea class="ai-input" rows="1" placeholder="Спросите про смену или попросите показать…" aria-label="Сообщение ИИ-диспетчеру"></textarea>
      <div class="ai-form-row">
        <span class="ai-hint">Enter — отправить · Shift+Enter — перенос</span>
        <button type="button" class="ai-fbtn ai-mic" data-ai="mic" title="Сказать голосом" hidden>${icon('mic')}</button>
        <button type="submit" class="ai-send" title="Отправить">${icon('send')}</button>
      </div>
    </form>`;
  const launcher = document.createElement('button');
  launcher.className = 'ai-launch';
  launcher.type = 'button';
  launcher.title = 'ИИ-диспетчер (Ctrl + /)';
  launcher.innerHTML = `${icon('spark')}<span>ИИ-диспетчер</span>`;
  document.body.append(root, launcher);

  const $feed = root.querySelector('.ai-feed');
  const $chips = root.querySelector('.ai-chips');
  const $form = root.querySelector('.ai-form');
  const $input = root.querySelector('.ai-input');
  const $send = root.querySelector('.ai-send');
  const $status = root.querySelector('.ai-status');
  const $mic = root.querySelector('.ai-mic');

  /* ---------------------------------------------------------- открытие */

  function setOpen(open) {
    S.open = open;
    document.body.classList.toggle('ai-open', open);
    try {
      localStorage.setItem(STORE, JSON.stringify({ ...prefs, open }));
    } catch {
      /* без хранилища */
    }
    adapter.onLayout?.();
    // Карта и прочие размеры подстраиваются под новую ширину страницы.
    setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
    if (open) {
      renderChips();
      setTimeout(() => $input.focus({ preventScroll: true }), 120);
    }
  }

  launcher.addEventListener('click', () => setOpen(true));
  root.querySelector('[data-ai="close"]').addEventListener('click', () => setOpen(false));
  root.querySelector('[data-ai="reset"]').addEventListener('click', () => {
    S.abort?.abort();
    S.history = [];
    S.items = [];
    S.lastState = null;
    persist();
    renderFeed();
    renderChips();
    $input.focus();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      setOpen(!S.open);
    }
  });

  /* ---------------------------------------------------------- лента */

  function persist() {
    try {
      sessionStorage.setItem(`${STORE}/${adapter.app}`, JSON.stringify({ history: S.history, items: S.items, lastState: S.lastState }));
    } catch {
      /* переписка не сохранится между перезагрузками — не страшно */
    }
  }

  const itemHtml = (it) => {
    if (it.kind === 'user') return `<div class="ai-msg ai-user"><div class="ai-bubble">${esc(it.text)}</div></div>`;
    if (it.kind === 'tool')
      return `<div class="ai-step ${it.status === 'error' ? 'is-error' : it.status === 'done' ? 'is-done' : 'is-run'}">${icon(it.status === 'error' ? 'alert' : it.status === 'done' ? 'check' : 'dot')}<span>${esc(it.label)}</span>${it.note ? `<em>${esc(it.note)}</em>` : ''}</div>`;
    if (it.kind === 'error') return `<div class="ai-note is-error">${icon('alert')}<div>${esc(it.text)}</div></div>`;
    return `<div class="ai-msg ai-bot"><div class="ai-text">${md(it.text)}${it.streaming ? '<i class="ai-caret"></i>' : ''}</div></div>`;
  };

  function welcomeHtml() {
    if (S.online === false) {
      return `<div class="ai-welcome is-off">
        <b>ИИ-диспетчер работает через сервер приложения</b>
        <p>Ключ ИИ хранится только на сервере, поэтому в статической копии сайта помощник выключен. Запустите локально:</p>
        <code>npm start</code><p>и откройте <b>localhost:5173/obhod/</b>.</p>
      </div>`;
    }
    return `<div class="ai-welcome">
      <b>Я вижу вашу смену и план.</b>
      <ul>
        <li>объясню, почему план именно такой и почему площадка отложена;</li>
        <li>посчитаю «что если»: задержка машины, новый лимит, переполненный бак;</li>
        <li>открою нужный экран и покажу площадку на карте;</li>
        <li>изменения не применяю сам — открываю вариант, решение за вами.</li>
      </ul>
    </div>`;
  }

  function renderFeed() {
    $feed.innerHTML = (S.items.length ? '' : welcomeHtml()) + S.items.map(itemHtml).join('') + (S.busy && !S.items.at(-1)?.streaming ? '<div class="ai-typing"><i></i><i></i><i></i></div>' : '');
    $feed.scrollTop = $feed.scrollHeight;
  }

  function patchLast() {
    const last = S.items.at(-1);
    const el = $feed.lastElementChild;
    if (!last || !el) return renderFeed();
    const tmp = document.createElement('div');
    tmp.innerHTML = itemHtml(last);
    if (el.classList.contains('ai-typing')) return renderFeed();
    el.replaceWith(tmp.firstElementChild);
    $feed.scrollTop = $feed.scrollHeight;
  }

  function renderChips() {
    if (S.online === false) {
      $chips.innerHTML = '';
      return;
    }
    let list = [];
    try {
      list = adapter.suggestions?.() ?? [];
    } catch {
      list = [];
    }
    $chips.innerHTML = list
      .slice(0, 4)
      .map((q) => `<button type="button" class="ai-chip" data-q="${esc(q)}">${esc(q)}</button>`)
      .join('');
    $chips.hidden = S.busy || list.length === 0;
  }

  $chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-q]');
    if (b && !S.busy) ask(b.dataset.q);
  });

  function setBusy(busy) {
    S.busy = busy;
    root.classList.toggle('is-busy', busy);
    $send.innerHTML = icon(busy ? 'stop' : 'send');
    $send.title = busy ? 'Остановить' : 'Отправить';
    $chips.hidden = busy;
    if (!busy) renderChips();
  }

  function setStatus() {
    root.classList.toggle('is-offline', S.online === false);
    $status.textContent =
      S.online === null ? 'подключаюсь…' : S.online ? `онлайн · ${S.model ? S.model.replace('claude-', 'Claude ').replace(/-(\d)-(\d)$/, ' $1.$2').replace('opus', 'Opus').replace('sonnet', 'Sonnet').replace('haiku', 'Haiku') : 'Claude'} · видит вашу смену` : 'нужен сервер приложения';
  }

  /* ---------------------------------------------------------- ввод */

  const grow = () => {
    $input.style.height = 'auto';
    $input.style.height = `${Math.min(160, $input.scrollHeight)}px`;
  };
  $input.addEventListener('input', grow);
  $input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $form.requestSubmit();
    }
    e.stopPropagation(); // горячие клавиши приложения (Enter = «Пересчитать») не должны срабатывать из чата
  });
  $form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (S.busy) {
      S.abort?.abort();
      return;
    }
    const text = $input.value.trim();
    if (!text) return;
    $input.value = '';
    grow();
    ask(text);
  });

  // Голосовой ввод (Chrome / Edge): диспетчер говорит, текст появляется в поле.
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Rec) {
    $mic.hidden = false;
    let rec = null;
    $mic.addEventListener('click', () => {
      if (rec) {
        rec.stop();
        return;
      }
      rec = new Rec();
      rec.lang = 'ru-RU';
      rec.interimResults = true;
      const base = $input.value ? `${$input.value.trim()} ` : '';
      rec.onresult = (ev) => {
        const text = [...ev.results].map((r) => r[0].transcript).join('');
        $input.value = base + text;
        grow();
        if (ev.results[ev.results.length - 1].isFinal && text.trim()) {
          rec.stop();
          setTimeout(() => $form.requestSubmit(), 150);
        }
      };
      rec.onend = () => {
        rec = null;
        $mic.classList.remove('is-on');
      };
      rec.onerror = () => rec?.stop();
      $mic.classList.add('is-on');
      rec.start();
    });
  }

  /* ---------------------------------------------------------- диалог */

  function stateBlock() {
    let snap;
    try {
      snap = JSON.stringify(adapter.snapshot());
    } catch (err) {
      snap = JSON.stringify({ error: `состояние недоступно: ${err.message}` });
    }
    if (snap === S.lastState) return null;
    S.lastState = snap;
    return { type: 'text', text: `<состояние_экрана>\n${snap}\n</состояние_экрана>` };
  }

  async function ask(text) {
    if (S.busy) return;
    if (!S.open) setOpen(true);
    if (S.online === false) await checkHealth();
    if (S.online === false) {
      S.items.push({ kind: 'user', text }, { kind: 'error', text: 'ИИ недоступен: откройте приложение через сервер (npm start).' });
      renderFeed();
      return;
    }
    const content = [];
    const st = stateBlock();
    if (st) content.push(st);
    content.push({ type: 'text', text });
    S.history.push({ role: 'user', content });
    S.items.push({ kind: 'user', text });
    setBusy(true);
    renderFeed();
    try {
      await runLoop();
    } finally {
      setBusy(false);
      renderFeed();
      persist();
    }
  }

  async function runLoop() {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      const reply = { kind: 'bot', text: '', streaming: true };
      let shown = false;
      const toolItems = new Map();
      let result;
      try {
        result = await streamTurn({
          onText(delta) {
            reply.text += delta;
            if (!shown) {
              // Служебные заметки модели между шагами (без кириллицы) диспетчеру не показываем.
              if (!/[А-Яа-яЁё]/.test(reply.text)) return;
              S.items.push(reply);
              shown = true;
            }
            if (shown && S.items.at(-1) === reply) patchLast();
            else renderFeed();
          },
          onTool(block) {
            const item = { kind: 'tool', status: 'run', label: label(block.name, block.input) };
            toolItems.set(block.id, item);
            S.items.push(item);
            renderFeed();
          },
        });
      } catch (err) {
        reply.streaming = false;
        if (!shown || !reply.text) S.items = S.items.filter((x) => x !== reply);
        // Ход прерван: история должна остаться корректной для следующего вопроса.
        const last = S.history.at(-1);
        if (last?.role === 'user' && !last.content.some?.((b) => b.type === 'tool_result')) {
          S.history.pop();
          S.lastState = null;
        } else if (last?.role === 'user') {
          S.history.pop();
          S.history.pop();
          S.lastState = null;
        }
        toolItems.forEach((it) => it.status === 'run' && (it.status = 'error'));
        if (err.name !== 'AbortError') S.items.push({ kind: 'error', text: err.message });
        else S.items.push({ kind: 'error', text: 'Остановлено.' });
        return;
      }
      reply.streaming = false;
      S.history.push({ role: 'assistant', content: result.content });
      if (!shown && reply.text.trim() && result.stop_reason !== 'tool_use') S.items.push(reply);

      if (result.stop_reason === 'refusal') {
        S.items.push({ kind: 'error', text: 'ИИ отказался отвечать на этот запрос. Переформулируйте вопрос о смене.' });
        return;
      }
      if (result.stop_reason === 'max_tokens') {
        S.items.push({ kind: 'error', text: 'Ответ получился слишком длинным и обрезан.' });
      }
      const uses = result.content.filter((b) => b.type === 'tool_use');
      if (result.stop_reason !== 'tool_use' || uses.length === 0) {
        renderFeed();
        return;
      }

      // Выполняем инструменты в интерфейсе и возвращаем результаты одним сообщением.
      const results = [];
      for (const use of uses) {
        let item = toolItems.get(use.id);
        if (!item) {
          item = { kind: 'tool', status: 'run', label: label(use.name, use.input) };
          S.items.push(item);
        }
        item.label = label(use.name, use.input);
        renderFeed();
        try {
          const fn = adapter.tools[use.name];
          if (!fn) throw new Error(`Инструмент ${use.name} недоступен в этом интерфейсе`);
          const out = await fn(use.input ?? {});
          item.status = 'done';
          if (out && typeof out === 'object' && out.note) item.note = out.note;
          results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(out ?? { ok: true }) });
        } catch (err) {
          item.status = 'error';
          item.note = err.message;
          results.push({ type: 'tool_result', tool_use_id: use.id, content: err.message, is_error: true });
        }
        renderFeed();
        await new Promise((r) => setTimeout(r, 120)); // чтобы глаз успел увидеть смену экрана
      }
      const st = stateBlock();
      if (st) results.push(st);
      S.history.push({ role: 'user', content: results });
      persist();
    }
    S.items.push({ kind: 'error', text: 'Слишком много шагов подряд — остановился. Уточните вопрос.' });
  }

  const label = (name, input) => {
    try {
      return adapter.toolLabel?.(name, input) ?? name;
    } catch {
      return name;
    }
  };

  async function streamTurn({ onText, onTool }) {
    S.abort = new AbortController();
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: adapter.app, messages: S.history }),
      signal: S.abort.signal,
    });
    if (!res.ok) {
      let msg = `Сервер ИИ ответил ${res.status}`;
      try {
        msg = (await res.json()).error ?? msg;
      } catch {
        /* не JSON */
      }
      if (res.status === 404) {
        S.online = false;
        setStatus();
      }
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let final = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const ev = /^event: (.+)$/m.exec(chunk)?.[1];
        const data = /^data: (.*)$/m.exec(chunk)?.[1];
        if (!ev || data === undefined) continue;
        const payload = JSON.parse(data);
        if (ev === 'text') onText(payload.delta);
        else if (ev === 'tool') onTool(payload);
        else if (ev === 'message') final = payload;
        else if (ev === 'error') throw new Error(payload.message);
      }
    }
    if (!final) throw new Error('Ответ ИИ оборвался. Повторите вопрос.');
    return final;
  }

  async function checkHealth() {
    try {
      const r = await fetch(`${API}/health`, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const h = await r.json();
      S.online = Boolean(h.ok);
      S.model = h.model;
    } catch {
      S.online = false;
    }
    setStatus();
    renderFeed();
    renderChips();
  }

  /* ---------------------------------------------------------- старт */

  // Подсказки следуют за ситуацией: экран, риски, открытый вариант.
  new MutationObserver(() => !S.busy && renderChips()).observe(document.body, { attributes: true, attributeFilter: ['data-route', 'data-view'] });
  document.addEventListener('ai:context', () => !S.busy && renderChips());

  S.items.forEach((it) => {
    if (it.streaming) it.streaming = false;
    if (it.kind === 'tool' && it.status === 'run') it.status = 'error';
  });
  setStatus();
  renderFeed();
  setOpen(S.open);
  checkHealth();

  return { ask, open: () => setOpen(true), close: () => setOpen(false) };
}
