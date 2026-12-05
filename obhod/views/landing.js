// Главная: живая спутниковая карта Астаны с рейсами на фоне, заголовок и текущая смена в цифрах.

import { esc, icon, logoMark, num, urgentWord } from '../lib/util.js';
import { stopsLine, tchip } from './parts.js';

export function renderLanding(state) {
  const s = state.compare?.summary;
  const c = s?.modes?.C;
  const a = s?.modes?.A;
  const b = s?.modes?.B;
  return `
  <div class="landing">
    <div class="l-map"><div class="map-slot"></div></div>
    <div class="l-shade"></div>
    <header class="l-top">
      <a class="logo" href="#/" data-go="landing">${logoMark(28)}<span>ОБХОД</span></a>
      <nav class="l-nav">
        <a href="#platform">Платформа</a>
        <a href="#cities">Для кампусов и городов</a>
        <a href="#operators">Для операторов</a>
      </nav>
      <a class="btn btn-outline" href="#/shift" data-go="shift">Войти ${icon('arrow', 'class="ic ic-ne"')}</a>
    </header>

    <section class="hero">
      <div class="hero-text">
        <p class="hero-kicker"><span class="dot-live"></span>Диспетчерская вывоза вторсырья · Астана</p>
        <h1>Вывоз отходов под&nbsp;контролем<em>.</em></h1>
        <p class="hero-sub">Совместный план рейсов двух машин за миллисекунды. Срочная площадка, которую не успеют вывезти, видна заранее — вместе с точным числом килограммов и минут, которых не хватает.</p>
        <div class="hero-cta">
          <a class="btn btn-dark btn-xl" href="#/shift" data-go="shift">Открыть демо ${icon('arrow')}</a>
          <a class="btn-link" href="#/driver/M1" data-go="driver" data-arg="/M1">${icon('phone')} Экран водителя</a>
        </div>
        <ul class="hero-facts">
          <li><b>${c ? `${c.optimal}/${s.runs}` : '12/12'}</b><span>смен эксперимента — план оптимален</span></li>
          <li><b>600</b><span>случайных смен сверено полным перебором</span></li>
          <li><b>0</b><span>нарушений лимитов массы и времени</span></li>
        </ul>
      </div>
      ${liveCard(state)}
    </section>

    <section class="how" id="platform">
      <h2>Как проходит смена</h2>
      <ol class="how-steps">
        <li>${icon('calendar')}<div><b>Планирование</b><span>Сводка по контейнерам и лимиты машин → совместный план рейсов</span></div></li>
        <li class="how-arrow">${icon('arrow')}</li>
        <li>${icon('truck')}<div><b>Вывоз</b><span>Водитель подтверждает вывоз одной кнопкой — план пересчитывается по остатку</span></div></li>
        <li class="how-arrow">${icon('arrow')}</li>
        <li>${icon('report')}<div><b>Отчёт</b><span>Итоги, журнал изменений и проверка оптимальности перебором</span></div></li>
      </ol>
    </section>

    <section class="l-cards" id="cities">
      <article class="l-card">
        <span class="l-card-ic">${icon('alert')}</span>
        <h3>Риск виден до того, как мусор не забрали</h3>
        <p>Срочная площадка (заполнение от 85 %) не помещается в рейсы — ОБХОД подсвечивает её на карте и считает дефицит каждой машины в килограммах и минутах.</p>
      </article>
      <article class="l-card" id="operators">
        <span class="l-card-ic">${icon('map')}</span>
        <h3>Сначала сравнить — потом применить</h3>
        <p>Машина задерживается или меняется лимит: новый план встаёт пунктиром поверх текущего — что выпадет, что добавится, разница в срочных, кг и минутах.</p>
      </article>
      <article class="l-card">
        <span class="l-card-ic">${icon('shield')}</span>
        <h3>Совместный план вместо «по очереди»</h3>
        <p>В эксперименте режим «по порядку» оптимален в ${a ? a.optimal : 5} из 12 смен, «сначала одна машина» — в ${b ? b.optimal : 6}. Совместный — ${c ? c.optimal : 12} из 12, потеряно срочных ${c ? num(c.lostUrgent) : 0}.</p>
      </article>
    </section>

    <footer class="l-foot">
      <span>${logoMark(18)} ОБХОД · кейс GreenTech «План вывоза вторсырья» · IT Fest 2026 · Co-Pilot</span>
      <span>Снимки © Esri, Maxar · маршруты OSRM, © OpenStreetMap · расчёт работает без сети</span>
    </footer>
  </div>`;
}

/** Текущая смена в цифрах — те же данные, что на экране «Смена». */
function liveCard(state) {
  const plan = state.plan;
  if (!plan) return '';
  const t = plan.totals;
  const risk = plan.deferred.filter((d) => d.urgent);
  return `<aside class="hero-live">
    <div class="hero-live-head"><span class="eyebrow">Смена сейчас</span><span class="live"><i></i>LIVE</span></div>
    <p class="hero-live-name">${esc(state.committed?.name ?? '')}</p>
    <div class="hero-live-grid">
      <div><b class="${t.urgent < t.urgentInShift ? 'risk-text' : ''}">${t.urgent}/${t.urgentInShift}</b><span>${urgentWord(t.urgentInShift)}</span></div>
      <div><b>${num(t.mass)}</b><span>кг в рейсах</span></div>
      <div><b>${num(t.time)}</b><span>мин заездов</span></div>
    </div>
    <div class="hero-live-rows">
      ${plan.trucks.map((tr) => `<div>${tchip(tr.index)}<span class="stops">${stopsLine(tr)}</span><small>${num(tr.usedMass)}/${num(tr.massLimit)} кг</small></div>`).join('')}
      ${risk.length ? `<div class="risk-text">${icon('alert')} Под риском: ${risk.map((d) => esc(d.id)).join(', ')}</div>` : `<div class="ok-text">${icon('check')} Все срочные площадки в плане</div>`}
    </div>
    <a class="btn btn-ghost" href="#/shift" data-go="shift">Открыть смену ${icon('arrow')}</a>
  </aside>`;
}
