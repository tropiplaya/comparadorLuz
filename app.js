import {
  DEFAULT_STATE,
  ENERGY_PERIODS,
  POWER_PERIODS,
  annualToDaily,
  billFor,
  compare,
  gasBillFor,
  sanitizeState,
  tariffFromOffer,
  toNumber,
} from './calc.js';

const STORE_KEY = 'comparador-luz:v2';
const GAS_KEY = 'comparador-luz:gas-kwh';
const MAX_TARIFFS = 12;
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
      renderResults();
      renderOffers();
    });
  });
  document.querySelectorAll('[data-tax]').forEach((input) => {
    const key = input.dataset.tax;
    input.value = state.taxes[key];
    input.addEventListener('input', () => {
      state.taxes[key] = toNumber(input.value);
      save();
      renderResults();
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

function renderTable() {
  const table = document.getElementById('compare');
  table.replaceChildren();

  const headRow = h('tr', {}, h('th', { text: 'Concepto' }));
  state.tariffs.forEach((t, ti) => {
    const name = h('input', {
      type: 'text',
      value: t.name,
      'aria-label': `Nombre de la tarifa ${ti + 1}`,
      oninput: (e) => {
        t.name = e.target.value.slice(0, 60);
        save();
      },
    });
    const radio = h('input', {
      type: 'radio',
      name: 'current',
      checked: ti === state.currentIndex,
      onchange: () => {
        state.currentIndex = ti;
        save();
        renderResults();
      },
    });
    const remove = state.tariffs.length > 1
      ? h('button', {
          type: 'button',
          class: 'small',
          'aria-label': `Quitar ${t.name}`,
          text: '✕',
          onclick: () => {
            state.tariffs.splice(ti, 1);
            if (state.currentIndex === ti) state.currentIndex = 0;
            else if (state.currentIndex > ti) state.currentIndex -= 1;
            save();
            renderTable();
          },
        })
      : null;
    headRow.append(h('th', {}, name, h('div', { class: 'head-tools' }, h('label', {}, radio, 'actual'), remove)));
  });

  const tbody = h('tbody');
  for (const row of ROWS) {
    const tr = h('tr', {}, h('td', {}, row.label, h('span', { class: 'badge', text: row.unit })));
    state.tariffs.forEach((t) => {
      tr.append(h('td', {}, h('input', {
        type: 'number',
        step: '0.000001',
        min: '0',
        value: t[row.kind][row.i],
        'aria-label': `${row.label} ${t.name}`,
        oninput: (e) => {
          t[row.kind][row.i] = toNumber(e.target.value);
          save();
          renderResults();
        },
      })));
    });
    tbody.append(tr);
  }

  const tfoot = h('tfoot', { id: 'results' });
  table.append(h('thead', {}, headRow), tbody, tfoot);
  renderResults();
}

function renderResults() {
  const tfoot = document.getElementById('results');
  if (!tfoot) return;
  const res = compare(state);
  tfoot.replaceChildren();
  for (const [key, label] of RESULT_ROWS) {
    if (key === 'socialBonus' && !toNumber(state.taxes.socialBonusPerDay)) continue;
    tfoot.append(h('tr', {}, h('td', { text: label }), ...res.map((r) => h('td', { text: eur.format(r[key]) }))));
  }
  tfoot.append(h('tr', { class: 'total' }, h('td', { text: `Total ${state.usage.days} días` }),
    ...res.map((r) => h('td', { class: r.cheapest ? 'best' : '', text: eur.format(r.total) }))));
  tfoot.append(h('tr', {}, h('td', { text: 'Frente a tu tarifa actual' }),
    ...res.map((r, i) => {
      if (i === state.currentIndex) return h('td', { class: 'muted', text: '—' });
      const yearly = r.diff * (365 / Math.max(1, toNumber(state.usage.days)));
      const cls = r.diff < 0 ? 'save' : r.diff > 0 ? 'lose' : '';
      const sign = r.diff > 0 ? '+' : '';
      return h('td', { class: cls }, `${sign}${eur.format(r.diff)}`, h('br'), h('small', { text: `${sign}${eur.format(yearly)}/año` }));
    })));
  document.getElementById('add-tariff').disabled = state.tariffs.length >= MAX_TARIFFS;
}

function addTariff(tariff) {
  if (state.tariffs.length >= MAX_TARIFFS) return;
  state.tariffs.push(tariff);
  save();
  renderTable();
  document.getElementById('compare').closest('.card').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function badges(o) {
  return [
    o.permanence ? h('span', { class: 'badge', text: 'permanencia' }) : null,
    o.extras ? h('span', { class: 'badge', text: 'servicios extra' }) : null,
    o.green ? h('span', { class: 'badge', text: 'verde' }) : null,
    o.prices?.approx ? h('span', { class: 'badge', title: 'El importe de la CNMC no encaja del todo con precios fijos: puede haber descuentos o tramos.', text: 'precio aproximado' }) : null,
  ];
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
  table.append(h('thead', {}, h('tr', {},
    h('th', { text: 'Compañía' }),
    h('th', { text: 'Oferta' }),
    h('th', { text: `Tu factura (${state.usage.days} d)` }),
    h('th', { text: 'Año (perfil CNMC)' }),
    h('th', { text: 'Potencia P1/P2' }),
    h('th', { text: 'Energía P1/P2/P3' }),
    h('th', { text: '' }))));
  const tbody = h('tbody');
  rows.forEach(({ o, bill }, idx) => {
    tbody.append(h('tr', { class: idx === 0 && !o.prices.approx ? 'highlight' : '' },
      h('td', {}, shortCompany(o.company), o.big ? null : h('span', { class: 'badge', text: 'barata' })),
      h('td', {}, o.name, ...badges(o)),
      h('td', { text: eur.format(bill) }),
      h('td', { text: eur.format(o.annual) }),
      h('td', { text: o.prices.power.map((v) => num(4).format(v)).join(' / ') }),
      h('td', { text: o.prices.singlePrice ? num(4).format(o.prices.energy[0]) : o.prices.energy.map((v) => num(4).format(v)).join(' / ') }),
      h('td', {}, h('button', { type: 'button', class: 'small', text: '+ Comparar', onclick: () => addTariff(tariffFromOffer(o)) })),
    ));
  });
  table.append(tbody);
}

function renderPvpc(pvpc) {
  const box = document.getElementById('pvpc-card');
  box.replaceChildren();
  if (!pvpc?.prices) return;
  box.append(h('div', { class: 'pvpc' },
    h('div', {}, h('strong', { text: 'PVPC (tarifa regulada)' }), h('br'), h('span', { class: 'muted', text: pvpc.name })),
    h('div', {}, 'Tu factura: ', h('strong', { text: eur.format(periodBill(pvpc)) })),
    h('div', {}, 'Año (perfil CNMC): ', h('strong', { text: eur.format(pvpc.annual) })),
    h('div', { class: 'muted', text: `Energía media estimada P1/P2/P3: ${pvpc.prices.energy.map((v) => num(4).format(v)).join(' / ')} €/kWh` }),
    h('button', { type: 'button', class: 'small', text: '+ Comparar', onclick: () => addTariff({ ...tariffFromOffer(pvpc), name: 'PVPC (estimado)' }) }),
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
    h('th', { text: 'Compañía' }),
    h('th', { text: 'Oferta' }),
    h('th', { text: 'Tu coste anual' }),
    h('th', { text: 'Al mes' }),
    h('th', { text: 'Fijo €/año' }),
    h('th', { text: 'Variable €/kWh' }))));
  const tbody = h('tbody');
  rows.forEach(({ o, bill }, idx) => {
    const isTur = o === g.tur;
    tbody.append(h('tr', { class: idx === 0 ? 'highlight' : '' },
      h('td', {}, isTur ? 'Tarifa regulada' : shortCompany(o.company), !isTur && !o.big ? h('span', { class: 'badge', text: 'barata' }) : null),
      h('td', {}, isTur ? 'TUR (último recurso)' : o.name, ...badges(o)),
      h('td', { text: eur.format(bill) }),
      h('td', { text: eur.format(bill / 12) }),
      h('td', { text: num(2).format(o.prices.fixedPerYear) }),
      h('td', { text: num(4).format(o.prices.perKwh) }),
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

document.getElementById('add-tariff').addEventListener('click', () => {
  addTariff({ name: `Tarifa ${state.tariffs.length + 1}`, power: [0, 0], energy: [0, 0, 0] });
});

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
  renderTable();
  renderOffers();
});

bindInputs();
initGas();
initUtilities();
renderTable();
loadOffers();
