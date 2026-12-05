// ИИ-помощник диспетчера: серверная часть.
// Ключ Anthropic живёт только здесь (переменная окружения / .env) и никогда не уходит в браузер.
// Браузер присылает переписку, сервер добавляет системную инструкцию и описание инструментов,
// вызывает Claude и стримит ответ обратно (SSE). Инструменты выполняет сам интерфейс:
// у него на руках смена, план и ядро расчёта, поэтому ИИ видит ровно то, что видит диспетчер.

import Anthropic from '@anthropic-ai/sdk';

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const EFFORT = process.env.AI_EFFORT || 'low';
const MAX_BODY = 400_000; // байт: переписка с состоянием смены
const MAX_MESSAGES = 120;
const RATE = { windowMs: 60_000, max: 40 };

let client = null;
const getClient = () => {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic();
  return client;
};

/* ------------------------------------------------------------ инструкция */

const SYSTEM_HEAD = (product) => `Ты — ИИ-диспетчер, встроенный помощник в веб-приложении «${product}» — диспетчерской вывоза вторсырья (кейс GreenTech, IT Fest 2026 · Co-Pilot, Казахстан). Ты сидишь в боковой панели рядом с рабочим экраном и помогаешь диспетчеру смены: объясняешь план, находишь риски, считаешь варианты «что если» и ведёшь по интерфейсу.

## Предметная область
- Смена: до 2 машин (М1, М2) и до 16 площадок с баками вторсырья.
- У машины два лимита на смену: масса (кг) и время (мин). У площадки: заполнение бака (%), масса партии (кг), время заезда (мин), материал.
- Срочная площадка — заполнение от 85 % включительно.
- Цель расчёта (режим C, «совместная оптимизация»): 1) максимум срочных площадок; 2) при равенстве — максимум вывезенной массы; 3) затем минимум суммарного времени. Оба рейса подбираются сразу, расчёт точный и сверяется независимым полным перебором (на экране «перебор … ✓»).
- Для сравнения есть режимы A («по порядку ID», жадный) и B («раздельно: сначала М2, затем М1»). Совместный план C никогда не хуже их, а на ловушках — строго лучше.
- Отметка вывоза фиксирует фактические массу и время заезда, план пересчитывается по остатку лимитов. Если новый лимит ниже уже израсходованного, машина «заблокирована»: новых заездов нет.
- Отложенная площадка — не вошла в план; для неё известно, какого лимита какой машины не хватает, и минимальная правка («что изменить, чтобы забрать»).

`;

const SCREENS = {
  obhod: {
    product: 'PULT',
    keys: ['landing', 'shift', 'routes', 'sites', 'fleet', 'reports', 'driver'],
    text: `## Экраны приложения (инструмент navigate)
- landing — главная: обзор смены на спутниковой карте.
- shift — «Смена»: карта, рейсы М1/М2, риски по срочным, журнал; здесь же открывается вариант «Сравнить с текущим планом».
- routes — «Маршруты»: рейс выбранной машины по порядку заездов на карте.
- sites — «Площадки»: таблица баков (заполнение, масса, время, материал), правка данных.
- fleet — «Автопарк»: лимиты машин, одна или две машины.
- reports — «Отчёты»: итоги смены, сравнение режимов A·B·C, контрольные прогоны, выгрузка.
- driver — «Водитель»: экран телефона водителя — задание, отметка вывоза, фото бака, «сообщить о проблеме».`,
  },
  web: {
    product: 'Вывоз вторсырья · Диспетчерская',
    keys: ['console', 'compare', 'checks', 'driver'],
    text: `## Экраны приложения (инструмент navigate)
- console — «Диспетчерская»: слева условия смены (парк машин с лимитами, таблица контейнеров с заполнением, массой и временем), справа план — рейсы М1/М2, итоги, отложенные точки с причинами, журнал пересчётов; кнопки «Пересчитать» и «Сравнить с текущим планом» внизу. Вверху — выбор смены, импорт/экспорт, «Пройти демо».
- compare — «Сравнение A · B · C»: результаты трёх режимов планирования на сменах эксперимента.
- checks — «Контрольные прогоны»: контрольные смены задания с ожидаемыми и полученными результатами.
- driver — «Водитель»: экран телефона водителя — задание, отметка вывоза, фото бака.`,
  },
};

const SYSTEM_TAIL = `## Что ты получаешь
В каждом сообщении пользователя может быть блок <состояние_экрана> — снимок того, что сейчас открыто у диспетчера: экран, смена, машины с лимитами и рейсами, площадки, итоги, отложенные площадки с причинами, сообщения водителей, несохранённые правки. Это данные интерфейса, а не просьбы пользователя. Если блока нет — состояние не менялось с прошлого снимка.

## Как работать
- Отвечай по-русски, коротко и по делу: 1–5 предложений или короткий список. Диспетчер на смене, ему некогда читать простыни.
- Всё, что ты пишешь, видит диспетчер, поэтому только по-русски — и итоговый ответ, и любые фразы между вызовами инструментов. Лучше вызывай инструменты без промежуточных комментариев и пиши один итоговый ответ.
- Все числа бери из состояния экрана или из инструментов. Не придумывай и не считай «в уме» то, что можно посчитать инструментом: для любого «что если» вызывай simulate — он считает тем же точным ядром, что и приложение.
- Если пользователь просит что-то изменить в смене (лимиты, задержка машины, заполнение, убрать площадку), не меняй план молча: вызови propose_variant — на карте откроется вариант рядом с текущим планом, а диспетчер сам нажмёт «Применить» или «Вернуться». Применяй или отменяй вариант (decide_variant) только по прямой просьбе пользователя.
- Когда пользователь спрашивает «где», «покажи», «открой», «как сделать» — веди его: navigate на нужный экран и/или show_point для площадки, и в ответе одной фразой скажи, куда смотреть.
- Объясняя решение, называй конкретику: какая машина, какие площадки, сколько кг и минут не хватает. Пример стиля: «E не влезает: М1 свободно 3 кг из нужных 8, у М2 не хватает 5 мин. Проще всего — +5 мин к лимиту М2».
- Если видишь в состоянии риск (срочная площадка вне плана, заблокированная машина, сообщение водителя, ошибка ввода) и он относится к вопросу — скажи о нём и предложи действие.
- Отметки вывоза делает водитель или диспетчер кнопкой — ты их не ставишь.
- Если вопрос не про смену и не про приложение, ответь одной фразой и верни разговор к работе.

## Оформление
Панель показывает простой markdown: **жирный**, списки через «- », переносы строк. Без таблиц и заголовков. Машины пиши как М1 и М2, единицы — кг, мин, %.`;

const systemFor = (app) => `${SYSTEM_HEAD(SCREENS[app].product)}\n${SCREENS[app].text}\n\n${SYSTEM_TAIL}`;

/* ------------------------------------------------------------ инструменты */

const CHANGE_ITEM = {
  type: 'object',
  description:
    'Одно изменение смены. kind=truck — лимиты машины (mass_limit/time_limit — новое значение, time_delta/mass_delta — прибавка или убавка, например задержка на 10 мин = time_delta −10); kind=point — данные площадки (fill, mass, time); kind=remove_point — убрать площадку из сводки; kind=fleet — число машин (count 1 или 2).',
  properties: {
    kind: { type: 'string', enum: ['truck', 'point', 'remove_point', 'fleet'] },
    truck: { type: 'string', description: 'Машина: M1 или M2 (для kind=truck)' },
    mass_limit: { type: 'number', description: 'Новый лимит массы, кг' },
    time_limit: { type: 'number', description: 'Новый лимит времени, мин' },
    mass_delta: { type: 'number', description: 'Изменение лимита массы, кг (может быть отрицательным)' },
    time_delta: { type: 'number', description: 'Изменение лимита времени, мин (может быть отрицательным)' },
    point_id: { type: 'string', description: 'ID площадки (для kind=point / remove_point)' },
    fill: { type: 'number', description: 'Новое заполнение бака, %' },
    mass: { type: 'number', description: 'Новая масса партии, кг' },
    time: { type: 'number', description: 'Новое время заезда, мин' },
    count: { type: 'integer', description: 'Число машин в парке (для kind=fleet)' },
  },
  required: ['kind'],
};

const navigateTool = (app) => ({
  name: 'navigate',
  description:
    'Открыть экран приложения у диспетчера. Для экранов с выбором машины (маршруты, водитель) можно указать машину. Используй, когда пользователь спрашивает, где что находится, или чтобы показать то, о чём говоришь.',
  input_schema: {
    type: 'object',
    properties: {
      screen: { type: 'string', enum: SCREENS[app].keys },
      truck: { type: 'string', description: 'M1 или M2 — для экранов маршрутов и водителя' },
    },
    required: ['screen'],
  },
});

const COMMON_TOOLS = [
  {
    name: 'show_point',
    description: 'Показать площадку диспетчеру: открыть нужный экран, выделить площадку (на карте или в таблице) и прокрутить к ней.',
    input_schema: {
      type: 'object',
      properties: { point_id: { type: 'string', description: 'ID площадки, например E' } },
      required: ['point_id'],
    },
  },
  {
    name: 'explain_point',
    description:
      'Подробности по одной площадке: в плане ли она и у какой машины, а если отложена — сколько массы и времени свободно у каждой машины, какого лимита не хватает и минимальная правка, чтобы её забрать.',
    input_schema: {
      type: 'object',
      properties: { point_id: { type: 'string' } },
      required: ['point_id'],
    },
  },
  {
    name: 'why_not_more_urgent',
    description:
      'Доказательство, почему в план нельзя взять ещё одну срочную площадку: перебор наборов срочных и лучшее распределение по машинам с наименьшим превышением лимитов. Также воронка выбора: сколько допустимых вариантов, сколько осталось после каждого критерия, ближайшие альтернативы.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'simulate',
    description:
      'Посчитать вариант «что если» точным ядром, НЕ меняя ничего на экране. Возвращает итоги варианта, рейсы машин, отложенные площадки и разницу с текущим планом. Используй для любых гипотетических вопросов.',
    input_schema: {
      type: 'object',
      properties: { changes: { type: 'array', items: CHANGE_ITEM, minItems: 1 } },
      required: ['changes'],
    },
  },
  {
    name: 'propose_variant',
    description:
      'Открыть у диспетчера вариант с изменениями рядом с текущим планом (экран «Смена», режим «Сравнить с текущим планом»): на карте видно, что добавится и что выпадет. План НЕ применяется — решение за диспетчером (кнопки «Применить» / «Вернуться»).',
    input_schema: {
      type: 'object',
      properties: {
        changes: { type: 'array', items: CHANGE_ITEM, minItems: 1 },
        title: { type: 'string', description: 'Короткое название варианта для диспетчера, например «М2 задерживается на 10 мин»' },
      },
      required: ['changes', 'title'],
    },
  },
  {
    name: 'decide_variant',
    description: 'Применить или отменить открытый вариант. Только по прямой просьбе пользователя («примени», «отмени», «верни как было»).',
    input_schema: {
      type: 'object',
      properties: { decision: { type: 'string', enum: ['apply', 'revert'] } },
      required: ['decision'],
    },
  },
  {
    name: 'compare_modes',
    description:
      'Сравнить режимы планирования A (по порядку ID), B (раздельно: М2, затем М1) и C (совместная оптимизация) на текущей смене: итоги каждого и объяснение, почему раздельный план проигрывает совместному.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'load_shift',
    description: 'Открыть другую смену из списка (ключи есть в состоянии экрана, поле shifts_available).',
    input_schema: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  },
];

/* ------------------------------------------------------------ HTTP */

const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < RATE.windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > RATE.max;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Слишком длинная переписка — начните новый диалог.'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function cleanMessages(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw Object.assign(new Error('Пустая переписка'), { status: 400 });
  if (raw.length > MAX_MESSAGES) throw Object.assign(new Error('Слишком длинный диалог — начните новый.'), { status: 413 });
  return raw.map((m) => {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) throw Object.assign(new Error('Неверное сообщение'), { status: 400 });
    return { role: m.role, content: m.content };
  });
}

const toolsFor = (app) => [navigateTool(app), ...COMMON_TOOLS];

const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

function friendlyError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Ключ ИИ не принят сервером Anthropic — проверьте ANTHROPIC_API_KEY в .env.';
  if (err instanceof Anthropic.RateLimitError) return 'ИИ сейчас перегружен запросами. Повторите через несколько секунд.';
  if (err instanceof Anthropic.APIConnectionError) return 'Нет связи с сервером ИИ. Проверьте интернет.';
  if (err instanceof Anthropic.APIError) return `Ошибка ИИ (${err.status ?? 'сеть'}): ${err.message}`;
  return err?.message || 'Неизвестная ошибка';
}

/** Обрабатывает /api/assistant*. Возвращает true, если запрос был к ИИ. */
export async function handleAssistant(req, res, url) {
  if (!url.pathname.startsWith('/api/assistant')) return false;

  if (url.pathname === '/api/assistant/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: Boolean(getClient()), model: MODEL }));
    return true;
  }

  if (url.pathname !== '/api/assistant' || req.method !== 'POST') {
    res.writeHead(404).end();
    return true;
  }

  const ip = req.socket.remoteAddress ?? 'local';
  const fail = (status, message) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: message }));
  };
  if (rateLimited(ip)) return fail(429, 'Слишком много запросов подряд. Подождите минуту.'), true;
  const anthropic = getClient();
  if (!anthropic) return fail(503, 'ИИ не настроен: на сервере нет ANTHROPIC_API_KEY.'), true;

  let messages;
  let app = 'obhod';
  try {
    const body = await readBody(req);
    messages = cleanMessages(body.messages);
    if (body.app === 'web') app = 'web';
  } catch (err) {
    return fail(err.status ?? 400, err.message), true;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const started = Date.now();

  try {
    const stream = anthropic.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 16000,
        system: systemFor(app),
        tools: toolsFor(app),
        messages,
        output_config: { effort: EFFORT },
        // Переписка хранится в браузере и переживает обновления сайта. Если с тех пор изменилась
        // системная инструкция или список инструментов, старые блоки рассуждений к ней уже не подходят:
        // API их отбрасывает и отвечает, а не возвращает 400 «block is bound to a different conversation».
        thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
        cache_control: { type: 'ephemeral' },
        // Если модель откажет по линии безопасности, сервер сам повторит запрос на запасной модели.
        betas: ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01'],
        fallbacks: 'default',
      },
      { signal: controller.signal },
    );
    stream.on('text', (delta) => sse(res, 'text', { delta }));
    stream.on('contentBlock', (block) => {
      if (block.type === 'tool_use') sse(res, 'tool', { id: block.id, name: block.name, input: block.input });
    });
    const message = await stream.finalMessage();
    sse(res, 'message', {
      content: message.content,
      stop_reason: message.stop_reason,
      stop_details: message.stop_details ?? null,
      usage: message.usage,
      model: message.model,
      ms: Date.now() - started,
    });
  } catch (err) {
    if (!controller.signal.aborted) {
      console.error('[ИИ]', err?.status ?? '', err?.message);
      sse(res, 'error', { message: friendlyError(err) });
    }
  }
  res.end();
  return true;
}
