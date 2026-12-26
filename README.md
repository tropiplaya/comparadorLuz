# comparadorLuz

Comparador de tarifas de luz (2.0TD, 3 periodos) y gas (RL.2) para pequeño consumidor, en español y chino (`?lang=zh`).

- **Tu tarifa actual**: introduce tu potencia, consumo por periodo, días y los precios de tu contrato; calcula tu factura con impuestos (impuesto eléctrico, alquiler de contador, bono social e IVA) y cuánto ahorrarías con cada oferta. Se guarda en el navegador.
- **Ofertas de la semana**: PVPC, ofertas de precio único y de 3 periodos, y gas con la TUR. Se muestran las grandes compañías (Iberdrola, Endesa, Naturgy, Repsol, TotalEnergies) y las 5 ofertas más baratas de cualquier compañía.
- **Fuente**: API pública del [comparador de la CNMC](https://comparador.cnmc.gob.es/), código postal 28001. Los precios unitarios se deducen variando el consumo en las consultas; las ofertas que no encajan con precios fijos se marcan como aproximadas.

- **Ofertas en texto** (`ofertas.html`): las mismas ofertas en HTML sin JavaScript, con resumen, preguntas frecuentes y JSON-LD, para buscadores y asistentes de IA. Se genera con `sitemap.xml` y `llms.txt` desde `data/offers.json` (`npm run render-static`).
- **API y MCP**: diseño en [`docs/api-design.md`](docs/api-design.md), sin implementar.

## Actualización automática

El workflow `.github/workflows/update-offers.yml` se ejecuta cada lunes a las 06:00 UTC (y a mano desde la pestaña Actions), regenera `data/offers.json` y las páginas estáticas, pasa los tests y sube el fichero si ha cambiado.

## Desarrollo

```
npm test
npm run update-offers
python3 -m http.server
```
