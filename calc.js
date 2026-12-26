export const POWER_PERIODS = ['P1', 'P2'];
export const ENERGY_PERIODS = ['P1', 'P2', 'P3'];

export const SOCIAL_DISCOUNT = {
  validUntil: '2027-01-31',
  pct: { vulnerable: 42.5, severe: 57.5 },
  ordinaryPct: { vulnerable: 35, severe: 50 },
};

export const SOCIAL_CATEGORIES = ['vulnerable', 'severe'];

export const SOCIAL_LIMITS = [
  { id: 'h1', kwhYear: 1587 },
  { id: 'h2', kwhYear: 2222 },
  { id: 'h3', kwhYear: 2698 },
  { id: 'h4', kwhYear: 4761 },
];

export function socialDiscountExpired(now = new Date()) {
  return now.toISOString().slice(0, 10) > SOCIAL_DISCOUNT.validUntil;
}

export const DEFAULT_STATE = {
  usage: {
    kw: [4.5, 4.5],
    kwh: [181, 139, 171],
    days: 30,
  },
  taxes: {
    ieePct: 5.11269632,
    vatPct: 21,
    meterPerDay: 0.02663,
    socialBonusPerDay: 0,
  },
  social: {
    enabled: false,
    category: 'vulnerable',
    household: 'h1',
    pct: 42.5,
    limitKwhYear: 1587,
  },
  currentIndex: 0,
  tariffs: [
    { name: 'Actual', power: [0.102509, 0.042668], energy: [0.116545, 0.116545, 0.116545] },
    { name: 'PVPC', power: [0.102509, 0.042668], energy: [0.247634, 0.161904, 0.138339] },
    { name: 'Iberdrola 3 periodos', power: [0.086301, 0.013014], energy: [0.183576, 0.130892, 0.098904] },
    { name: 'Iberdrola fijo', power: [0.09589, 0.046548], energy: [0.132, 0.132, 0.132] },
    { name: 'Naturgy fijo', power: [0.108163, 0.033392], energy: [0.119166, 0.119166, 0.119166] },
    { name: 'Naturgy 3 periodos', power: [0.108163, 0.033392], energy: [0.185461, 0.116414, 0.082334] },
  ],
};

export function toNumber(v) {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function sumProduct(a, b) {
  return a.reduce((acc, v, i) => acc + toNumber(v) * toNumber(b[i]), 0);
}

function socialDiscountAmount(power, energy, usage, days, social) {
  if (!social?.enabled) return 0;
  const kwh = usage.kwh.reduce((acc, v) => acc + toNumber(v), 0);
  const cap = Math.max(0, toNumber(social.limitKwhYear)) * days / 365;
  const share = kwh > 0 ? Math.min(1, cap / kwh) : 1;
  return Math.min(100, Math.max(0, toNumber(social.pct))) / 100 * (power + energy * share);
}

export function billFor(tariff, usage, taxes, social = null) {
  const days = Math.max(0, toNumber(usage.days));
  const power = sumProduct(usage.kw, tariff.power) * days;
  const energy = sumProduct(usage.kwh, tariff.energy);
  const socialDiscount = socialDiscountAmount(power, energy, usage, days, social);
  const socialBonus = toNumber(taxes.socialBonusPerDay) * days;
  const iee = (power + energy - socialDiscount + socialBonus) * toNumber(taxes.ieePct) / 100;
  const meter = toNumber(taxes.meterPerDay) * days;
  const taxable = power + energy - socialDiscount + socialBonus + iee + meter;
  const vat = taxable * toNumber(taxes.vatPct) / 100;
  return { power, energy, socialDiscount, socialBonus, iee, meter, vat, total: taxable + vat };
}

export function compare(state) {
  const bills = state.tariffs.map((t) => billFor(t, state.usage, state.taxes));
  const current = bills[state.currentIndex] ?? bills[0];
  let cheapest = -1;
  bills.forEach((b, i) => {
    if (cheapest < 0 || b.total < bills[cheapest].total) cheapest = i;
  });
  return bills.map((b, i) => ({
    ...b,
    diff: current ? b.total - current.total : 0,
    cheapest: i === cheapest,
  }));
}

export function annualToDaily(perYear) {
  return toNumber(perYear) / 365;
}

function numArray(v, len, fallback) {
  return Array.from({ length: len }, (_, i) => (Array.isArray(v) && Number.isFinite(v[i]) ? v[i] : fallback[i] ?? 0));
}

export function sanitizeState(raw) {
  const d = DEFAULT_STATE;
  if (!raw || typeof raw !== 'object') return structuredClone(d);
  const usage = raw.usage ?? {};
  const taxes = raw.taxes ?? {};
  const num = (v, f) => (Number.isFinite(v) ? v : f);
  const tariffs = Array.isArray(raw.tariffs) && raw.tariffs.length
    ? raw.tariffs.slice(0, 12).map((t, i) => ({
        name: typeof t?.name === 'string' ? t.name.slice(0, 60) : `Tarifa ${i + 1}`,
        power: numArray(t?.power, POWER_PERIODS.length, [0, 0]),
        energy: numArray(t?.energy, ENERGY_PERIODS.length, [0, 0, 0]),
      }))
    : structuredClone(d.tariffs);
  const social = raw.social ?? {};
  const clamp = (v, lo, hi, f) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : f);
  const currentIndex = Number.isInteger(raw.currentIndex) && raw.currentIndex >= 0 && raw.currentIndex < tariffs.length ? raw.currentIndex : 0;
  return {
    usage: {
      kw: numArray(usage.kw, POWER_PERIODS.length, d.usage.kw),
      kwh: numArray(usage.kwh, ENERGY_PERIODS.length, d.usage.kwh),
      days: num(usage.days, d.usage.days),
    },
    taxes: {
      ieePct: num(taxes.ieePct, d.taxes.ieePct),
      vatPct: num(taxes.vatPct, d.taxes.vatPct),
      meterPerDay: num(taxes.meterPerDay, d.taxes.meterPerDay),
      socialBonusPerDay: num(taxes.socialBonusPerDay, d.taxes.socialBonusPerDay),
    },
    social: {
      enabled: social.enabled === true,
      category: SOCIAL_CATEGORIES.includes(social.category) ? social.category : d.social.category,
      household: SOCIAL_LIMITS.some((l) => l.id === social.household) ? social.household : d.social.household,
      pct: clamp(social.pct, 0, 100, d.social.pct),
      limitKwhYear: clamp(social.limitKwhYear, 0, 100000, d.social.limitKwhYear),
    },
    currentIndex,
    tariffs,
  };
}

export const GAS_HYDROCARBON_TAX = 0.00234;

export function gasBillFor(prices, kwhYear, vatPct = 21) {
  const kwh = Math.max(0, toNumber(kwhYear));
  const fixed = toNumber(prices?.fixedPerYear);
  const energy = toNumber(prices?.perKwh) * kwh;
  const tax = GAS_HYDROCARBON_TAX * kwh;
  const vat = (fixed + energy + tax) * toNumber(vatPct) / 100;
  return { fixed, energy, tax, vat, total: fixed + energy + tax + vat };
}

export function tariffFromOffer(offer) {
  return {
    name: `${offer.company.split(/[,(]/)[0].trim()} · ${offer.name.trim()}`.slice(0, 60),
    power: [...offer.prices.power],
    energy: [...offer.prices.energy],
  };
}

export function shortCompany(name) {
  const base = name.split(/[,(]/)[0]
    .replace(/\b(COMERCIALIZADORA( DE ELECTRICIDAD Y GAS)?|CLIENTES|ENERG[IÍ]A S\.?A\.?U?\.?|S\.?A\.?U?\.?|S\.?L\.?U?\.?|UNIPERSONAL|ESPAÑA)\b\.?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const short = base || name;
  return short === short.toUpperCase() ? short.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : short;
}
