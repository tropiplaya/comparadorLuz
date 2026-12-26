import {
  DEFAULT_STATE,
  ENERGY_PERIODS,
  POWER_PERIODS,
  SOCIAL_CATEGORIES,
  SOCIAL_DISCOUNT,
  SOCIAL_LIMITS,
  annualToDaily,
  billFor,
  gasBillFor,
  sanitizeState,
  shortCompany,
  socialDiscountExpired,
  tariffFromOffer,
  toNumber,
} from './calc.js';
import { LANG_KEY, LOCALES, detectLang, makeT } from './i18n.js';

const STORE_KEY = 'comparador-luz:v2';
const GAS_KEY = 'comparador-luz:gas-kwh';
const GAS_VAT_PCT = 21;
const RL2_RANGE = [5000, 15000];
let lang = detectLang();
let t = makeT(lang);
let eur;
let num;

function setFormatters() {
  const locale = LOCALES[lang];
  eur = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  num = (d) => new Intl.NumberFormat(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
}
setFormatters();

function load() {
  try {
    return sanitizeState(JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null'));
  } catch {
    return sanitizeState(null);
  }
}

let state = load();
let offersData = null;

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {}
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function bindInputs() {
  document.querySelectorAll('[data-usage]').forEach((input) => {
    const key = input.dataset.usage;
    const i = input.dataset.i;
    input.value = i === undefined ? state.usage[key] : state.usage[key][Number(i)];
    input.addEventListener('input', () => {
      const v = toNumber(input.value);
      if (i === undefined) state.usage[key] = v;
      else state.usage[key][Number(i)] = v;
      save();
      renderCurrentBill();
      renderOffers();
    });
  });
  document.querySelectorAll('[data-tax]').forEach((input) => {
    const key = input.dataset.tax;
    input.value = state.taxes[key];
    input.addEventListener('input', () => {
      state.taxes[key] = toNumber(input.value);
      save();
      renderCurrentBill();
      renderOffers();
    });
  });
}

const ROWS = [
  ...POWER_PERIODS.map((p, i) => ({ label: p, kind: 'power', i })),
  ...ENERGY_PERIODS.map((p, i) => ({ label: p, kind: 'energy', i })),
];

const RESULT_ROWS = ['power', 'energy', 'socialBonus', 'iee', 'meter', 'vat'];

function current() {
  return state.tariffs[state.currentIndex] ?? state.tariffs[0];
}

function currentBill() {
  return billFor(current(), state.usage, state.taxes);
}

function renderCurrentInputs() {
  const tariff = current();
  const name = document.getElementById('current-name');
  name.value = tariff.name;
  name.oninput = () => {
    tariff.name = name.value.slice(0, 60);
    save();
  };
  const box = document.getElementById('current-prices');
  const field = (row) => h('label', {},
    h('span', { text: row.label }),
    h('input', {
      type: 'number',
      step: '0.000001',
      min: '0',
      value: tariff[row.kind][row.i],
      'data-price': `${row.kind}-${row.i}`,
      oninput: (e) => {
        tariff[row.kind][row.i] = toNumber(e.target.value);
        save();
        renderCurrentBill();
        renderOffers();
      },
    }));
  box.replaceChildren(
    h('fieldset', {}, h('legend', { text: t('current.powerGroup') }), ...ROWS.filter((r) => r.kind === 'power').map(field)),
    h('fieldset', {}, h('legend', { text: t('current.energyGroup') }), ...ROWS.filter((r) => r.kind === 'energy').map(field)),
  );
  renderCurrentBill();
}

function renderCurrentBill() {
  const table = document.getElementById('current-bill');
  const b = currentBill();
  const rows = RESULT_ROWS
    .filter((key) => key !== 'socialBonus' || toNumber(state.taxes.socialBonusPerDay))
    .map((key) => h('tr', {}, h('td', { text: t(`bill.${key}`) }), h('td', { text: eur.format(b[key]) })));
  const yearly = b.total * (365 / Math.max(1, toNumber(state.usage.days)));
  table.replaceChildren(h('caption', { text: t('bill.caption') }), h('tbody', {}, ...rows,
    h('tr', { class: 'total' }, h('td', { text: t('bill.total', { days: state.usage.days }) }), h('td', { id: 'current-total', text: eur.format(b.total) })),
    h('tr', { class: 'yearly' }, h('td', { text: t('bill.yearly') }), h('td', { text: eur.format(yearly) }))));
}

function adopt(offer, name) {
  const tariff = current();
  const from = tariffFromOffer(offer);
  tariff.name = (name ?? `${shortCompany(offer.company)} · ${offer.name.trim()}`).slice(0, 60);
  tariff.power = from.power;
  tariff.energy = from.energy;
  save();
  renderCurrentInputs();
  renderOffers();
  document.getElementById('current-name').closest('.card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function badges(o) {
  const list = [
    o.big ? null : h('span', { class: 'badge badge-cheap', text: t('badge.cheap') }),
    o.permanence ? h('span', { class: 'badge', text: t('badge.permanence') }) : null,
    o.extras ? h('span', { class: 'badge', text: t('badge.extras') }) : null,
    o.green ? h('span', { class: 'badge badge-green', text: t('badge.green') }) : null,
    o.prices?.approx ? h('span', { class: 'badge badge-warn', title: t('badge.approxTitle'), text: t('badge.approx') }) : null,
  ].filter(Boolean);
  return list.length ? h('div', { class: 'badges' }, ...list) : null;
}

function offerCell(company, name, o, extra) {
  return h('td', { class: 'offer' },
    h('div', { class: 'company', text: company }),
    h('div', { class: 'offer-name', text: name.trim() }),
    badges(o),
    extra ?? null);
}

function fmtPrices(values) {
  return values.map((v) => num(4).format(v)).join(' · ');
}

function periodBill(o) {
  return billFor({ power: o.prices.power, energy: o.prices.energy }, state.usage, state.taxes).total;
}

function diffSpan(bill) {
  const diff = bill - currentBill().total;
  if (Math.abs(diff) < 0.005) return null;
  const yearly = diff * (365 / Math.max(1, toNumber(state.usage.days)));
  const sign = diff > 0 ? '+' : '';
  return h('small', { class: diff < 0 ? 'save' : 'lose', text: `${sign}${eur.format(diff)} · ${sign}${eur.format(yearly)}${t('diff.perYear')}` });
}

function renderElectricityTable(id, list) {
  const table = document.getElementById(id);
  table.replaceChildren();
  if (!list.length) {
    table.append(h('tbody', {}, h('tr', {}, h('td', { class: 'muted', text: t('elec.none') }))));
    return;
  }
  const rows = list
    .map((o) => ({ o, bill: periodBill(o) }))
    .sort((a, b) => Number(Boolean(a.o.prices.approx)) - Number(Boolean(b.o.prices.approx)) || a.bill - b.bill);
  table.append(h('colgroup', {},
    h('col', { class: 'c-offer' }), h('col', { class: 'c-bill' }), h('col', { class: 'c-year hide-sm' }),
    h('col', { class: 'c-price hide-sm' }), h('col', { class: 'c-price hide-sm' }), h('col', { class: 'c-action' })));
  table.append(h('thead', {}, h('tr', {},
    h('th', { text: t('col.offer') }),
    h('th', { class: 'num' }, t('col.bill', { days: state.usage.days }), h('span', { class: 'th-sub', text: t('col.vsYours') })),
    h('th', { class: 'num hide-sm' }, t('col.year'), h('span', { class: 'th-sub', text: t('col.cnmc') })),
    h('th', { class: 'num hide-sm' }, t('col.power'), h('span', { class: 'th-sub', text: t('unit.powerDay') })),
    h('th', { class: 'num hide-sm' }, t('col.energy'), h('span', { class: 'th-sub', text: t('unit.kwh') })),
    h('th', { class: 'sr-only', text: t('col.action') }))));
  const tbody = h('tbody');
  let approxShown = false;
  rows.forEach(({ o, bill }, idx) => {
    if (o.prices.approx && !approxShown) {
      approxShown = true;
      tbody.append(h('tr', { class: 'group-row' }, h('td', { colspan: '6', text: t('elec.approxGroup') })));
    }
    const energy = o.prices.singlePrice ? num(4).format(o.prices.energy[0]) : fmtPrices(o.prices.energy);
    const mobilePrices = h('div', { class: 'only-sm muted small-prices' },
      h('div', { text: t('mobile.power', { v: fmtPrices(o.prices.power) }) }),
      h('div', { text: t('mobile.energy', { v: energy }) }));
    tbody.append(h('tr', { class: idx === 0 && !o.prices.approx ? 'highlight' : '' },
      offerCell(shortCompany(o.company), o.name, o, mobilePrices),
      h('td', { class: 'num' }, h('div', { class: 'amount', text: eur.format(bill) }), diffSpan(bill) ?? h('small', { class: 'muted', text: t('diff.equal') })),
      h('td', { class: 'num hide-sm', text: eur.format(o.annual) }),
      h('td', { class: 'num hide-sm', text: fmtPrices(o.prices.power) }),
      h('td', { class: 'num hide-sm', text: energy }),
      h('td', { class: 'action' }, h('button', { type: 'button', class: 'small', text: t('btn.mine'), onclick: () => adopt(o) })),
    ));
  });
  table.append(tbody);
}

function pvpcFigures(pvpc) {
  const tariff = { power: pvpc.prices.power, energy: pvpc.prices.energy };
  const bill = billFor(tariff, state.usage, state.taxes, state.social);
  const days = Math.max(1, toNumber(state.usage.days));
  const yearly = state.social.enabled
    ? { label: t('social.yearWith'), value: bill.total * 365 / days }
    : { label: t('pvpc.year'), value: pvpc.annual };
  return { bill, yearly };
}

function socialPanel(refresh) {
  const s = state.social;
  const update = (patch) => {
    Object.assign(s, patch);
    save();
    refresh();
  };
  const pctInput = h('input', { type: 'number', step: '0.1', min: '0', max: '100', value: s.pct,
    oninput: (e) => update({ pct: Math.min(100, Math.max(0, toNumber(e.target.value))) }) });
  const limitInput = h('input', { type: 'number', step: '1', min: '0', value: s.limitKwhYear,
    oninput: (e) => update({ limitKwhYear: Math.max(0, toNumber(e.target.value)) }) });
  const category = h('select', {
    onchange: (e) => {
      const pct = SOCIAL_DISCOUNT.pct[e.target.value];
      pctInput.value = pct;
      update({ category: e.target.value, pct });
    },
  }, ...SOCIAL_CATEGORIES.map((c) => h('option', { value: c, selected: c === s.category, text: t(`social.${c}`) })));
  const household = h('select', {
    onchange: (e) => {
      const limit = SOCIAL_LIMITS.find((l) => l.id === e.target.value).kwhYear;
      limitInput.value = limit;
      update({ household: e.target.value, limitKwhYear: limit });
    },
  }, ...SOCIAL_LIMITS.map((l) => h('option', { value: l.id, selected: l.id === s.household, text: t(`social.${l.id}`, { kwh: num(0).format(l.kwhYear) }) })));
  const until = new Date(`${SOCIAL_DISCOUNT.validUntil}T12:00:00Z`).toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'long', year: 'numeric' });
  const expired = socialDiscountExpired();
  const pctFmt = (v) => new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 1 }).format(v);
  return h('div', { class: 'social-panel' },
    h('label', {}, h('span', { text: t('social.category') }), category),
    h('label', {}, h('span', { text: t('social.pct') }), pctInput),
    h('label', {}, h('span', { text: t('social.household') }), household),
    h('label', {}, h('span', { text: t('social.limit') }), limitInput),
    h('p', { class: expired ? 'warn social-note' : 'muted social-note', text: t(expired ? 'social.expired' : 'social.validity', { date: until, v: pctFmt(SOCIAL_DISCOUNT.pct.vulnerable), s: pctFmt(SOCIAL_DISCOUNT.pct.severe), ov: pctFmt(SOCIAL_DISCOUNT.ordinaryPct.vulnerable), os: pctFmt(SOCIAL_DISCOUNT.ordinaryPct.severe) }) }),
    h('p', { class: 'muted social-note', text: t('social.note') }));
}

function renderPvpc(pvpc) {
  const box = document.getElementById('pvpc-card');
  box.replaceChildren();
  if (!pvpc?.prices) return;
  const billLabel = h('span', { class: 'label' });
  const billAmount = h('span', { class: 'amount' });
  const billExtra = h('span');
  const yearLabel = h('span', { class: 'label' });
  const yearAmount = h('span', { class: 'amount' });
  const panelSlot = h('div', { class: 'social-slot' });
  const refresh = () => {
    const { bill, yearly } = pvpcFigures(pvpc);
    billLabel.textContent = t('col.bill', { days: state.usage.days });
    billAmount.textContent = eur.format(bill.total);
    billExtra.replaceChildren(
      diffSpan(bill.total) ?? h('small', { class: 'muted', text: t('diff.equal') }),
      state.social.enabled ? h('small', { class: 'save', text: t('social.discount', { v: eur.format(bill.socialDiscount) }) }) : '');
    yearLabel.textContent = yearly.label;
    yearAmount.textContent = eur.format(yearly.value);
  };
  const toggle = h('input', { type: 'checkbox', id: 'social-toggle', checked: state.social.enabled,
    onchange: (e) => {
      state.social.enabled = e.target.checked;
      save();
      panelSlot.replaceChildren(state.social.enabled ? socialPanel(refresh) : '');
      refresh();
    } });
  if (state.social.enabled) panelSlot.append(socialPanel(refresh));
  box.append(h('div', { class: 'pvpc' },
    h('div', { class: 'pvpc-title' }, h('div', { class: 'company', text: t('pvpc.title') }), h('div', { class: 'muted', text: pvpc.name })),
    h('div', { class: 'pvpc-figure' }, billLabel, billAmount, billExtra),
    h('div', { class: 'pvpc-figure' }, yearLabel, yearAmount),
    h('div', { class: 'pvpc-figure' }, h('span', { class: 'label', text: t('pvpc.energy') }), h('span', { text: `${fmtPrices(pvpc.prices.energy)} €/kWh` })),
    h('button', { type: 'button', class: 'small', text: t('btn.mine'), onclick: () => adopt(pvpc, t('pvpc.adoptName')) }),
    h('div', { class: 'social' }, h('label', { class: 'social-toggle', for: 'social-toggle' }, toggle, h('span', { text: t('social.toggle') })), panelSlot),
  ));
  refresh();
}

function gasKwh() {
  return toNumber(document.getElementById('gas-kwh').value);
}

function renderGas() {
  const table = document.getElementById('offers-gas-table');
  table.replaceChildren();
  const g = offersData?.gas;
  if (!g) return;
  const kwh = gasKwh();
  const warn = document.getElementById('gas-warning');
  warn.hidden = kwh >= RL2_RANGE[0] && kwh <= RL2_RANGE[1];
  const list = [g.tur, ...g.offers].filter((o) => o?.prices);
  const rows = list.map((o) => ({ o, bill: gasBillFor(o.prices, kwh, GAS_VAT_PCT).total })).sort((a, b) => a.bill - b.bill);
  table.append(h('thead', {}, h('tr', {},
    h('th', { text: t('col.offer') }),
    h('th', { class: 'num' }, t('gas.cost'), h('span', { class: 'th-sub', text: t('gas.perYear') })),
    h('th', { class: 'num' }, t('gas.month'), h('span', { class: 'th-sub', text: t('gas.average') })),
    h('th', { class: 'num hide-sm' }, t('gas.fixed'), h('span', { class: 'th-sub', text: t('unit.year') })),
    h('th', { class: 'num hide-sm' }, t('gas.variable'), h('span', { class: 'th-sub', text: t('unit.kwh') })))));
  const tbody = h('tbody');
  rows.forEach(({ o, bill }, idx) => {
    const isTur = o === g.tur;
    tbody.append(h('tr', { class: idx === 0 ? 'highlight' : '' },
      offerCell(isTur ? t('gas.regulated') : shortCompany(o.company), isTur ? t('gas.tur') : o.name, isTur ? { ...o, big: true } : o),
      h('td', { class: 'num' }, h('div', { class: 'amount', text: eur.format(bill) }), h('small', { class: 'only-sm muted', text: t('gas.perYear') })),
      h('td', { class: 'num' }, h('div', { text: eur.format(bill / 12) }), h('small', { class: 'only-sm muted', text: t('gas.perMonth') })),
      h('td', { class: 'num hide-sm', text: num(2).format(o.prices.fixedPerYear) }),
      h('td', { class: 'num hide-sm', text: num(4).format(o.prices.perKwh) }),
    ));
  });
  table.append(tbody);
}

function renderOffers() {
  if (!offersData) return;
  renderPvpc(offersData.electricity.pvpc);
  renderElectricityTable('offers-single', offersData.electricity.single);
  renderElectricityTable('offers-periods', offersData.electricity.periods);
  renderGas();
}

function renderInfo() {
  if (!offersData) return;
  const date = new Date(offersData.updatedAt).toLocaleDateString(LOCALES[lang], { day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('data-info').textContent = t('header.updated', { date, cp: offersData.postalCode });
  const p = offersData.electricityProfile;
  document.getElementById('elec-profile').textContent = t('elec.profile', {
    tariff: p.tariff,
    kw: p.kw.join('/'),
    kwh: p.kwhYear.reduce((a, b) => a + b, 0),
  });
  document.getElementById('gas-profile').textContent = t('gas.profile', { tariff: offersData.gasProfile.tariff });
}

function applyStatic() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'es';
  document.title = t('meta.title');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t('meta.description'));
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  });
}

function setLang(next) {
  lang = next;
  t = makeT(lang);
  setFormatters();
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {}
  const url = new URL(location.href);
  if (lang === 'es') url.searchParams.delete('lang');
  else url.searchParams.set('lang', lang);
  history.replaceState(null, '', url);
  applyStatic();
  renderInfo();
  renderCurrentInputs();
  renderOffers();
  document.getElementById('daily-power').textContent = num(6).format(annualToDaily(document.getElementById('annual-power').value));
}

async function loadOffers() {
  const info = document.getElementById('data-info');
  try {
    const res = await fetch('data/offers.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    offersData = await res.json();
    renderInfo();
    renderOffers();
  } catch {
    offersData = null;
    info.textContent = t('header.error');
    document.getElementById('offers-electricity').hidden = true;
    document.getElementById('offers-gas').hidden = true;
  }
}

function initGas() {
  const input = document.getElementById('gas-kwh');
  let stored = null;
  try {
    stored = localStorage.getItem(GAS_KEY);
  } catch {}
  input.value = stored ?? '8000';
  input.addEventListener('input', () => {
    try {
      localStorage.setItem(GAS_KEY, input.value);
    } catch {}
    renderGas();
  });
}

function initUtilities() {
  const input = document.getElementById('annual-power');
  const out = document.getElementById('daily-power');
  input.value = '0';
  input.addEventListener('input', () => {
    out.textContent = num(6).format(annualToDaily(input.value));
  });
}

document.getElementById('reset').addEventListener('click', () => {
  state = structuredClone(DEFAULT_STATE);
  save();
  document.querySelectorAll('[data-usage]').forEach((input) => {
    const i = input.dataset.i;
    input.value = i === undefined ? state.usage[input.dataset.usage] : state.usage[input.dataset.usage][Number(i)];
  });
  document.querySelectorAll('[data-tax]').forEach((input) => {
    input.value = state.taxes[input.dataset.tax];
  });
  renderCurrentInputs();
  renderOffers();
});

document.getElementById('lang-switch').addEventListener('click', () => setLang(lang === 'es' ? 'zh' : 'es'));

applyStatic();
bindInputs();
initGas();
initUtilities();
renderCurrentInputs();
loadOffers();
