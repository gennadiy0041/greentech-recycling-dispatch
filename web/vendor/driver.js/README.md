# Driver.js 1.14.0 (MIT)

Файлы взяты без изменений из npm-пакета [`driver.js@1.14.0`](https://www.npmjs.com/package/driver.js)
(исходники — https://github.com/nilbuild/driver.js):

| Здесь | В пакете |
|---|---|
| `driver.esm.js` | `dist/driver.js.mjs` (переименован в `.js`: любой статический сервер отдаёт его как JavaScript-модуль) |
| `driver.css` | `dist/driver.css` |
| `LICENSE` | `license` |

Диспетчерская работает без сборки и без `npm install`, поэтому библиотека лежит рядом с кодом,
а не в `node_modules`. Используется в `web/tour.js` (кнопка «Пройти демо»).

Обновить: `npm pack driver.js@<версия>`, распаковать и заменить эти файлы.
