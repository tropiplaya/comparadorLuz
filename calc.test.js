import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_STATE, annualToDaily, billFor, compare, sanitizeState, toNumber } from './calc.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

function legacyTotal(prices, kw, kwh) {
  const valores = [kw[0], kw[1], ...kwh];
  let total = 0;
  valores.forEach((v, i) => {
    total += (i < 2 ? v * 30 : v) * prices[i];
  });
  return { subtotal: total, total: (total + total * 5.11269632 / 100 + 30 * 0.02663) * 1.21 };
}

test('matches the previous version for every default tariff', () => {
  const { usage, taxes, tariffs } = DEFAULT_STATE;
  for (const t of tariffs) {
    const bill = billFor(t, usage, taxes);
    const legacy = legacyTotal([...t.power, ...t.energy], usage.kw, usage.kwh);
    close(bill.power + bill.energy, legacy.subtotal);
    close(bill.total, legacy.total);
  }
});

test('breaks the bill down in the order of a Spanish invoice', () => {
  const t = { name: 'x', power: [0.1, 0.05], energy: [0.2, 0.15, 0.1] };
  const usage = { kw: [4, 3], kwh: [100, 50, 200], days: 31 };
  const taxes = { ieePct: 5, vatPct: 10, meterPerDay: 0.03, socialBonusPerDay: 0.01 };
  const b = billFor(t, usage, taxes);
  close(b.power, (4 * 0.1 + 3 * 0.05) * 31);
  close(b.energy, 100 * 0.2 + 50 * 0.15 + 200 * 0.1);
  close(b.socialBonus, 0.31);
  close(b.iee, (b.power + b.energy + b.socialBonus) * 0.05);
  close(b.meter, 0.93);
  close(b.vat, (b.power + b.energy + b.socialBonus + b.iee + b.meter) * 0.1);
  close(b.total, (b.power + b.energy + b.socialBonus + b.iee + b.meter) * 1.1);
});

test('marks the cheapest tariff and the difference against the current one', () => {
  const r = compare(DEFAULT_STATE);
  assert.equal(r.filter((x) => x.cheapest).length, 1);
  close(r[DEFAULT_STATE.currentIndex].diff, 0);
  const min = Math.min(...r.map((x) => x.total));
  assert.equal(r.find((x) => x.cheapest).total, min);
  r.forEach((x) => close(x.diff, x.total - r[0].total));
});

test('treats empty or invalid inputs as zero, accepting comma decimals', () => {
  assert.equal(toNumber(''), 0);
  assert.equal(toNumber('abc'), 0);
  assert.equal(toNumber('0,5'), 0.5);
  const b = billFor({ power: ['', null], energy: [undefined, 'x', 0] }, { kw: [1, 1], kwh: [1, 1, 1], days: -3 }, { ieePct: 5, vatPct: 21, meterPerDay: 1, socialBonusPerDay: 0 });
  assert.equal(b.total, 0);
});

test('converts an annual power price to a daily one', () => {
  close(annualToDaily(36.5), 0.1);
  close(annualToDaily('36,5'), 0.1);
});

test('sanitizes stored state and falls back to defaults', () => {
  assert.deepEqual(sanitizeState(null), DEFAULT_STATE);
  assert.deepEqual(sanitizeState({ tariffs: [] }).tariffs, DEFAULT_STATE.tariffs);
  const s = sanitizeState({
    usage: { kw: [5, 'x'], kwh: [1], days: 28 },
    taxes: { vatPct: 10 },
    currentIndex: 9,
    tariffs: [{ name: 7, power: [1], energy: [1, 2, 3, 4] }],
  });
  assert.deepEqual(s.usage, { kw: [5, 4.5], kwh: [1, 139, 171], days: 28 });
  assert.equal(s.taxes.vatPct, 10);
  assert.equal(s.taxes.ieePct, DEFAULT_STATE.taxes.ieePct);
  assert.equal(s.currentIndex, 0);
  assert.deepEqual(s.tariffs, [{ name: 'Tarifa 1', power: [1, 0], energy: [1, 2, 3] }]);
});

test('gas bill adds the hydrocarbon tax and VAT to fixed and variable terms', async () => {
  const { gasBillFor, GAS_HYDROCARBON_TAX } = await import('./calc.js');
  const b = gasBillFor({ fixedPerYear: 100, perKwh: 0.08 }, 8000, 21);
  close(b.energy, 640);
  close(b.tax, 8000 * GAS_HYDROCARBON_TAX);
  close(b.total, (100 + 640 + 8000 * GAS_HYDROCARBON_TAX) * 1.21);
  assert.equal(gasBillFor(null, 'x').total, 0);
});

test('turns an offer into a comparator tariff with a short name', async () => {
  const { tariffFromOffer } = await import('./calc.js');
  const t = tariffFromOffer({ company: 'IBERDROLA CLIENTES, S.A.U.', name: ' Plan Online ', prices: { power: [0.09, 0.03], energy: [0.2, 0.15, 0.12] } });
  assert.equal(t.name, 'IBERDROLA CLIENTES · Plan Online');
  assert.deepEqual(t.power, [0.09, 0.03]);
});

test('reproduces the CNMC annual estimate from the derived offer prices', async () => {
  const { readFile } = await import('node:fs/promises');
  const data = JSON.parse(await readFile(new URL('./data/offers.json', import.meta.url)));
  const usage = { kw: data.electricityProfile.kw, kwh: data.electricityProfile.kwhYear, days: 365 };
  const taxes = { ieePct: 5.11269632, vatPct: 21, meterPerDay: 0, socialBonusPerDay: 0 };
  const offers = [...data.electricity.single, ...data.electricity.periods].filter((o) => !o.prices.approx);
  assert.ok(offers.length > 0);
  for (const o of offers) {
    const b = billFor({ power: o.prices.power, energy: o.prices.energy }, usage, taxes);
    const meterAndFixed = o.annual - b.total;
    assert.ok(meterAndFixed > -1 && meterAndFixed < 60, `${o.name}: ${o.annual} vs ${b.total.toFixed(2)}`);
  }
});
