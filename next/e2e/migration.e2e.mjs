/** O sistema antigo de verdade cria os dados; o novo abre na mesma pasta e traz tudo. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { _electron } from 'playwright-core';
import { shot } from './helpers.mjs';
import { tmp } from '../server/test/helpers.mjs';
const at = p => new URL(p, import.meta.url).pathname, require = createRequire(new URL('../../package.json', import.meta.url));
let electron; try { electron = require('electron'); } catch { /* instalado só na raiz */ }
test('migração a partir do aplicativo antigo', { skip: !electron && 'Electron não instalado', timeout: 240_000 }, async t => {
  const dir = tmp(), env = { ...process.env, E2E_LEGACY_DIR: dir }; delete env.NODE_TEST_CONTEXT;
  execFileSync(process.execPath, ['--test', '--test-name-pattern', 'aplicativo atual', at('../../e2e/legacy.e2e.mjs')], { env, stdio: 'pipe' });
  const app = await _electron.launch({ executablePath: electron, args: ['--no-sandbox', '-r', at('../../e2e/legacy-pre.cjs'), at('../desktop/main.cjs')], env: { ...process.env, PLENNUS_USER_DATA: dir } }); t.after(() => app.close().catch(() => {}));
  const p = await app.firstWindow(); p.setDefaultTimeout(15_000);
  await p.getByRole('button', { name: 'Trazer meus dados' }).click(); await p.getByRole('heading', { name: 'Dados trazidos' }).waitFor(); await shot(p, 'e2e-migracao');
  const text = await p.locator('form').innerText(); for (const x of ['Pacientes: 1 de 1', 'Registros clínicos: 1 de 1', 'Adendos: 1 de 1', 'Agendamentos: 1 de 1', 'Usuários: 3 de 3']) assert.ok(text.includes(x), `${x}\n${text}`);
  assert.ok(!/atenção/.test(text), text);
  await p.getByRole('button', { name: 'Continuar' }).click(); await p.getByLabel('Usuário').fill('ana'); await p.locator('input[type=password]').fill('senha-da-ana-1'); await p.getByRole('button', { name: 'Entrar' }).click(); await p.getByRole('heading', { name: 'Olá, Dra. Ana' }).waitFor();
  await p.getByRole('link', { name: 'Pacientes' }).first().click(); await p.getByText('Paciente Fictício').click(); await p.getByRole('button', { name: 'Ler' }).click(); await p.getByText('Queixa fictícia').waitFor(); await p.getByText('Paciente relatou melhora.').waitFor();
});
