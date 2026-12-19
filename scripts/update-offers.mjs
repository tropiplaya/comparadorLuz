import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const API = 'https://comparador.cnmc.gob.es/api/publico';
const POSTAL_CODE = '28001';
const BIG = ['IBERDROLA', 'ENDESA', 'NATURGY', 'REPSOL', 'TOTALENERGIES', 'TOTAL ENERGIES'];
const CHEAPEST = 5;
const PER_BIG_COMPANY = 2;
const GAS_HYDROCARBON_TAX = 0.00234;
const IEE = 0.0511269632;
const VAT = 0.21;
const DAYS = 365;

const ELEC_BASE = { kw: [4.5, 4.5], kwh: [2172, 1668, 2052] };
const KWH_STEP = 1000;
const KW_STEP = 1;
const GAS_BASE = 8000;
const GAS_STEP = 1000;

function query(params) {
  return new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
}

async function getJson(path, params, attempt = 1) {
  const url = `${API}/${path}?${query(params)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 comparador-luz', Accept: 'application/json' } });
  if (!res.ok) {
    if (attempt < 3 && res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * attempt));
      return getJson(path, params, attempt + 1);
    }
    throw new Error(`${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

function elecParams({ kw, kwh }) {
  return {
    tipoSuministro: 'E',
    codigoPostal: POSTAL_CODE,
    tarifa: 4,
    potencia: kw[0],
    potenciaPrimeraFranja: kw[0],
    potenciaSegundaFranja: kw[1],
    potenciaTerceraFranja: 0,
    potenciaCuartaFranja: 0,
    potenciaQuintaFranja: 0,
    potenciaSextaFranja: 0,
    consumoPrimeraFranja: kwh[0],
    consumoSegundaFranja: kwh[1],
    consumoTerceraFranja: kwh[2],
    consumoAnualE: kwh[0] + kwh[1] + kwh[2],
    vivienda: true,
    permanencia: 2,
    serviciosAdicionales: 2,
    bonoSocial: false,
  };
}

function gasParams(kwh) {
  return {
    tipoSuministro: 'G',
    codigoPostal: POSTAL_CODE,
    consumoAnualG: kwh,
    vivienda: true,
    permanencia: 2,
    serviciosAdicionales: 2,
  };
}

async function offers(path, params) {
  const data = await getJson(path, params);
  const list = data.resultadoComparador ?? [];
  return new Map(list.map((o) => [`${o.id}:${o.idHistorico}:${o.oferta}`, o]));
}

const round = (v, d = 6) => Math.round(v * 10 ** d) / 10 ** d;
const sum = (a, b) => a.reduce((acc, v, i) => acc + v * b[i], 0);

export function deriveElectricity(base, deltas) {
  const factor = (1 + IEE) * (1 + VAT);
  const slope = (key) => (deltas[key] - base) / factor;
  const energy = [slope('e1') / KWH_STEP, slope('e2') / KWH_STEP, slope('e3') / KWH_STEP];
  const power = [slope('p1') / KW_STEP / DAYS, slope('p2') / KW_STEP / DAYS];
  const spread = (Math.max(...energy) - Math.min(...energy)) / Math.max(...energy, 1e-9);
  const modelled = (sum(power, ELEC_BASE.kw) * DAYS + sum(energy, ELEC_BASE.kwh)) * factor;
  const fixed = base - modelled;
  return {
    approx: fixed < -1 || fixed > 60,
    power: power.map((v) => round(v)),
    energy: energy.map((v) => round(v)),
    singlePrice: spread < 0.05,
  };
}

export function deriveGas(base, plusStep) {
  const withVat = (plusStep - base) / GAS_STEP;
  const fixed = (base - withVat * GAS_BASE) / (1 + VAT);
  return { perKwh: round(withVat / (1 + VAT) - GAS_HYDROCARBON_TAX), fixedPerYear: round(fixed, 2) };
}

function isBig(name) {
  const n = name.toUpperCase();
  return BIG.some((b) => n.includes(b));
}

export function pick(list, total = (o) => o.annual) {
  const sorted = [...list].sort((a, b) => total(a) - total(b));
  const chosen = new Set(sorted.slice(0, CHEAPEST));
  const perCompany = new Map();
  for (const o of sorted) {
    if (!isBig(o.company)) continue;
    const n = perCompany.get(o.company) ?? 0;
    if (n >= PER_BIG_COMPANY) continue;
    perCompany.set(o.company, n + 1);
    chosen.add(o);
  }
  return sorted.filter((o) => chosen.has(o));
}

function common(o) {
  return {
    id: o.id,
    company: o.comercializadora,
    name: o.oferta,
    type: o.tipoElectricidad ?? o.tipoGas,
    annual: round(o.importePrimerAnio, 2),
    annualSecondYear: o.importeSegundoAnio ? round(o.importeSegundoAnio, 2) : null,
    permanence: Boolean(o.penalizacion),
    extras: Boolean(o.serviciosAdicionales),
    green: Boolean(o.verde),
    big: isBig(o.comercializadora),
  };
}

async function electricity() {
  const base = await offers('ofertas/electricidad', elecParams(ELEC_BASE));
  const variants = {
    e1: { ...ELEC_BASE, kwh: ELEC_BASE.kwh.map((v, i) => (i === 0 ? v + KWH_STEP : v)) },
    e2: { ...ELEC_BASE, kwh: ELEC_BASE.kwh.map((v, i) => (i === 1 ? v + KWH_STEP : v)) },
    e3: { ...ELEC_BASE, kwh: ELEC_BASE.kwh.map((v, i) => (i === 2 ? v + KWH_STEP : v)) },
    p1: { ...ELEC_BASE, kw: [ELEC_BASE.kw[0] + KW_STEP, ELEC_BASE.kw[1]] },
    p2: { ...ELEC_BASE, kw: [ELEC_BASE.kw[0], ELEC_BASE.kw[1] + KW_STEP] },
  };
  const results = {};
  for (const [k, v] of Object.entries(variants)) results[k] = await offers('ofertas/electricidad', elecParams(v));

  const all = [];
  let pvpc = null;
  for (const [key, o] of base) {
    const deltas = {};
    let complete = true;
    for (const k of Object.keys(variants)) {
      const v = results[k].get(key);
      if (!v) complete = false;
      else deltas[k] = v.importePrimerAnio;
    }
    const entry = { ...common(o), prices: complete ? deriveElectricity(o.importePrimerAnio, deltas) : null };
    if (o.tipoElectricidad === 'PVPC' || o.tipoElectricidad === 'COR') {
      if (!/hist/i.test(o.oferta)) pvpc = entry;
      continue;
    }
    if (!entry.prices) continue;
    all.push(entry);
  }
  return {
    pvpc,
    single: pick(all.filter((o) => o.prices.singlePrice)),
    periods: pick(all.filter((o) => !o.prices.singlePrice)),
    count: all.length,
  };
}

async function gas() {
  const base = await offers('ofertas/gas', gasParams(GAS_BASE));
  const plus = await offers('ofertas/gas', gasParams(GAS_BASE + GAS_STEP));
  const all = [];
  let tur = null;
  for (const [key, o] of base) {
    const p = plus.get(key);
    const entry = { ...common(o), prices: p ? deriveGas(o.importePrimerAnio, p.importePrimerAnio) : null };
    if (o.tipoGas === 'CTUR') {
      if (!tur || entry.annual < tur.annual) tur = entry;
      continue;
    }
    if (entry.prices) all.push(entry);
  }
  return { tur, offers: pick(all), count: all.length };
}

async function main() {
  const [elec, gasData] = [await electricity(), await gas()];
  if (!elec.count || !gasData.count) throw new Error(`empty result: electricity ${elec.count}, gas ${gasData.count}`);
  const out = {
    updatedAt: new Date().toISOString(),
    source: 'CNMC comparador de ofertas (comparador.cnmc.gob.es)',
    postalCode: POSTAL_CODE,
    electricityProfile: { tariff: '2.0TD', kw: ELEC_BASE.kw, kwhYear: ELEC_BASE.kwh },
    gasProfile: { tariff: 'RL.2', kwhYear: GAS_BASE },
    electricity: elec,
    gas: gasData,
  };
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'offers.json'), `${JSON.stringify(out, null, 2)}\n`);
  console.log(`electricity: ${elec.count} offers (${elec.single.length} single, ${elec.periods.length} periods shown), pvpc: ${elec.pvpc ? elec.pvpc.annual : 'n/a'}; gas: ${gasData.count} offers (${gasData.offers.length} shown), tur: ${gasData.tur ? gasData.tur.annual : 'n/a'}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
