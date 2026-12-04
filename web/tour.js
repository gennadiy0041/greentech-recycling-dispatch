// Тур «Пройти демо» (Driver.js): главный сценарий диспетчерской за четыре шага.
// 1. Текущий план → 2. пользователь сам снижает лимит времени М2 и жмёт Enter → 3. новый план М2 →
// 4. почему точка отложена. Тексты шагов 3–4 собираются из пересчитанного плана, а не пишутся заранее.
import { driver } from './vendor/driver.js/driver.esm.js';
import { esc, num, plural, truckLabel } from './lib/dom.js';

export const TOUR_PRESET = 'control-two-trucks';
const FIELD_PATH = 'trucks.1.timeLimit';

let current = null;
let cleanup = null;

const tripList = (t) => [...t.completed.map((c) => `${c.id}✓`), ...t.planned.map((p) => p.id)].join(' + ') || 'без заездов';
const urgentWord = (n) => plural(n, 'срочная точка', 'срочные точки', 'срочных точек');

function planText(plan) {
  const t = plan.totals;
  const trucks = plan.trucks.map((tr) => `${truckLabel(tr.index)} — <b>${esc(tripList(tr))}</b>`).join(', ');
  return `${trucks}. Вывозим ${t.urgent} ${urgentWord(t.urgent)} из ${t.urgentInShift} и ${num(t.mass)} кг.`;
}

function resultText(state) {
  const plan = state.plan;
  const m2 = plan.trucks[1];
  const t = plan.totals;
  const checked = state.verification?.ok ? ' Это снова оптимум — сверено полным перебором.' : '';
  return (
    `Машина 2 теперь везёт <b>${esc(tripList(m2))}</b>: ${num(m2.usedMass)} / ${num(m2.massLimit)} кг и ` +
    `${num(m2.usedTime)} / ${num(m2.timeLimit)} мин. Итог парка: ${t.urgent} ${urgentWord(t.urgent)} из ${t.urgentInShift}, ${num(t.mass)} кг.${checked}`
  );
}

function deferredText(plan) {
  const point = plan.deferred.find((d) => d.urgent) ?? plan.deferred[0];
  if (!point) return 'Отложенных точек нет — в план вошли все свободные контейнеры.';
  const free = point.blockers
    .map((b, i) => (b.locked ? `${truckLabel(i)} — лимит уже превышен` : `${truckLabel(i)} — ${num(Math.max(0, b.freeMass))} кг и ${num(Math.max(0, b.freeTime))} мин`))
    .join(', ');
  const tag = point.urgent ? ` (срочная, ${num(point.fill)} %)` : '';
  return (
    `Точке <b>${esc(point.id)}</b>${tag} нужно ${num(point.mass)} кг и ${num(point.time)} мин, а свободно: ${free}. ` +
    'Здесь видно, какой лимит мешает каждой машине, а журнал смены хранит условия каждого расчёта.'
  );
}

/**
 * Запуск тура. app — то, что нужно от диспетчерской: состояние и загрузка смены.
 * Тур всегда начинается с контрольной смены стр. 13, чтобы шаги совпадали с экраном.
 */
export function startTour(app) {
  stopTour();
  app.openShift(TOUR_PRESET, 'Тур «Пройти демо»');
  const start = app.state.plan;
  const startLimit = app.state.committed.trucks[1]?.timeLimit;

  const tour = driver({
    showProgress: true,
    progressText: 'Шаг {{current}} из {{total}}',
    nextBtnText: 'Дальше',
    prevBtnText: 'Назад',
    doneBtnText: 'Готово',
    closeBtnLabel: 'Выйти из тура',
    popoverClass: 'gt-tour',
    overlayOpacity: 0.6,
    stagePadding: 6,
    stageRadius: 8,
    steps: [
      {
        element: '[data-tour="kpis"]',
        popover: {
          title: 'Текущий план смены',
          description: `Контрольная смена задания: ${planText(start)} План сверен полным перебором.`,
          side: 'bottom',
          align: 'start',
        },
      },
      {
        element: `[data-wrap="${FIELD_PATH}"]`,
        allowedElements: ['[data-action="recalc"]'],
        // Фокус сразу в поле времени М2: пользователь печатает «25», не щёлкая мышью.
        focus: 'none',
        popover: {
          title: 'Ваш ход: Машина 2 задерживается',
          description: `У неё осталось 25 минут вместо ${num(startLimit)}. Введите <b>25</b> в поле «Время» и нажмите <b>Enter</b> — план пересчитается.`,
          instruction: 'Введите 25 и нажмите Enter',
          showButtons: ['previous', 'close'],
          side: 'right',
          align: 'center',
        },
        onHighlighted: () => {
          const focusField = () => {
            const input = document.querySelector(`[data-path="${FIELD_PATH}"]`);
            input?.focus();
            input?.select();
          };
          focusField();
          requestAnimationFrame(focusField); // после того как тур закончит свою расстановку фокуса
        },
      },
      {
        element: 'article[data-truck="M2"]',
        popover: {
          title: 'План пересчитан',
          description: '…',
          side: 'left',
          align: 'start',
          onPopoverRender: (popover) => {
            popover.description.innerHTML = resultText(app.state);
          },
        },
      },
      {
        element: '[data-tour="deferred"]',
        popover: {
          title: 'Почему точка отложена',
          description: '…',
          side: 'left',
          align: 'start',
          onPopoverRender: (popover) => {
            popover.description.innerHTML = deferredText(app.state.plan);
          },
        },
      },
    ],
    onDestroyed: () => stopTour(),
  });

  // Шаг 2 ждёт действия пользователя: переходим дальше только после успешного пересчёта с новым лимитом.
  const onRecalc = () => {
    if (current !== tour || tour.getActiveIndex() !== 1) return;
    const limit = app.state.committed.trucks[1]?.timeLimit;
    if (limit === startLimit) {
      tour.nudge('Лимит не изменился — введите 25 и нажмите Enter');
      return;
    }
    tour.moveNext();
  };
  // Driver.js не реагирует на Esc, пока фокус в поле ввода, а на шаге 2 фокус как раз в поле времени М2.
  const onEscape = (event) => {
    if (event.key === 'Escape' && current === tour && event.target instanceof HTMLInputElement) stopTour();
  };
  document.addEventListener('dispatch:recalc', onRecalc);
  document.addEventListener('keydown', onEscape, true);
  cleanup = () => {
    document.removeEventListener('dispatch:recalc', onRecalc);
    document.removeEventListener('keydown', onEscape, true);
  };
  current = tour;
  tour.drive();
  return tour;
}

export function stopTour() {
  cleanup?.();
  cleanup = null;
  const tour = current;
  current = null;
  if (tour?.isActive()) tour.destroy();
}

export const activeTour = () => current;
