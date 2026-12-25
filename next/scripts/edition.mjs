/** Marca o instalador vendido pela ArtiSys: `node scripts/edition.mjs comercial`. Sem isso, a edição sai livre. */
import fs from 'node:fs';
const file = new URL('../edition-manifest.json', import.meta.url), kind = process.argv[2];
if (kind === 'comercial') { fs.writeFileSync(file, `${JSON.stringify({ edition: 'commercial', support: 'ArtiSys, WhatsApp (16) 98233-8805' })}\n`); console.log('Edição comercial: teste de 14 dias e licença pela Central.'); }
else { fs.rmSync(file, { force: true }); console.log('Edição livre.'); }
