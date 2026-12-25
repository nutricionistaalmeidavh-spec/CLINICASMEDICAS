/** Abre a janela de verdade, com o servidor dentro do Electron. No Linux, use xvfb-run. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { shot } from './helpers.mjs';
import { tmp } from '../server/test/helpers.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
// DESKTOP_EXE testa o programa instalado de verdade (Windows). DESKTOP_APP testa o pacote app.asar com o Electron da raiz.
const exe = process.env.DESKTOP_EXE; let electron = exe; try { electron ??= require('electron'); } catch { /* instalado só na raiz */ }
const file = f => fileURLToPath(new URL(f, import.meta.url)), args = exe ? [] : ['--no-sandbox', '-r', file('../../e2e/legacy-pre.cjs'), process.env.DESKTOP_APP ?? file('../desktop/main.cjs')];
test('janela: primeiro acesso, chave protegida pelo sistema e dados de volta ao reabrir', { skip: !electron && 'Electron não instalado' }, async t => {
  const dir = tmp(), launch = () => _electron.launch({ executablePath: electron, args, env: { ...process.env, PLENNUS_USER_DATA: dir } });
  let app = await launch(); t.after(() => app.close().catch(() => {}));
  let p = await app.firstWindow(); p.setDefaultTimeout(15_000);
  await p.getByLabel('Nome da clínica').fill('Clínica na Janela'); await p.getByLabel('Seu nome').fill('Dona'); await p.getByLabel('Usuário').fill('dona');
  await p.locator('input[type=password]').nth(0).fill('senha-da-dona'); await p.locator('input[type=password]').nth(1).fill('senha-da-dona'); await p.getByRole('button', { name: 'Criar e entrar' }).click(); await p.getByRole('heading', { name: 'Ajustes' }).waitFor(); await shot(p, 'e2e-janela');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'next', 'vault.key'))).kind, 'os');
  assert.equal(await p.evaluate(() => typeof globalThis.require), 'undefined');
  await p.goto(`${new URL(p.url()).origin}/#/pacientes`); await p.getByRole('button', { name: 'Cadastrar' }).click(); await p.getByLabel(/^Nome completo/).fill('Paciente da Janela'); await p.getByRole('button', { name: 'Salvar' }).click(); await p.getByRole('heading', { name: 'Paciente da Janela' }).waitFor();
  await p.getByRole('tab', { name: 'Consentimentos' }).click(); await p.getByRole('button', { name: 'Registrar consentimento' }).click(); await p.getByRole('button', { name: 'Registrar', exact: true }).click();
  const [pdf] = await Promise.all([app.waitForEvent('window'), p.getByRole('link', { name: 'PDF para assinar' }).click()]); await pdf.waitForTimeout(2500); await shot(pdf, 'e2e-pdf');
  await app.close(); app = await launch(); p = await app.firstWindow(); p.setDefaultTimeout(15_000);
  await p.getByLabel('Usuário').fill('dona'); await p.locator('input[type=password]').fill('senha-da-dona'); await p.getByRole('button', { name: 'Entrar' }).click(); await p.getByRole('heading', { name: 'Olá, Dona' }).waitFor();
});
