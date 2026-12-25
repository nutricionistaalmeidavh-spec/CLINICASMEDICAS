/** Um dia de clínica pela tela, com dados fictícios. Precisa de `npm run build` antes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { browser, login, open, shot, sideways, start } from './helpers.mjs';
import { clock } from '../server/test/helpers.mjs';

const realToday = () => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; };
const pick = async (page, label, option) => { await page.getByRole('combobox', { name: label }).click(); await page.getByRole('option', { name: option }).click(); };

test('clínica nova: do primeiro acesso ao registro finalizado, sem dado pronto', async t => {
  const s = await start({ withSeed: false }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const p = await open(b, s.url, { errors });
  await p.getByLabel('Nome da clínica').fill('Clínica do Teste'); await p.getByLabel('Seu nome').fill('Dona Teste'); await p.getByLabel('Usuário').fill('dona');
  await p.locator('input[type=password]').nth(0).fill('senha-da-dona'); await p.locator('input[type=password]').nth(1).fill('senha-da-dona'); await p.getByRole('button', { name: 'Criar e entrar' }).click();
  await p.getByRole('tab', { name: 'Profissionais' }).click(); await p.getByRole('button', { name: 'Cadastrar profissional' }).click();
  await p.getByLabel('Nome', { exact: false }).first().fill('Dra. Nova'); await p.getByLabel('Número').fill('123'); await p.getByRole('button', { name: 'Salvar' }).click(); await p.getByText('Profissional salvo').waitFor();
  await p.getByRole('tab', { name: 'Usuários' }).click(); await p.getByRole('button', { name: 'Criar usuário' }).click();
  await pick(p, 'Perfil', 'Profissional'); await pick(p, /^Profissional/, 'Dra. Nova'); await p.getByRole('dialog').getByLabel(/^Usuário/).fill('nova'); await p.locator('input[type=password]').fill('provisoria-1'); await p.getByRole('button', { name: 'Criar', exact: true }).click(); await p.getByText('Usuário criado').waitFor();
  const d = await open(b, s.url, { errors });
  await d.getByLabel('Usuário').fill('nova'); await d.locator('input[type=password]').fill('provisoria-1'); await d.getByRole('button', { name: 'Entrar' }).click(); await d.getByRole('heading', { name: 'Crie sua senha' }).waitFor();
  for (const [i, v] of ['provisoria-1', 'senha-da-doutora', 'senha-da-doutora'].entries()) await d.locator('input[type=password]').nth(i).fill(v);
  await d.getByRole('button', { name: 'Salvar senha' }).click(); await d.getByRole('heading', { name: 'Olá, Dra. Nova' }).waitFor();
  // Cadastro rápido dentro da marcação.
  await d.getByRole('link', { name: 'Agenda' }).first().click(); await d.getByRole('button', { name: 'Marcar', exact: true }).click();
  await d.getByLabel('Paciente').fill('Paciente Zero'); await d.getByRole('option', { name: /Cadastrar/ }).click(); await d.getByRole('button', { name: 'Cadastrar', exact: true }).click();
  await d.getByLabel(/^Horário/).fill('10:00'); await d.getByRole('dialog').getByRole('button', { name: 'Marcar', exact: true }).click(); await d.getByText('Atendimento marcado').waitFor();
  await d.getByRole('button', { name: /10:00, Paciente Zero/ }).click(); await d.getByRole('button', { name: 'Chegou' }).click(); await d.getByRole('button', { name: 'Iniciar atendimento' }).click();
  await d.getByLabel('Queixa e história').fill('Texto fictício'); await d.getByText(/Rascunho salvo/).waitFor();
  await d.getByRole('button', { name: 'Finalizar' }).first().click(); await d.getByRole('dialog').getByRole('button', { name: 'Finalizar' }).click(); await d.getByText(/Finalizado em/).waitFor();
  assert.deepEqual(errors, []);
});

test('um dia de recepção e atendimento em dois computadores', async t => {
  const now = clock(realToday()), s = await start({ now }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const desk = await open(b, s.url, { errors }), ana = await open(b, s.url, { errors }); await login(desk, 'recepcao'); await login(ana, 'ana');
  // Marca com conflito e encaixa.
  await desk.goto(`${s.url}/#/agenda`); await desk.getByRole('button', { name: 'Marcar', exact: true }).click(); await desk.getByLabel('Paciente').fill('otavio'); await desk.getByRole('option', { name: /Otávio/ }).click();
  await pick(desk, /^Profissional/, 'Dra. Ana Demonstração'); await desk.getByLabel(/^Horário/).fill('09:30'); await desk.getByRole('dialog').getByRole('button', { name: 'Marcar', exact: true }).click();
  await desk.getByText('Este horário tem conflito').waitFor(); await shot(desk, 'e2e-conflito'); await desk.getByRole('button', { name: 'Encaixar mesmo assim' }).click(); await desk.getByRole('button', { name: /Otávio.*encaixe/ }).waitFor();
  // Arrasta e desfaz.
  const card = desk.getByRole('button', { name: /14:00, Rafael/ }); await card.evaluate(el => el.scrollIntoView({ block: 'center' })); let box = await card.boundingBox();
  await desk.mouse.move(box.x + 40, box.y + 10); await desk.mouse.down(); await desk.mouse.move(box.x + 42, box.y + 40, { steps: 4 }); await desk.mouse.move(box.x + 42, box.y + 10 + 60 * 1.55, { steps: 6 }); await shot(desk, 'e2e-arrastando'); await desk.mouse.up();
  await desk.getByRole('button', { name: /15:00, Rafael/ }).waitFor(); await desk.getByRole('button', { name: 'Desfazer' }).click(); await desk.getByRole('button', { name: /14:00, Rafael/ }).waitFor();
  // Série: pergunta o que mudar.
  const serie = desk.getByRole('button', { name: /10:00, Beatriz/ }); await serie.evaluate(el => el.scrollIntoView({ block: 'center' })); box = await serie.boundingBox();
  await desk.mouse.move(box.x + 40, box.y + 10); await desk.mouse.down(); await desk.mouse.move(box.x + 42, box.y + 40, { steps: 4 }); await desk.mouse.move(box.x + 42, box.y + 10 + 60 * 1.55, { steps: 6 }); await desk.mouse.up();
  await desk.getByRole('dialog').getByText('Este e os próximos').click(); await desk.getByRole('button', { name: 'Remarcar', exact: true }).click(); await desk.getByText('8 atendimentos remarcados').waitFor();
  // Chegada, chamada, atendimento e registro.
  await desk.getByRole('link', { name: 'Recepção' }).first().click(); const marina = desk.locator('[data-card]').filter({ hasText: 'Marina' }); await marina.getByRole('button', { name: 'Chegou' }).click();
  await desk.getByRole('region', { name: 'Na espera' }).getByText('Marina').waitFor(); await marina.getByRole('button', { name: 'Chamar' }).click(); await desk.getByRole('region', { name: /Chamados/ }).getByText('Marina').waitFor(); await shot(desk, 'e2e-recepcao');
  await ana.reload(); await ana.getByRole('button', { name: 'Atender' }).click(); await ana.getByText('Alergias:').waitFor();
  await ana.getByLabel('Queixa e história').fill('Texto fictício do dia'); await ana.getByLabel('Peso (kg)').fill('70,5'); await ana.getByLabel('Altura (m)').fill('1,70'); await ana.getByText('IMC: 24,4').waitFor(); await ana.getByText(/Rascunho salvo/).waitFor();
  await ana.reload(); assert.equal(await ana.getByLabel('Queixa e história').inputValue(), 'Texto fictício do dia', 'o rascunho sobrevive a fechar a tela');
  // Sai da tela logo depois de digitar: ainda assim salva.
  await ana.getByLabel('Conduta').fill('Escrito na última hora'); await ana.getByRole('button', { name: 'Ficha' }).click(); await ana.getByRole('button', { name: 'Continuar' }).click(); assert.equal(await ana.getByLabel('Conduta').inputValue(), 'Escrito na última hora');
  await ana.getByRole('button', { name: 'Finalizar' }).first().click(); await ana.getByRole('dialog').getByRole('button', { name: 'Finalizar' }).click(); await ana.getByText(/Finalizado em/).waitFor();
  await ana.getByRole('button', { name: 'Escrever adendo' }).click(); await ana.getByLabel('Motivo').fill('Correção'); await ana.getByLabel('Texto', { exact: true }).fill('Adendo fictício'); await ana.getByRole('button', { name: 'Registrar adendo' }).click(); await ana.getByText('Adendo fictício').waitFor(); await shot(ana, 'e2e-final');
  // Documento e anexo.
  await ana.getByRole('button', { name: 'Ficha' }).click(); await ana.getByRole('button', { name: 'Novo' }).click(); await ana.getByRole('menuitem', { name: 'Documento' }).click(); await pick(ana, 'Modelo', 'Declaração de comparecimento');
  await ana.waitForFunction(() => document.querySelector('[role=dialog] textarea')?.value.includes('Marina')); await ana.getByRole('button', { name: 'Emitir' }).click(); await ana.getByRole('link', { name: 'Abrir PDF' }).waitFor();
  await ana.getByRole('button', { name: 'Novo' }).click(); await ana.getByRole('menuitem', { name: 'Anexo' }).click(); await ana.locator('input[type=file]').setInputFiles({ name: 'exame.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 ficticio') }); await ana.getByRole('button', { name: 'Anexar', exact: true }).click(); await ana.getByText('exame.pdf').waitFor(); await shot(ana, 'e2e-ficha');
  // A recepção vê o atendimento, nunca o conteúdo.
  await desk.goto(`${s.url}/#/pacientes/${s.data.people[0].id}`); await desk.getByText('Atendido').first().waitFor(); assert.ok(!(await desk.content()).includes('Texto fictício')); assert.equal(await desk.getByText('exame.pdf').count(), 0);
  // Falta, com a regra de cobrança do profissional.
  now.set(new Date(realToday().getTime() + 6 * 3600_000)); await desk.goto(`${s.url}/#/agenda`); await desk.getByRole('button', { name: /14:00, Tiago/ }).click(); await desk.getByRole('button', { name: 'Faltou' }).click(); assert.equal(await desk.getByRole('checkbox', { name: /Cobrar/ }).isChecked(), true); await desk.getByRole('button', { name: 'Registrar falta' }).click(); await desk.getByText(/será cobrado/).waitFor();
  assert.deepEqual(errors, []);
});

test('celular pelo Wi-Fi: pareia, entra e grava junto com dois computadores', async t => {
  const s = await start({ now: clock(realToday()), addresses: () => ['127.0.0.1'] }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const admin = await open(b, s.url, { errors }); await login(admin, 'admin'); await admin.goto(`${s.url}/#/ajustes/aparelhos`); await admin.getByRole('switch').click({ force: true });
  await admin.getByRole('button', { name: 'Autorizar aparelho' }).click(); await admin.getByAltText(/Código QR/).waitFor(); await shot(admin, 'e2e-parear');
  const code = await admin.locator('text=/^[A-Z2-9]{8}$/').textContent(), { port } = await s.app.lanStatus(), base = `https://127.0.0.1:${port}`;
  const phone = await open(b, `${base}/#/parear/${code}`, { errors, mobile: true }), pc2 = await open(b, s.url, { errors });
  assert.equal(await phone.getByLabel(/^Código/).inputValue(), code); await phone.getByLabel(/^Nome do aparelho/).fill('Celular de teste'); await phone.getByRole('button', { name: 'Autorizar' }).click(); await login(phone, 'bruno'); await login(pc2, 'recepcao');
  await admin.keyboard.press('Escape'); await admin.getByText('Celular de teste').waitFor();
  const add = async (page, url, name) => { await page.goto(`${url}/#/pacientes`); await page.getByRole('button', { name: 'Cadastrar' }).click(); await page.getByLabel(/^Nome completo/).fill(name); await page.getByRole('button', { name: 'Salvar' }).click(); await page.getByRole('heading', { name }).waitFor(); };
  await Promise.all([add(admin, s.url, 'Vindo do PC Um'), add(pc2, s.url, 'Vindo do PC Dois'), add(phone, base, 'Vindo do Celular')]);
  assert.equal(s.app.ctx.db.prepare("SELECT COUNT(*) n FROM patient WHERE name LIKE 'Vindo do%'").get().n, 3);
  for (const r of ['dia', 'agenda', 'pacientes', 'ajustes/conta']) { await phone.goto(`${base}/#/${r}`); await phone.waitForTimeout(300); assert.equal(await sideways(phone), 0, `tela ${r} rola de lado no celular`); }
  await admin.goto(`${s.url}/#/ajustes/aparelhos`); await admin.getByRole('button', { name: 'Bloquear' }).click(); await admin.getByText('(bloqueado)').waitFor(); await phone.goto(`${base}/#/pacientes`); await phone.getByRole('heading', { name: 'Autorizar este aparelho' }).waitFor();
  assert.deepEqual(errors, []);
});

test('importação por planilha e ajustes abrem sem erro', async t => {
  const s = await start({ now: clock(realToday()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const p = await open(b, s.url, { errors }); await login(p, 'admin'); await p.goto(`${s.url}/#/pacientes`); await p.getByRole('button', { name: 'Importar' }).click();
  await p.locator('input[type=file]').setInputFiles({ name: 'lista.csv', mimeType: 'text/csv', buffer: Buffer.from('Nome;Nascimento\nImportada Um;01/02/1990\nSem Data;99/99/9999\n') });
  await p.getByText('Data de nascimento inválida').waitFor(); await p.getByRole('button', { name: 'Importar 1' }).click(); await p.getByText('Importada Um').waitFor();
  for (const r of ['clinica', 'equipe', 'usuarios', 'procedimentos', 'salas', 'modelos', 'aparelhos', 'backup', 'auditoria', 'conta']) { await p.goto(`${s.url}/#/ajustes/${r}`); await p.waitForTimeout(250); assert.equal(await p.getByText('Não foi possível carregar').count(), 0, r); assert.equal(await sideways(p), 0, r); }
  await p.goto(`${s.url}/#/ajustes/backup`); await p.locator('input[type=password]').nth(0).fill('senha-do-backup'); await p.locator('input[type=password]').nth(1).fill('senha-do-backup'); await p.getByRole('button', { name: 'Criar backup' }).click(); await p.getByRole('link', { name: 'Baixar' }).waitFor();
  assert.deepEqual(errors, []);
});

test('menu recolhe e lembra; vaga desmarcada chama quem está na fila; busca abre a ficha', async t => {
  const s = await start({ now: clock(realToday()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const p = await open(b, s.url, { errors }); await p.clock.setFixedTime(realToday()); await login(p, 'recepcao');
  await p.getByRole('button', { name: 'Recolher menu' }).click(); await p.getByRole('button', { name: 'Abrir menu' }).waitFor(); await p.reload(); await p.getByRole('button', { name: 'Abrir menu' }).waitFor(); await shot(p, 'e2e-recolhido');
  await p.getByRole('link', { name: 'Agenda' }).first().click(); await p.getByRole('button', { name: /14:00, Rafael/ }).click(); const panel = p.getByRole('region', { name: 'Atendimento escolhido' }); await panel.getByText('Rafael').waitFor();
  assert.equal(await p.getByRole('region', { name: 'Vaga na agenda' }).count(), 0);
  await panel.getByRole('button', { name: 'Desmarcar' }).click(); await p.getByLabel('Motivo').fill('Viagem'); await p.getByRole('dialog').getByRole('button', { name: 'Desmarcar' }).click();
  const gap = p.getByRole('region', { name: 'Vaga na agenda' }); await gap.getByText(/Otávio/).waitFor(); await shot(p, 'e2e-vaga'); await gap.getByRole('button', { name: 'Oferecer a vaga' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Marcar', exact: true }).click(); await p.getByRole('button', { name: /14:00, Otávio/ }).waitFor(); await gap.waitFor({ state: 'detached' });
  await p.getByRole('group', { name: 'Especialidade' }).getByRole('button', { name: /Fisio/ }).click(); assert.equal(await p.getByRole('button', { name: /14:00, Otávio/ }).count(), 0); await p.getByRole('button', { name: /09:00, Sônia/ }).waitFor();
  await p.getByRole('link', { name: 'Recepção' }).first().click(); await p.getByLabel('Buscar paciente').fill('beatriz'); await p.getByRole('option', { name: /Beatriz/ }).click(); await p.getByRole('heading', { name: 'Beatriz Ensaio Lima' }).waitFor();
  assert.deepEqual(errors, []);
});
