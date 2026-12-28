// Gives the site its next release number: npm run release. Browsers then fetch every changed file again.
import fs from 'node:fs';
const page = new URL('../index.html', import.meta.url), html = fs.readFileSync(page, 'utf8');
const next = Math.max(...[...html.matchAll(/\?v=(\d+)/g)].map(m => Number(m[1]))) + 1;
fs.writeFileSync(page, html.replace(/\?v=\d+/g, '?v=' + next));
console.log('v' + next);
