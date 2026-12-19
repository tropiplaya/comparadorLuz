import {
  DEFAULT_STATE,
  ENERGY_PERIODS,
  POWER_PERIODS,
  annualToDaily,
  billFor,
  gasBillFor,
  sanitizeState,
  tariffFromOffer,
  toNumber,
} from './calc.js';

const STORE_KEY = 'comparador-luz:v2';
const GAS_KEY = 'comparador-luz:gas-kwh';
const GAS_VAT_PCT = 21;
const RL2_RANGE = [5000, 15000];
const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const num = (d) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });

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
  ...POWER_PERIODS.map((p, i) => ({ label: `Potencia ${p}`, unit: '€/kW·día', kind: 'power', i })),
  ...ENERGY_PERIODS.map((p, i) => ({ label: `Energía ${p}`, unit: '€/kWh', kind: 'energy', i })),
];

const RESULT_ROWS = [
  ['power', 'Término de potencia'],
  ['energy', 'Término de energía'],
  ['socialBonus', 'Bono social'],
  ['iee', 'Impuesto eléctrico'],
  ['meter', 'Alquiler contador'],
  ['vat', 'IVA'],
];

function current() {
  return state.tariffs[state.currentIndex] ?? state.tariffs[0];
}

function currentBill() {
  return billFor(current(), state.usage, state.taxes);
}

function renderCurrentInputs() {
  const t = current();
  const name = document.getElementById('current-name');
  name.value = t.name;
  name.oninput = () => {
    t.name = name.value.slice(0, 60);
    save();
  };
  const box = document.getElementById('current-prices');
  const field = (row) => h('label', {},
    h('span', { text: row.label.replace(/^(Potencia|Energía) /, '') }),
    h('input', {
      type: 'number',
      step: '0.000001',
      min: '0',
      value: t[row.kind][row.i],
      'data-price': `${row.kind}-${row.i}`,
      oninput: (e) => {
        t[row.kind][row.i] = toNumber(e.target.value);
        save();
        renderCurrentBill();
        renderOffers();
      },
    }));
  box.replaceChildren(
    h('fieldset', {}, h('legend', { text: 'Potencia (€/kW·día)' }), ...ROWS.filter((r) => r.kind === 'power').map(field)),
    h('fieldset', {}, h('legend', { text: 'Energía (€/kWh)' }), ...ROWS.filter((r) => r.kind === 'energy').map(field)),
  );
  renderCurrentBill();
}

function renderCurrentBill() {
  const table = document.getElementById('current-bill');
  const b = currentBill();
  const rows = RESULT_ROWS
    .filter(([key]) => key !== 'socialBonus' || toNumber(state.taxes.socialBonusPerDay))
    .map(([key, label]) => h('tr', {}, h('td', { text: label }), h('td', { text: eur.format(b[key]) })));
  const yearly = b.total * (365 / Math.max(1, toNumber(state.usage.days)));
  table.replaceChildren(h('caption', { text: 'Tu factura con estos precios' }), h('tbody', {}, ...rows,
    h('tr', { class: 'total' }, h('td', { text: `Total ${state.usage.days} días` }), h('td', { id: 'current-total', text: eur.format(b.total) })),
    h('tr', { class: 'yearly' }, h('td', { text: 'Equivale al año' }), h('td', { text: eur.format(yearly) }))));
}

function adopt(offer, name) {
  const t = current();
  const from = tariffFromOffer(offer);
  t.name = (name ?? `${shortCompany(offer.company)} · ${offer.name.trim()}`).slice(0, 60);
  t.power = from.power;
  t.energy = from.energy;
  save();
  renderCurrentInputs();
  renderOffers();
  document.getElementById('current-name').closest('.card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function badges(o) {
  const list = [
    o.big ? null : h('span', { class: 'badge badge-cheap', text: 'entra por precio' }),
    o.permanence ? h('span', { class: 'badge', text: 'permanencia' }) : null,
    o.extras ? h('span', { class: 'badge', text: 'servicios extra' }) : null,
    o.green ? h('span', { class: 'badge badge-green', text: 'verde' }) : null,
    o.prices?.approx ? h('span', { class: 'badge badge-warn', title: 'El importe de la CNMC no encaja del todo con precios fijos: puede haber descuentos o tramos.', text: 'precio aproximado' }) : null,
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

function shortCompany(name) {
  const base = name.split(/[,(]/)[0]
    .replace(/\b(COMERCIALIZADORA( DE ELECTRICIDAD Y GAS)?|CLIENTES|ENERG[IÍ]A S\.?A\.?U?\.?|S\.?A\.?U?\.?|S\.?L\.?U?\.?|UNIPERSONAL|ESPAÑA)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const short = base || name;
  return short === short.toUpperCase() ? short.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : short;
}

function diffSpan(bill) {
  const diff = bill - currentBill().total;
  if (Math.abs(diff) < 0.005) return null;
  const yearly = diff * (365 / Math.max(1, toNumber(state.usage.days)));
  const sign = diff > 0 ? '+' : '';
  return h('small', { class: diff < 0 ? 'save' : 'lose', text: `${sign}${eur.format(diff)} · ${sign}${eur.format(yearly)}/año` });
}

function renderElectricityTable(id, list) {
  const table = document.getElementById(id);
  table.replaceChildren();
  if (!list.length) {
    table.append(h('tbody', {}, h('tr', {}, h('td', { class: 'muted', text: 'Sin ofertas esta semana.' }))));
    return;
  }
  const rows = list
    .map((o) => ({ o, bill: periodBill(o) }))
    .sort((a, b) => Number(Boolean(a.o.prices.approx)) - Number(Boolean(b.o.prices.approx)) || a.bill - b.bill);
  table.append(h('colgroup', {},
    h('col', { class: 'c-offer' }), h('col', { class: 'c-bill' }), h('col', { class: 'c-year hide-sm' }),
    h('col', { class: 'c-price hide-sm' }), h('col', { class: 'c-price hide-sm' }), h('col', { class: 'c-action' })));
  table.append(h('thead', {}, h('tr', {},
    h('th', { text: 'Oferta' }),
    h('th', { class: 'num' }, `Tu factura · ${state.usage.days} d`, h('span', { class: 'th-sub', text: 'frente a la tuya' })),
    h('th', { class: 'num hide-sm' }, 'Año', h('span', { class: 'th-sub', text: 'perfil CNMC' })),
    h('th', { class: 'num hide-sm' }, 'Potencia P1 · P2', h('span', { class: 'th-sub', text: '€/kW·día' })),
    h('th', { class: 'num hide-sm' }, 'Energía', h('span', { class: 'th-sub', text: '€/kWh' })),
    h('th', { class: 'sr-only', text: 'Acción' }))));
  const tbody = h('tbody');
  let approxShown = false;
  rows.forEach(({ o, bill }, idx) => {
    if (o.prices.approx && !approxShown) {
      approxShown = true;
      tbody.append(h('tr', { class: 'group-row' }, h('td', { colspan: '6', text: 'Con descuentos o tramos: el importe es aproximado' })));
    }
    const energy = o.prices.singlePrice ? num(4).format(o.prices.energy[0]) : fmtPrices(o.prices.energy);
    const mobilePrices = h('div', { class: 'only-sm muted small-prices' },
      h('div', { text: `Potencia ${fmtPrices(o.prices.power)} €/kW·día` }),
      h('div', { text: `Energía ${energy} €/kWh` }));
    tbody.append(h('tr', { class: idx === 0 && !o.prices.approx ? 'highlight' : '' },
      offerCell(shortCompany(o.company), o.name, o, mobilePrices),
      h('td', { class: 'num' }, h('div', { class: 'amount', text: eur.format(bill) }), diffSpan(bill) ?? h('small', { class: 'muted', text: '= la tuya' })),
      h('td', { class: 'num hide-sm', text: eur.format(o.annual) }),
      h('td', { class: 'num hide-sm', text: fmtPrices(o.prices.power) }),
      h('td', { class: 'num hide-sm', text: energy }),
      h('td', { class: 'action' }, h('button', { type: 'button', class: 'small', text: 'Es la mía', onclick: () => adopt(o) })),
    ));
  });
  table.append(tbody);
}

function renderPvpc(pvpc) {
  const box = document.getElementById('pvpc-card');
  box.replaceChildren();
  if (!pvpc?.prices) return;
  const bill = periodBill(pvpc);
  box.append(h('div', { class: 'pvpc' },
    h('div', { class: 'pvpc-title' }, h('div', { class: 'company', text: 'PVPC · tarifa regulada' }), h('div', { class: 'muted', text: pvpc.name })),
    h('div', { class: 'pvpc-figure' }, h('span', { class: 'label', text: `Tu factura · ${state.usage.days} d` }), h('span', { class: 'amount', text: eur.format(bill) }), diffSpan(bill) ?? h('small', { class: 'muted', text: '= la tuya' })),
    h('div', { class: 'pvpc-figure' }, h('span', { class: 'label', text: 'Año · perfil CNMC' }), h('span', { class: 'amount', text: eur.format(pvpc.annual) })),
    h('div', { class: 'pvpc-figure' }, h('span', { class: 'label', text: 'Energía media estimada' }), h('span', { text: `${fmtPrices(pvpc.prices.energy)} €/kWh` })),
    h('button', { type: 'button', class: 'small', text: 'Es la mía', onclick: () => adopt(pvpc, 'PVPC (estimado)') }),
  ));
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
    h('th', { text: 'Oferta' }),
    h('th', { class: 'num' }, 'Tu coste', h('span', { class: 'th-sub', text: 'al año' })),
    h('th', { class: 'num' }, 'Al mes', h('span', { class: 'th-sub', text: 'media' })),
    h('th', { class: 'num hide-sm' }, 'Fijo', h('span', { class: 'th-sub', text: '€/año' })),
    h('th', { class: 'num hide-sm' }, 'Variable', h('span', { class: 'th-sub', text: '€/kWh' })))));
  const tbody = h('tbody');
  rows.forEach(({ o, bill }, idx) => {
    const isTur = o === g.tur;
    tbody.append(h('tr', { class: idx === 0 ? 'highlight' : '' },
      offerCell(isTur ? 'Tarifa regulada' : shortCompany(o.company), isTur ? 'TUR (último recurso)' : o.name, isTur ? { ...o, big: true } : o),
      h('td', { class: 'num' }, h('div', { class: 'amount', text: eur.format(bill) }), h('small', { class: 'only-sm muted', text: 'al año' })),
      h('td', { class: 'num' }, h('div', { text: eur.format(bill / 12) }), h('small', { class: 'only-sm muted', text: 'al mes' })),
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

async function loadOffers() {
  const info = document.getElementById('data-info');
  try {
    const res = await fetch('data/offers.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    offersData = await res.json();
    const date = new Date(offersData.updatedAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
    info.textContent = `Ofertas actualizadas el ${date} · fuente: CNMC · código postal ${offersData.postalCode}`;
    const p = offersData.electricityProfile;
    document.getElementById('elec-profile').textContent =
      `«Tu factura» usa tu consumo de arriba. «Año (perfil CNMC)» es la estimación oficial para ${p.tariff} con ${p.kw.join('/')} kW y ${p.kwhYear.reduce((a, b) => a + b, 0)} kWh/año, IVA incluido.`;
    document.getElementById('gas-profile').textContent =
      `Tarifa ${offersData.gasProfile.tariff}. Coste con impuesto de hidrocarburos e IVA. Fijo y variable sin impuestos.`;
    renderOffers();
  } catch {
    info.textContent = 'No se han podido cargar las ofertas de esta semana. La comparativa manual sigue funcionando.';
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

bindInputs();
initGas();
initUtilities();
renderCurrentInputs();
loadOffers();
