// ИИ-диспетчер в корневой диспетчерской: мост к состоянию и действиям приложения.
// Вся логика инструментов — общая (ai/shift-assistant.js), здесь только то, чем этот интерфейс отличается.

import { mountShiftAssistant } from '../ai/shift-assistant.js';

const app = window.__dispatch;

mountShiftAssistant({
  app: 'web',
  screens: {
    console: 'Диспетчерская',
    compare: 'Сравнение A · B · C',
    checks: 'Контрольные прогоны',
    driver: 'Водитель',
  },
  state: () => app.state,
  route: () => app.state.view,
  go(screen, truckIndex) {
    if (screen === 'driver' && truckIndex !== null && truckIndex !== undefined) app.state.driverTruck = truckIndex;
    app.setView(screen);
  },
  showPoint(id) {
    if (app.state.view !== 'console') app.setView('console');
    requestAnimationFrame(() => {
      app.linkPoint(id, true);
      document.querySelector(`[data-point="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => app.linkPoint(id, false), 4000);
    });
    return 'строки площадки подсвечены в таблице контейнеров и в рейсах на экране «Диспетчерская»';
  },
  proposeVariant: (shift, title) => app.proposeVariant(shift, title),
  applyWhatIf: () => app.applyWhatIf(),
  revertWhatIf: () => app.revertWhatIf(),
  loadPreset(key) {
    if (app.state.view !== 'console') app.setView('console');
    app.loadPreset(key);
  },
  variantHint: 'вариант открыт окном «Сравнить с текущим планом» поверх диспетчерской: слева действующий план, справа новый; кнопки «Применить» / «Вернуться»',
  modesHint: 'раздел «Сравнение A · B · C» в верхнем меню',
  suggestions: ({ last, calm }) => ({
    console: ['Объясни текущий план', `Что если ${last} задержится на 10 минут?`, ...(calm ? [`Что если бак ${calm.id} заполнится до 90 %?`] : [])],
    compare: ['Чем совместный план лучше раздельного?', 'Докажи, что план оптимальный'],
    checks: ['Что проверяют контрольные прогоны?', 'Открой ловушку раздельного планирования'],
    driver: ['Что делать водителю дальше?', 'Как отметить вывоз с фото?'],
  }),
});
