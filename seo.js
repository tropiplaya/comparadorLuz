import { SOCIAL_DISCOUNT, shortCompany } from './calc.js';

export const SITE_URL = 'https://tropiplaya.github.io/comparadorLuz/';
export const OFFERS_PATH = 'ofertas.html';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const int = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: 'always' });
const price = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 4, maximumFractionDigits: 6 });

export function longDate(iso) {
  return new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
}

function isoDay(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}

export function rankOffers(list) {
  return [...(list ?? [])]
    .filter((o) => Number.isFinite(o?.annual))
    .sort((a, b) => Number(Boolean(a.prices?.approx)) - Number(Boolean(b.prices?.approx)) || a.annual - b.annual);
}

function firstExact(list) {
  return rankOffers(list).find((o) => !o.prices?.approx) ?? null;
}

function label(o) {
  return `${o.name.trim()} de ${shortCompany(o.company)}`;
}

function conditions(o) {
  return [
    o.permanence ? 'con permanencia' : 'sin permanencia',
    o.extras ? 'con servicios adicionales' : null,
    o.green ? 'energía verde' : null,
    o.prices?.approx ? 'precio aproximado' : null,
  ].filter(Boolean).join(', ');
}

export function summary(data) {
  const p = data.electricityProfile;
  const kwhYear = p.kwhYear.reduce((a, b) => a + b, 0);
  const single = firstExact(data.electricity.single);
  const periods = firstExact(data.electricity.periods);
  const pvpc = data.electricity.pvpc;
  const gas = firstExact(data.gas?.offers);
  const tur = data.gas?.tur;
  const best = [single, periods].filter(Boolean).sort((a, b) => a.annual - b.annual)[0] ?? null;
  return { p, kwhYear, single, periods, pvpc, gas, tur, best, date: longDate(data.updatedAt) };
}

export function faq(data) {
  const s = summary(data);
  const profile = `un hogar con ${s.p.kw[0].toLocaleString('es-ES')} kW de potencia y ${int.format(s.kwhYear)} kWh de consumo al año (tarifa ${s.p.tariff}, código postal ${data.postalCode})`;
  const items = [];
  if (s.single || s.periods) {
    const parts = [];
    if (s.single) parts.push(`la oferta de precio único más barata es ${label(s.single)}, con un coste estimado de ${eur.format(s.single.annual)} al año`);
    if (s.periods) parts.push(`con discriminación horaria en 3 periodos, la más barata es ${label(s.periods)}, con ${eur.format(s.periods.annual)} al año`);
    items.push({
      q: '¿Cuál es la tarifa de luz más barata esta semana?',
      a: `Según el comparador oficial de la CNMC a ${s.date}, para ${profile}, ${parts.join('; ')}.`,
    });
  }
  if (s.pvpc && s.best) {
    const diff = s.pvpc.annual - s.best.annual;
    const verdict = diff > 0
      ? `sale ${eur.format(diff)} al año más caro que la oferta más barata del mercado libre`
      : `sale ${eur.format(-diff)} al año más barato que la oferta más barata del mercado libre`;
    items.push({
      q: '¿Sale más barato el PVPC o el mercado libre?',
      a: `Esta semana el PVPC (tarifa regulada) cuesta ${eur.format(s.pvpc.annual)} al año para ${profile} y ${verdict}. El PVPC cambia cada hora con el mercado mayorista, así que la comparación varía de una semana a otra.`,
    });
  }
  if (s.gas && s.tur) {
    const diff = s.tur.annual - s.gas.annual;
    const verdict = diff < 0
      ? `La más barata es la tarifa regulada TUR, con ${eur.format(s.tur.annual)} al año: ${eur.format(-diff)} menos que la mejor oferta del mercado libre, ${label(s.gas)} (${eur.format(s.gas.annual)} al año).`
      : `La más barata es ${label(s.gas)}, del mercado libre, con ${eur.format(s.gas.annual)} al año: ${eur.format(diff)} menos que la tarifa regulada TUR (${eur.format(s.tur.annual)} al año).`;
    items.push({
      q: '¿Cuál es la tarifa de gas más barata esta semana?',
      a: `Para un consumo de ${int.format(data.gasProfile.kwhYear)} kWh al año (tarifa ${data.gasProfile.tariff}): ${verdict}`,
    });
  }
  const until = longDate(`${SOCIAL_DISCOUNT.validUntil}T12:00:00Z`);
  items.push({
    q: '¿Puedo tener el bono social con cualquier tarifa de luz?',
    a: `No. El bono social eléctrico solo se aplica con el PVPC, la tarifa regulada que venden las comercializadoras de referencia; si te cambias al mercado libre, lo pierdes. Hasta el ${until} descuenta un ${SOCIAL_DISCOUNT.pct.vulnerable.toLocaleString('es-ES')} % a los consumidores vulnerables y un ${SOCIAL_DISCOUNT.pct.severe.toLocaleString('es-ES')} % a los vulnerables severos, sobre toda la potencia y sobre la energía hasta un límite anual que depende del hogar. La calculadora permite activarlo en la tarjeta del PVPC.`,
  });
  items.push(
    {
      q: '¿Cada cuánto se actualizan estas ofertas?',
      a: 'Cada lunes se descargan de nuevo del comparador oficial de la CNMC. La fecha de la última actualización aparece arriba del todo.',
    },
    {
      q: '¿Cómo calculo el ahorro con mi consumo real?',
      a: `En la calculadora (${SITE_URL}) introduces tu potencia, el consumo de cada periodo y los precios de tu contrato, y ves tu factura con impuestos frente a cada oferta.`,
    },
  );
  return items;
}

function offerRows(list, kind) {
  const rows = rankOffers(list);
  if (!rows.length) return '<tr><td colspan="5" class="muted">No hay ofertas disponibles esta semana.</td></tr>';
  return rows.map((o, i) => {
    const power = kind === 'gas' ? `${eur.format(o.prices.fixedPerYear)}/año` : o.prices.power.map((v) => price.format(v)).join(' · ');
    const energy = kind === 'gas' ? price.format(o.prices.perKwh) : (o.prices.singlePrice ? [o.prices.energy[0]] : o.prices.energy).map((v) => price.format(v)).join(' · ');
    const mobile = kind === 'gas'
      ? `<div class="only-sm muted small-prices"><div>Fijo: ${power}</div><div>Energía: ${energy} €/kWh</div></div>`
      : `<div class="only-sm muted small-prices"><div>Potencia: ${power} €/kW·día</div><div>Energía: ${energy} €/kWh</div></div>`;
    return `<tr${i === 0 && !o.prices?.approx ? ' class="highlight"' : ''}><td class="offer"><div class="company">${esc(shortCompany(o.company))}</div><div class="offer-name">${esc(o.name.trim())}</div><div class="muted">${esc(conditions(o))}</div>${mobile}</td><td class="num"><span class="amount">${eur.format(o.annual)}</span></td><td class="num hide-sm">${power}</td><td class="num hide-sm">${energy}</td></tr>`;
  }).join('\n');
}

function table(caption, list, kind) {
  const head = kind === 'gas'
    ? '<th class="num hide-sm">Término fijo</th><th class="num hide-sm">Energía (€/kWh)</th>'
    : '<th class="num hide-sm">Potencia P1 · P2 (€/kW·día)</th><th class="num hide-sm">Energía (€/kWh)</th>';
  return `<h3>${esc(caption)}</h3>\n    <div class="scroll"><table class="offers"><thead><tr><th>Oferta</th><th class="num">Coste anual estimado</th>${head}</tr></thead><tbody>\n${offerRows(list, kind)}\n</tbody></table></div>`;
}

function jsonLd(data, items) {
  const graph = [
    {
      '@type': 'WebPage',
      '@id': `${SITE_URL}${OFFERS_PATH}`,
      url: `${SITE_URL}${OFFERS_PATH}`,
      name: `Tarifas de luz y gas más baratas, ${longDate(data.updatedAt)}`,
      inLanguage: 'es-ES',
      dateModified: data.updatedAt,
      isPartOf: { '@type': 'WebSite', name: 'Comparador de luz y gas', url: SITE_URL },
    },
    {
      '@type': 'Dataset',
      name: 'Ofertas semanales de luz y gas para pequeño consumidor en España',
      description: `Ofertas de electricidad (${data.electricityProfile.tariff}) y gas (${data.gasProfile.tariff}) del comparador de la CNMC con precios unitarios deducidos, código postal ${data.postalCode}.`,
      url: `${SITE_URL}${OFFERS_PATH}`,
      dateModified: data.updatedAt,
      temporalCoverage: isoDay(data.updatedAt),
      spatialCoverage: 'España',
      isBasedOn: 'https://comparador.cnmc.gob.es/',
      distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${SITE_URL}data/offers.json` }],
    },
    {
      '@type': 'FAQPage',
      mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
    },
  ];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replace(/</g, '\\u003c');
}

export function renderOffersPage(data) {
  const s = summary(data);
  const items = faq(data);
  const title = `Tarifas de luz y gas más baratas: ofertas del ${s.date}`;
  const description = s.best
    ? `Ofertas de luz y gas de la CNMC actualizadas el ${s.date}. La más barata: ${label(s.best)}, ${eur.format(s.best.annual)} al año. PVPC, precio único, 3 periodos y gas.`
    : `Ofertas de luz y gas de la CNMC actualizadas el ${s.date}: PVPC, precio único, 3 periodos y gas.`;
  const facts = [
    s.single ? `<li>Precio único más barato: <strong>${esc(label(s.single))}</strong>, ${eur.format(s.single.annual)} al año.</li>` : '',
    s.periods ? `<li>3 periodos más barato: <strong>${esc(label(s.periods))}</strong>, ${eur.format(s.periods.annual)} al año.</li>` : '',
    s.pvpc ? `<li>PVPC (regulada): <strong>${eur.format(s.pvpc.annual)}</strong> al año; energía ${s.pvpc.prices.energy.map((v) => price.format(v)).join(' · ')} €/kWh (P1 · P2 · P3).</li>` : '',
    s.gas ? `<li>Gas de mercado libre más barato: <strong>${esc(label(s.gas))}</strong>, ${eur.format(s.gas.annual)} al año.</li>` : '',
    s.tur ? `<li>Gas TUR (regulada): <strong>${eur.format(s.tur.annual)}</strong> al año.</li>` : '',
  ].filter(Boolean).join('\n      ');
  const url = `${SITE_URL}${OFFERS_PATH}`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:locale" content="es_ES">
  <meta property="article:modified_time" content="${esc(data.updatedAt)}">
  <link rel="icon" href="logo.png">
  <link rel="stylesheet" href="styles.css">
  <script type="application/ld+json">
${jsonLd(data, items)}
  </script>
</head>
<body>
<header class="top">
  <h1>Tarifas de luz y gas más baratas esta semana</h1>
  <p class="muted">Actualizado el <time datetime="${esc(data.updatedAt)}">${esc(s.date)}</time> con datos del comparador oficial de la CNMC. <a href="./">Calcula tu ahorro con tu factura</a>.</p>
</header>
<main>
  <section class="card">
    <h2>Resumen</h2>
    <p>Hogar tipo: ${esc(s.p.kw.map((v) => v.toLocaleString('es-ES')).join(' / '))} kW de potencia y ${int.format(s.kwhYear)} kWh al año (tarifa ${esc(s.p.tariff)}, código postal ${esc(data.postalCode)}). Gas: ${int.format(data.gasProfile.kwhYear)} kWh al año (tarifa ${esc(data.gasProfile.tariff)}).</p>
    <ul>
      ${facts}
    </ul>
  </section>
  <section class="card">
    <h2>Ofertas de luz</h2>
    ${table('Precio único, sin horarios', data.electricity.single, 'elec')}
    ${table('Tres periodos, con discriminación horaria (P1 punta · P2 llano · P3 valle)', data.electricity.periods, 'elec')}
  </section>
  <section class="card">
    <h2>Ofertas de gas</h2>
    ${table(`Tarifa ${data.gasProfile.tariff}`, data.gas?.offers, 'gas')}
  </section>
  <section class="card">
    <h2>Preguntas frecuentes</h2>
    ${items.map((f) => `<h3>${esc(f.q)}</h3>\n    <p>${esc(f.a)}</p>`).join('\n    ')}
  </section>
  <section class="card">
    <h2>Cómo se calcula</h2>
    <p>El coste anual es el que calcula la CNMC para el hogar tipo. Los precios unitarios se deducen de los importes que publica la CNMC al variar el consumo; las ofertas que no encajan con precios fijos se marcan como «precio aproximado». Se muestran las grandes compañías y las cinco ofertas más baratas de cualquier compañía. Los datos en bruto están en <a href="data/offers.json">data/offers.json</a>.</p>
  </section>
</main>
<footer class="muted">
  <p>Comprueba las condiciones en la web de cada compañía antes de contratar. Fuente: <a href="https://comparador.cnmc.gob.es/" rel="noopener">comparador de ofertas de la CNMC</a>.</p>
</footer>
</body>
</html>
`;
}

export function renderSitemap(data) {
  const day = isoDay(data.updatedAt);
  const urls = [SITE_URL, `${SITE_URL}${OFFERS_PATH}`];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc><lastmod>${day}</lastmod><changefreq>weekly</changefreq></url>`).join('\n')}
</urlset>
`;
}

export function renderLlmsTxt(data) {
  const s = summary(data);
  return `# Comparador de luz y gas

> Comparador gratuito de tarifas de luz (2.0TD) y gas (RL.2) para hogares en España. Las ofertas se descargan cada lunes del comparador oficial de la CNMC; los precios unitarios (€/kW·día y €/kWh) se deducen de sus importes. Última actualización: ${s.date}.

## Páginas

- [Ofertas de la semana](${SITE_URL}${OFFERS_PATH}): tablas en HTML sin JavaScript con PVPC, ofertas de precio único, de 3 periodos y gas, y preguntas frecuentes.
- [Calculadora](${SITE_URL}): factura con impuestos y ahorro frente a cada oferta a partir del consumo y los precios del usuario.

## Datos

- [offers.json](${SITE_URL}data/offers.json): todas las ofertas en JSON, con precios unitarios y coste anual estimado para el hogar tipo.
`;
}
