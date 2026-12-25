// Abre o aplicativo de verdade: primeiro acesso, cadastro, rascunho, finalização, trava e adendo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const executablePath = createRequire(import.meta.url)('electron');
const shots = process.env.E2E_SHOTS;

async function open(dir) {
  const app = await _electron.launch({ executablePath, args: ['-r', path.join(root, 'e2e/legacy-pre.cjs'), '--no-sandbox', '--password-store=basic', `--user-data-dir=${dir}`, root] });
  const page = await app.firstWindow();
  const dialogs = [], errors = [];
  page.on('dialog', d => { dialogs.push(d.message()); d.accept().catch(() => {}); });
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForFunction(() => window.DB?.isReady?.() && document.querySelector('.menu-item[data-navigation-bound]'));
  await page.waitForTimeout(700);
  const shot = name => shots && page.screenshot({ path: path.join(shots, `legacy-${name}.png`) });
  const login = async (user, pass) => { await page.fill('#login-user', user); await page.fill('#login-pass', pass); await page.click('#login-screen button[data-login-field]'); };
  return { app, page, dialogs, errors, shot, login };
}

test('aplicativo atual: do primeiro acesso ao adendo', { timeout: 180_000 }, async () => {
  const dir = process.env.E2E_LEGACY_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'plennus-e2e-'));
  let s = await open(dir);
  try {
    assert.deepEqual(s.dialogs, [], 'a abertura não pode mostrar erro');
    await s.page.waitForSelector('#first-access'); await s.shot('01-primeiro-acesso');
    assert.equal(await s.page.isVisible('#login-user'), false);
    await s.page.fill('#fa-clinica', 'Clínica Teste'); await s.page.fill('#fa-nome', 'Marina Dona'); await s.page.fill('#fa-usuario', 'marina');
    await s.page.fill('#fa-senha', 'curta'); await s.page.fill('#fa-confirma', 'curta'); await s.page.click('#fa-criar');
    assert.match(await s.page.textContent('#fa-erro'), /10 caracteres/);
    await s.page.fill('#fa-senha', 'senha-segura-1'); await s.page.fill('#fa-confirma', 'senha-segura-1'); await s.page.click('#fa-criar');
    await s.page.waitForSelector('#app-screen', { state: 'visible' }); await s.shot('02-dashboard');
    // Todas as telas do administrador abrem sem erro.
    for (const id of await s.page.$$eval('.menu-item[data-page]', els => els.filter(e => e.offsetParent).map(e => e.dataset.page))) {
      await s.page.evaluate(p => window.navegar(p), id); await s.page.waitForTimeout(150); await s.shot(`admin-${id}`);
    }
    await s.page.evaluate(async () => {
      DB.run("INSERT INTO profissionais (nome,profissao,tipo_conselho,crm) VALUES ('Dra. Ana','Médico(a)','CRM','123')");
      DB.run("UPDATE profissionais SET uid=lower(hex(randomblob(16))) WHERE uid IS NULL");
      const id = DB.query('SELECT id FROM profissionais')[0].id;
      DB.run("INSERT INTO usuarios (nome,usuario,senha,nivel,profissional_id) VALUES ('Dra. Ana','ana',?,'medico',?)", [await hashPassword('senha-da-ana-1'), id]);
      DB.run("INSERT INTO usuarios (nome,usuario,senha,nivel) VALUES ('Rita','rita',?,'recepcao')", [await hashPassword('123')]);
      DB.run("INSERT INTO pacientes (nome,cpf,uid) VALUES ('Paciente Fictício','52998224725','p1')");
      await DB.save();
    });
    assert.deepEqual(s.errors, []);
    await s.app.close();

    s = await open(dir);
    assert.equal(await s.page.$('#first-access'), null, 'o primeiro acesso só aparece uma vez');
    await s.login('ana', 'senha-da-ana-1'); await s.page.waitForSelector('#app-screen', { state: 'visible' });
    for (const id of await s.page.$$eval('.menu-item[data-page]', els => els.filter(e => e.offsetParent).map(e => e.dataset.page))) {
      await s.page.evaluate(p => window.navegar(p), id); await s.page.waitForTimeout(150); await s.shot(`prof-${id}`);
    }
    // Agendar grava numa transação: antes, o COMMIT falhava no aplicativo aberto.
    await s.page.evaluate(() => { window.navegar('agenda'); window.toggleFormAgendamento(); });
    await s.page.selectOption('#ag-paciente', '1'); await s.page.selectOption('#ag-profissional', { label: await s.page.$eval('#ag-profissional', el => [...el.options].find(o => o.value).textContent) });
    await s.page.fill('#ag-data', '10/03/2027'); await s.page.fill('#ag-hora', '09:00');
    await s.page.evaluate(() => window.agendarConsulta());
    assert.equal(s.dialogs.at(-1), 'Consulta agendada com sucesso!');
    assert.equal(await s.page.evaluate(() => DB.query("SELECT COUNT(*) c FROM agenda WHERE data='10/03/2027'")[0].c), 1);
    await s.page.evaluate(() => window.agendarConsulta());
    assert.match(s.dialogs.at(-1), /Conflito/);
    await s.page.evaluate(() => window.abrirProntuarioPaciente(1));
    await s.page.fill('#pep-subjetivo', 'Queixa fictícia'); await s.page.fill('#pep-plano', 'Plano inicial');
    await s.page.evaluate(() => window.salvarAtendimentoPep(false));
    await s.page.evaluate(() => window.novoAtendimentoPep());
    await s.page.click('text=Continuar rascunho', { timeout: 5000 });
    assert.equal(await s.page.inputValue('#pep-plano'), 'Plano inicial');
    await s.page.evaluate(() => window.finalizarAtendimentoPep());
    const blocked = await s.page.evaluate(() => { try { DB.run("UPDATE prontuario_atendimentos SET plano_conduta='alterado'"); return 'passou'; } catch (e) { return e.message; } });
    assert.match(blocked, /não pode ser alterado/);
    await s.page.click('text=Adendo'); await s.shot('03-adendo');
    await s.page.fill('#plennus-dialog-motivo', 'Informação esquecida'); await s.page.fill('#plennus-dialog-texto', 'Paciente relatou melhora.');
    await s.page.click('.plennus-dialog button[type=submit]');
    await s.page.waitForSelector('text=Paciente relatou melhora.'); await s.shot('04-prontuario');
    assert.deepEqual(s.errors, []);
    await s.page.evaluate(() => DB.save()); await s.app.close();

    // Conta antiga com a senha 123: a troca agora funciona, e a recepção não lê prontuário.
    s = await open(dir);
    await s.login('rita', '123'); await s.page.waitForSelector('.plennus-dialog');
    await s.page.fill('#plennus-dialog-nova', 'senha-da-rita-1'); await s.page.fill('#plennus-dialog-confirmacao', 'senha-da-rita-1');
    await s.page.click('.plennus-dialog button[type=submit]'); await s.page.waitForSelector('#app-screen', { state: 'visible' });
    const read = await s.page.evaluate(() => { try { return JSON.stringify(DB.query('SELECT * FROM prontuario_atendimentos')); } catch (e) { return e.message; } });
    assert.match(read, /não possui acesso a dados clínicos/);
    for (const id of await s.page.$$eval('.menu-item[data-page]', els => els.filter(e => e.offsetParent).map(e => e.dataset.page))) {
      await s.page.evaluate(p => window.navegar(p), id); await s.page.waitForTimeout(150);
    }
    assert.deepEqual(s.errors, []);
  } finally { await s.app.close().catch(() => {}); }
});

test('banco que não abre é preservado, nunca trocado por um vazio', { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plennus-e2e-'));
  const file = path.join(dir, 'plennus-clinic.db.enc');
  fs.writeFileSync(file, 'arquivo que não descriptografa');
  const app = await _electron.launch({ executablePath, args: ['-r', path.join(root, 'e2e/legacy-pre.cjs'), '--no-sandbox', '--password-store=basic', `--user-data-dir=${dir}`, root] });
  const page = await app.firstWindow(); const messages = [];
  page.on('dialog', d => { messages.push(d.message()); d.accept().catch(() => {}); });
  await page.waitForTimeout(4000); await app.close();
  assert.match(messages.join('\n'), /Não foi possível abrir o banco existente/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'arquivo que não descriptografa');
});
