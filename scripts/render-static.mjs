import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { OFFERS_PATH, renderLlmsTxt, renderOffersPage, renderSitemap } from '../seo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(await readFile(join(root, 'data/offers.json'), 'utf8'));

await writeFile(join(root, OFFERS_PATH), renderOffersPage(data));
await writeFile(join(root, 'sitemap.xml'), renderSitemap(data));
await writeFile(join(root, 'llms.txt'), renderLlmsTxt(data));
console.log(`Rendered ${OFFERS_PATH}, sitemap.xml and llms.txt for ${data.updatedAt}`);
