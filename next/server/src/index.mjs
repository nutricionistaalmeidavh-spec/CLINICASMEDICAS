/** Servidor sem janela: desenvolvimento, testes e demonstração. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './server.mjs';
const demo = process.argv.includes('--demo');
const dataDir = process.env.PLENNUS_DATA ?? (demo ? fs.mkdtempSync(path.join(os.tmpdir(), 'plennus-demo-')) : path.join(os.homedir(), '.plennus-next'));
const app = await createApp({ dataDir, demo });
if (demo) { const { enrich, seed } = await import('../../demo/seed.mjs'); await enrich(app, await seed(app)); }
console.log(`ArtiSys Clínica em ${await app.listen({ port: Number(process.env.PORT ?? 4870) })}`);
if (demo) console.log('Demonstração com dados fictícios. Usuários: admin, gestao, recepcao, ana, bruno, clara, edson. Senha: demonstracao');
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => void app.close().then(() => process.exit(0)));
