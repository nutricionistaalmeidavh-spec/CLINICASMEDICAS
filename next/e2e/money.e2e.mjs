/** Dinheiro e especialidades pela tela. Precisa de `npm run build` antes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { browser, login, open, shot, sideways, start } from './helpers.mjs';
import { clock } from '../server/test/helpers.mjs';
import { enrich } from '../demo/seed.mjs';
const nine = () => { const d = new Date(); d.setHours(9, 0, 0, 0); return d; };
const row = (p, text) => p.locator('.row').filter({ hasText: text });

test('caixa: abre, recebe em dinheiro com troco e por Pix, e fecha', async t => {
  const s = await start({ now: clock(nine()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const p = await open(b, s.url, { errors }); await login(p, 'recepcao'); await p.getByRole('link', { name: 'Caixa' }).first().click();
  await row(p, 'Marina').getByRole('button', { name: 'Receber antes' }).click(); const d = p.getByRole('dialog'); await d.getByRole('button', { name: 'Dinheiro' }).click(); await d.getByRole('button', { name: 'Confirmar recebimento' }).click();
  await d.getByText('O caixa está fechado').waitFor(); await d.getByLabel('Troco inicial').fill('100'); await d.getByRole('button', { name: 'Abrir caixa' }).click(); await d.getByLabel('Dinheiro entregue').fill('300'); await d.getByText('Troco: R$ 50,00').waitFor(); await d.getByRole('button', { name: 'Confirmar recebimento' }).click(); await d.getByRole('link', { name: 'Recibo' }).waitFor(); await p.keyboard.press('Escape');
  await row(p, 'Caio').getByRole('button', { name: 'Receber antes' }).click(); await d.getByLabel('Valor recebido').fill('100'); await d.getByRole('button', { name: 'Confirmar recebimento' }).click(); await d.getByText('Já recebido R$ 100,00 de R$ 250,00').waitFor(); await p.keyboard.press('Escape');
  await p.getByText('R$ 350,00', { exact: true }).first().waitFor(); await shot(p, 'e2e-caixa');
  await p.getByRole('button', { name: 'Fechar caixa' }).click(); await d.getByLabel('Dinheiro contado').fill('340'); await d.getByRole('button', { name: 'Fechar caixa' }).click(); await d.getByLabel('Por que há diferença?').fill('Moedas'); await d.getByRole('button', { name: 'Fechar caixa' }).click(); await p.getByText('Caixa fechado com diferença anotada').waitFor();
  assert.deepEqual(errors, []);
});
test('acesso da recepção ao financeiro: liga e desliga, e a ficha clínica continua fechada', async t => {
  const s = await start({ now: clock(nine()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); });
  const a = await open(b, s.url, { errors }), r = await open(b, s.url, { errors }); await login(a, 'admin'); await login(r, 'recepcao'); assert.equal(await r.getByRole('link', { name: 'Financeiro' }).count(), 0);
  await a.goto(`${s.url}/#/ajustes/acessos`); await a.getByRole('switch', { name: 'Despesas' }).click(); await a.getByText('Acesso alterado').waitFor(); await r.reload(); await r.getByRole('link', { name: 'Financeiro' }).first().click(); await r.getByRole('tab', { name: 'Despesas' }).waitFor(); assert.equal(await r.getByRole('tab', { name: 'Resultado' }).count(), 0);
  await a.getByRole('switch', { name: 'Liberar o financeiro inteiro' }).click(); await a.waitForFunction(() => document.querySelectorAll('input[role=switch]:checked, input[type=checkbox]:checked').length === 5); await r.reload(); await r.getByRole('tab', { name: 'Resultado' }).click(); await r.getByText('Seis meses').waitFor();
  await r.goto(`${s.url}/#/pacientes/${s.data.people[0].id}`); await r.getByRole('tab', { name: 'Pagamentos' }).waitFor(); assert.equal(await r.getByRole('tab', { name: 'Exames e medidas' }).count(), 0); assert.deepEqual(errors, []);
});
test('despesa, repasse e Receita Saúde pela tela da gestão', async t => {
  const s = await start({ now: clock(nine()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); }); await enrich(s.app, s.data);
  const p = await open(b, s.url, { errors }), d = p.getByRole('dialog'); await login(p, 'gestao'); await p.goto(`${s.url}/#/financeiro/despesas`); await p.getByRole('button', { name: 'Nova despesa' }).click(); await d.getByLabel('Descrição').fill('Conserto do ar'); await d.getByLabel('Valor').fill('350'); await d.getByRole('button', { name: 'Salvar' }).click();
  await row(p, 'Conserto do ar').getByRole('button', { name: 'Pagar' }).click(); await d.getByRole('button', { name: 'Marcar como paga' }).click(); await row(p, 'Conserto do ar').getByText('Pago', { exact: true }).waitFor();
  await p.getByRole('tab', { name: 'Repasses' }).click(); await p.getByRole('combobox', { name: 'Profissional' }).click(); await p.getByRole('option', { name: 'Bruno Exemplo' }).click(); await p.getByText(/Com 70%, o repasse é de/).waitFor(); await p.getByRole('button', { name: 'Fechar repasse' }).click(); await row(p, 'Bruno Exemplo').getByText('A pagar').waitFor();
  await p.getByRole('tab', { name: 'Receita Saúde' }).click(); await p.getByRole('combobox', { name: 'Profissional' }).click(); await p.getByRole('option', { name: /Édson/ }).click(); await p.getByRole('button', { name: 'Mês anterior' }).click(); const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Baixar arquivo' }).click()]); assert.match(file.suggestedFilename(), /^receita-saude-.*\.csv$/); await p.getByText('Arquivos baixados').waitFor(); assert.deepEqual(errors, []);
});
test('odontologia: marca o dente, monta o orçamento, aprova em parte e conclui um item', async t => {
  const s = await start({ now: clock(nine()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); }); await enrich(s.app, s.data);
  const p = await open(b, s.url, { errors }), d = p.getByRole('dialog'); await login(p, 'edson'); await p.goto(`${s.url}/#/pacientes/${s.data.people[5].id}`); await p.getByRole('tab', { name: 'Odontograma' }).click(); await p.locator('[data-tooth="24"]').click(); await d.getByLabel('Oclusal').check(); await d.getByRole('button', { name: 'Marcar' }).click(); await p.getByText('Dente 24: Cárie, oclusal').waitFor();
  await p.getByRole('button', { name: 'Montar orçamento' }).click(); assert.equal(await d.getByLabel('Dente').inputValue(), '24'); await d.getByLabel('Valor unitário').fill('280'); await d.getByRole('button', { name: 'Mais um item' }).click(); await d.getByLabel('Descrição').nth(1).fill('Limpeza'); await d.getByLabel('Valor unitário').nth(1).fill('150'); await d.getByText('Total: R$ 430,00').waitFor(); await d.getByRole('button', { name: 'Salvar' }).click();
  await p.getByRole('tab', { name: 'Pagamentos' }).click(); await p.getByRole('button', { name: /Plano de tratamento/ }).click(); await d.getByRole('button', { name: 'Paciente respondeu' }).click(); await d.getByLabel('Aprovar Limpeza').uncheck(); await d.getByRole('button', { name: 'Aprovar e cobrar' }).click(); await d.getByText('Aprovado em parte').waitFor(); await d.getByRole('button', { name: 'Marcar feito' }).click(); await d.getByText(/feito em/).waitFor(); assert.deepEqual(errors, []);
});
for (const mobile of [false, true]) test(`fisioterapia ${mobile ? 'no celular' : 'no computador'}: mapa, escala e tabela vão para o registro final`, async t => {
  const s = await start({ now: clock(nine()) }), b = await browser(), errors = []; t.after(async () => { await b.close(); await s.app.close(); }); await enrich(s.app, s.data);
  const p = await open(b, s.url, { errors, mobile }); await login(p, 'clara'); await p.goto(`${s.url}/#/pacientes/${s.data.people[9].id}`); await p.getByRole('button', { name: 'Novo' }).click(); await p.getByRole('menuitem', { name: 'Avaliação fisioterapêutica' }).click(); await p.getByLabel('Queixa principal e história').fill('Texto fictício'); const map = p.getByRole('img', { name: 'Frente' }), box = await map.boundingBox(); await map.click({ position: { x: box.width * .5, y: box.height * .08 } }); await p.getByText('1. Dor, cabeça').waitFor(); await p.getByRole('radio', { name: '7' }).click(); await p.getByLabel('Joelho: flexão, Direito').fill('95'); await p.getByText(/Rascunho salvo/).waitFor(); assert.equal(await sideways(p), 0);
  await p.getByRole('button', { name: 'Finalizar' }).first().click(); await p.getByRole('dialog').getByRole('button', { name: 'Finalizar' }).click(); await p.getByText(/Finalizado em/).waitFor(); await p.getByText('Joelho: flexão: direito 95').waitFor(); await p.getByText('1. Dor, cabeça').waitFor(); assert.deepEqual(errors, []);
});
