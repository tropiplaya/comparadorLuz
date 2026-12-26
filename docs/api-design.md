# Diseño: API y servidor MCP del comparador

Estado: propuesta, sin implementar. Fecha: 26-dic-2026.

## Objetivo

Que cualquier asistente de IA, script o app de terceros pueda pedir "¿cuál es la tarifa más barata para este consumo?" y recibir una respuesta **exacta, fechada y con fuente**, calculada con el mismo motor que la web. Y que esa respuesta lleve, cuando exista, el enlace de contratación con atribución.

Principios:

1. **Una sola fuente de verdad para el cálculo.** La API importa `calc.js` tal cual; no se reescribe la lógica.
2. **El LLM no calcula, extrae.** La lectura de facturas (foto o PDF) la hace la IA del usuario, que llama a la API con números. La API nunca recibe imágenes ni datos personales.
3. **Respuestas para máquinas.** JSON compacto, determinista, con unidades explícitas y sin texto de relleno.
4. **Neutralidad verificable.** El orden depende solo del coste. La comisión, si la hay, va marcada y nunca altera el ranking.

## Arquitectura

```
GitHub Actions (lunes 06:00 UTC)
  └─ scripts/update-offers.mjs → data/offers.json → GitHub Pages (web estática, sin cambios)

Cloudflare Worker  comparador-luz-api
  ├─ GET  /v1/...        API REST (lee offers.json de Pages, caché 1 h)
  ├─ POST /mcp           servidor MCP remoto (Streamable HTTP)
  ├─ GET  /openapi.json
  └─ importa calc.js     mismo motor que la web
```

- **Por qué un Worker y no GitHub Pages:** Pages solo sirve ficheros estáticos; el cálculo personalizado necesita ejecutar código. El plan gratuito de Workers da 100.000 peticiones al día, que sobra.
- **Datos:** el Worker hace `fetch` de `https://tropiplaya.github.io/comparadorLuz/data/offers.json` con `cf.cacheTtl = 3600`. Sin base de datos. Si Pages falla, sirve la última copia en caché y lo indica con `stale: true`.
- **Despliegue:** `wrangler deploy` desde jm (mismo camino que las webs de Pages). Dominio inicial `comparador-luz-api.<cuenta>.workers.dev`; ver "Dominio" al final.
- **Código:** carpeta `api/` en este repo, con `wrangler.toml`, `src/index.js` (router), `src/mcp.js` y tests con `node --test` que reutilizan `data/offers.json`.

## API REST

Base: `/v1`. Todas las respuestas son JSON UTF-8, con CORS abierto (`Access-Control-Allow-Origin: *`) y un sobre común:

```json
{
  "data": { },
  "meta": {
    "updatedAt": "2026-12-19T18:31:15.556Z",
    "source": "CNMC comparador de ofertas (comparador.cnmc.gob.es)",
    "postalCode": "28001",
    "stale": false,
    "disclaimer": "Precios unitarios deducidos de los importes de la CNMC. Comprobar condiciones en la web de cada compañía."
  }
}
```

### `GET /v1/offers`

Catálogo de la semana.

| Parámetro | Valores | Por defecto |
|---|---|---|
| `kind` | `electricity`, `gas` | `electricity` |
| `structure` | `single`, `periods`, `all` (solo luz) | `all` |
| `include_approx` | `true`, `false` | `false` |

Cada oferta: `id`, `company`, `companyShort`, `name`, `structure`, `annualEstimate` (para el perfil tipo de la CNMC), `prices` (`powerEurKwDay[2]`, `energyEurKwh[3]` o `fixedEurYear` + `energyEurKwh` en gas), `permanence`, `extras`, `green`, `approx`, `contract`.

### `POST /v1/compare/electricity`

El endpoint principal.

Petición:

```json
{
  "powerKw": [4.5, 4.5],
  "energyKwh": [181, 139, 171],
  "days": 30,
  "current": { "name": "Mi tarifa", "powerEurKwDay": [0.102509, 0.042668], "energyEurKwh": [0.116545, 0.116545, 0.116545] },
  "taxes": { "ieePct": 5.11269632, "vatPct": 21, "meterEurDay": 0.02663, "socialBonusEurDay": 0 },
  "limit": 5,
  "include_approx": false
}
```

- Obligatorios: `powerKw`, `energyKwh`, `days`.
- `energyKwh` admite también un número (consumo total) con `split: "default"`, y entonces se reparte con el perfil de la CNMC (37/28/35 %). La respuesta lo indica en `assumptions`.
- `current` y `taxes` son opcionales. Sin `current`, no hay `savings`; sin `taxes`, se usan los valores por defecto de `calc.js`.

Respuesta (cifras reales con el estado por defecto de la web y los datos del 19-dic-2026):

```json
{
  "data": {
    "period": { "days": 30 },
    "current": { "total": 98.67, "breakdown": { "power": 19.6, "energy": 57.22, "socialBonus": 0, "iee": 3.93, "meter": 0.8, "vat": 17.13 } },
    "results": [
      {
        "rank": 1,
        "offer": { "id": 7212, "companyShort": "Eni Plenitude Iberia", "name": "Tarifa Fácil Plus 36 Meses", "structure": "single" },
        "bill": { "total": 95.79, "breakdown": { "power": 30.37, "energy": 44.18, "socialBonus": 0, "iee": 3.81, "meter": 0.8, "vat": 16.62 } },
        "savings": { "period": 2.88, "yearly": 35.09 },
        "conditions": { "permanence": false, "green": true, "approx": false },
        "contract": { "url": "https://…", "sponsored": false }
      }
    ],
    "pvpc": { "bill": { "total": 156.68 }, "savings": { "yearly": -705.79 } },
    "assumptions": []
  },
  "meta": { }
}
```

### `GET /v1/compare/electricity`

Misma operación por query string (`?kw=4.5,4.5&kwh=181,139,171&days=30`), para agentes y herramientas que solo hacen GET. Mismo formato de respuesta.

### `POST /v1/compare/gas`

Petición `{ "kwhYear": 8000, "limit": 5 }`. Devuelve ofertas y TUR ordenadas por coste anual (`gasBillFor` de `calc.js`), con `tariffWarning` si el consumo cae fuera de RL.2 (5.000-15.000 kWh).

### `GET /v1/pvpc`

PVPC de la semana: precios por periodo, coste anual estimado y fecha. Pensado para "¿cuánto está el PVPC?".

### Utilidades

- `GET /openapi.json`: especificación OpenAPI 3.1 generada a mano, enlazada desde `llms.txt` y desde la web.
- `GET /health`: `{ "ok": true, "updatedAt": "…", "ageHours": 170 }`. Si `ageHours > 192` (el workflow semanal falló), responde 503.

### Errores

`400` con `{ "error": { "code": "invalid_input", "message": "energyKwh must have 3 numbers >= 0", "field": "energyKwh" } }`. Los mensajes van en inglés y son concretos, porque los lee un agente que corrige y reintenta. Códigos: `invalid_input`, `rate_limited` (429, con `Retry-After`), `data_unavailable` (503).

### Validación

Reutilizar `sanitizeState` de `calc.js` no basta (rellena con valores por defecto en silencio). La API **rechaza** la entrada inválida: rangos `powerKw` 0,1-15, `energyKwh` 0-20.000 por periodo, `days` 1-400; arrays de longitud exacta. Mejor un 400 claro que un cálculo sobre datos inventados.

## Servidor MCP

Remoto, por Streamable HTTP en `/mcp`, sin estado. Se implementa con el SDK oficial de MCP para TypeScript sobre Workers (Cloudflare tiene plantilla para servidores MCP remotos). Sin autenticación en la fase 1.

Tres herramientas. El nombre y la descripción son lo que el modelo lee para decidir si llamarlas, así que van en inglés, concretas y con unidades:

| Herramienta | Descripción (la que ve el modelo) | Llama a |
|---|---|---|
| `compare_electricity_tariffs` | Rank this week's Spanish household electricity offers (2.0TD, CNMC data) by the bill they would produce for the given contracted power (kW, P1/P2) and consumption (kWh, P1/P2/P3). Optionally compares against the user's current prices and returns savings. Use it after reading the numbers from the user's bill. | `POST /v1/compare/electricity` |
| `compare_gas_tariffs` | Rank this week's Spanish household natural gas offers (RL.2) and the regulated TUR by yearly cost for the given annual consumption in kWh. | `POST /v1/compare/gas` |
| `get_weekly_offers` | List this week's electricity or gas offers in Spain with unit prices, permanence and green energy flags, from the official CNMC comparator. | `GET /v1/offers` |

- **Esquemas de entrada** en JSON Schema con `description` por campo, incluida una pista de dónde sale el dato en la factura ("Potencia contratada P1, in kW, shown as 'Potencia punta' on the bill").
- **Salida:** `structuredContent` con el mismo JSON de la API, más un bloque de texto corto en español con las 3 primeras posiciones, para clientes que solo muestran texto.
- **Anotaciones:** `readOnlyHint: true`, `openWorldHint: false`. No hay ninguna herramienta que escriba ni contrate.
- **Sin `extract_bill`:** la lectura de la factura la hace el asistente del usuario. Así no tocamos imágenes ni datos personales, y no hay coste de modelo en nuestro lado.

## Monetización

En orden de implantación. Ninguna altera el ranking.

1. **Enlace de contratación con atribución** (`contract.url`). Cada oferta lleva la URL de contratación de la compañía; si hay acuerdo de afiliación, con el código de referido y `sponsored: true`. El agente muestra el enlace y la comisión llega igual que en la web. Requiere apuntarse a los programas de afiliación de las comercializadoras o a una red de afiliación. Mientras no haya acuerdos, la URL es la pública y `sponsored: false`.
2. **Claves de API con cuota** (fase 3, solo si hay uso real). Anónimo: 60 peticiones/hora por IP (rate limiting de Workers). Con clave gratuita: 10.000/mes. De pago: facturación por uso con Stripe. La clave va en `Authorization: Bearer`, guardada en KV.
3. **Licencia B2B** del motor o de los datos limpios (apps de ahorro, administradores de fincas, gestorías). Es venta directa, fuera del alcance técnico.
4. **Micropago por llamada para agentes** (x402 y protocolos de comercio agéntico). Seguirlo, no construirlo todavía: poca adopción real.

Transparencia obligatoria: `meta.disclaimer` y, si hay afiliación, una línea fija en la respuesta ("Algunos enlaces generan comisión; el orden depende solo del coste"). Las políticas de los directorios de apps y conectores lo exigen, y es la base de la confianza.

## Descubrimiento

- **Registro oficial de MCP** (`server.json` con nombre, URL remota y descripción).
- **Directorio de conectores de Claude** y **apps de ChatGPT** (Apps SDK sobre MCP): revisar requisitos de cada uno en el momento de publicar, cambian a menudo.
- `llms.txt` y la web enlazan `openapi.json` y la URL del MCP.
- README con un ejemplo de `curl` y la configuración del conector en tres líneas.

## Fases

| Fase | Contenido | Hecho cuando |
|---|---|---|
| 1 | Worker con `/v1/offers`, `/v1/compare/*`, `/v1/pvpc`, `/health`, `openapi.json` | Tests verdes con `data/offers.json`; `curl` real contra `workers.dev` devuelve el mismo total que la web para el estado por defecto |
| 2 | `/mcp` con las tres herramientas | Conectado en Claude como conector personalizado, la pregunta "compara mi tarifa: 4,5 kW, 181/139/171 kWh, 30 días" llama a la herramienta y devuelve el ranking |
| 3 | Rate limiting, claves y `contract.url` con afiliación | Solo si hay uso medible en los registros del Worker |

## Riesgos

- **API no documentada de la CNMC:** si cambia, falla el workflow semanal y `/health` lo detecta (503). La reutilización de datos públicos exige citar la fuente, y eso ya va en `meta.source`. Revisar el aviso legal del comparador de la CNMC antes de cobrar por la API.
- **Precios deducidos:** siempre exponer `approx` y no ocultarlo en el ranking por defecto.
- **Dependencia de plataforma:** los directorios de IA controlan la distribución. La API REST abierta y la web propia son la cobertura.

## Dominio

GitHub Pages y `workers.dev` se indexan con normalidad, pero un dominio propio (unos 10 €/año) permite servir `robots.txt`, `sitemap.xml` y `llms.txt` en la raíz, verificar la propiedad por DNS en Search Console y Bing, y tener API y web bajo la misma marca (`comparador.example/` y `api.comparador.example/`). Recomendable antes de la fase 2.
