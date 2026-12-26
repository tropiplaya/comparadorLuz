import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { faq, rankOffers, renderLlmsTxt, renderOffersPage, renderSitemap, summary } from './seo.js';

const data = JSON.parse(readFileSync(new URL('./data/offers.json', import.meta.url), 'utf8'));

const offer = (over) => ({
  id: 1, company: 'ACME ENERGIA SL', name: 'Plan', type: 'TE', annual: 100,
  permanence: false, extras: false, green: false, big: false,
  prices: { approx: false, power: [0.1, 0.05], energy: [0.1, 0.1, 0.1], singlePrice: true },
  ...over,
});

test('ranks exact offers by annual cost before approximate ones', () => {
  const ranked = rankOffers([
    offer({ id: 1, annual: 300 }),
    offer({ id: 2, annual: 50, prices: { ...offer().prices, approx: true } }),
    offer({ id: 3, annual: 200 }),
  ]);
  assert.deepEqual(ranked.map((o) => o.id), [3, 1, 2]);
});

test('summary picks the cheapest exact offers from the real data', () => {
  const s = summary(data);
  const minExact = (list) => Math.min(...list.filter((o) => !o.prices.approx).map((o) => o.annual));
  assert.equal(s.single.annual, minExact(data.electricity.single));
  assert.equal(s.periods.annual, minExact(data.electricity.periods));
  assert.equal(s.best.annual, Math.min(s.single.annual, s.periods.annual));
});

test('offers page is crawlable without JavaScript', () => {
  const html = renderOffersPage(data);
  assert.ok(!/<script(?![^>]*application\/ld\+json)/.test(html));
  for (const o of data.electricity.single) assert.ok(html.includes(o.name.trim().replace(/&/g, '&amp;')));
  assert.match(html, /<link rel="canonical" href="https:\/\/tropiplaya\.github\.io\/comparadorLuz\/ofertas\.html">/);
});

test('JSON-LD is valid and matches the visible FAQ', () => {
  const html = renderOffersPage(data);
  const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1];
  const ld = JSON.parse(raw);
  const faqLd = ld['@graph'].find((n) => n['@type'] === 'FAQPage');
  const items = faq(data);
  assert.equal(faqLd.mainEntity.length, items.length);
  for (const f of items) assert.ok(html.includes(`<h3>${f.q}</h3>`));
  assert.equal(ld['@graph'].find((n) => n['@type'] === 'Dataset').dateModified, data.updatedAt);
});

test('escapes HTML coming from offer names', () => {
  const evil = structuredClone(data);
  evil.electricity.single = [offer({ name: '<img src=x onerror=alert(1)>' })];
  const html = renderOffersPage(evil);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
});

test('sitemap and llms.txt carry the update date', () => {
  const day = data.updatedAt.slice(0, 10);
  assert.equal(renderSitemap(data).match(new RegExp(`<lastmod>${day}</lastmod>`, 'g')).length, 2);
  assert.match(renderLlmsTxt(data), /^# Comparador de luz y gas/);
});
