// ИИ-диспетчер в интерфейсе «ОБХОД»: мост к состоянию и действиям приложения.
// Вся логика инструментов — общая (ai/shift-assistant.js), здесь только то, чем ОБХОД отличается.

import { mountShiftAssistant } from '../ai/shift-assistant.js';

const app = window.__obhod;

mountShiftAssistant({
  app: 'obhod',
  screens: {
    landing: 'Главная',
    shift: 'Смена',
    routes: 'Маршруты',
    sites: 'Площадки',
    fleet: 'Автопарк',
    reports: 'Отчёты',
    driver: 'Водитель',
  },
  state: () => app.state,
  route: () => app.state.route,
  go(screen, truckIndex) {
    const s = app.state;
    let extra = '';
    if (truckIndex !== null && truckIndex !== undefined && s.committed) {
      if (screen === 'routes') s.routeTruck = truckIndex;
      if (screen === 'driver') extra = `/${s.committed.trucks[truckIndex].id}`;
    }
    app.go(screen, extra);
  },
  showPoint(id) {
    const s = app.state;
    if (!['shift', 'routes'].includes(s.route)) app.go('shift');
    if (s.selected !== id) app.select(id);
    else app.focusPoint(id);
    return 'выделена на карте экрана «Смена», карточка площадки открыта';
  },
  proposeVariant: (shift, title) => app.proposeVariant(shift, title),
  applyWhatIf: () => app.applyWhatIf(),
  revertWhatIf: () => app.revertWhatIf(),
  loadPreset(key) {
    app.loadPreset(key);
    if (app.state.route === 'landing') app.go('shift');
  },
  variantHint: 'вариант открыт на экране «Смена»: на карте видно, что добавится и что выпадет; кнопки «Применить» / «Вернуться» внизу',
  modesHint: 'экран «Отчёты», блок сравнения режимов',
  suggestions: ({ last, calm }) => ({
    landing: ['Коротко: что в этой смене?', 'Покажи план на карте'],
    shift: ['Объясни текущий план', `Что если ${last} задержится на 10 минут?`],
    routes: ['Объясни рейс этой машины', 'Почему у машин такие рейсы?'],
    sites: ['Какие баки самые срочные?', ...(calm ? [`Что если бак ${calm.id} заполнится до 90 %?`] : [])],
    fleet: ['Что даст +5 минут каждой машине?', 'Справится ли одна машина?'],
    reports: ['Чем совместный план лучше раздельного?', 'Докажи, что план оптимальный'],
    driver: ['Что делать водителю дальше?', 'Как отметить вывоз?'],
  }),
});

document.addEventListener('obhod:recalc', () => document.dispatchEvent(new CustomEvent('ai:context')));
