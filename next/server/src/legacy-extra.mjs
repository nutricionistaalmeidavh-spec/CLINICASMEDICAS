/** Segunda parte da migração: financeiro, caixa, repasses, estoque, contatos, exames, odontograma, orçamentos e convênios. */
import { odontology } from '../../domain/legacy-rules.mjs';
import { normalize } from '../../domain/people.mjs';
import { brToIso } from '../../domain/time.mjs';
import { uid } from './db.mjs';
import { dateTime } from './legacy.mjs';

export const EXTRA = ['caixa', 'repasses', 'convenios', 'financeiro_categorias', 'financeiro_lancamentos', 'financeiro_caixa_links', 'financeiro_repasse_links', 'estoque_itens', 'estoque_movimentos', 'procedimento_estoque', 'crm_pacientes', 'crm_interacoes', 'crm_oportunidades',
  'exames_laboratoriais', 'exames_resultados', 'pendencias_clinicas', 'odontogramas', 'odontograma_condicoes', 'odontograma_elementos', 'odontograma_elemento_eventos', 'planos_tratamento', 'plano_tratamento_itens', 'orcamentos_odontologicos', 'orcamento_odontologico_itens'];
const cents = v => Math.max(0, Math.round((Number(v) || 0) * 100)), s = (v, max = 4000) => String(v ?? '').trim().slice(0, max), num = v => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const method = v => { const m = normalize(v); return /pix/.test(m) ? 'pix' : /dinheiro|especie/.test(m) ? 'cash' : /debito/.test(m) ? 'debit' : /credito|cartao/.test(m) ? 'credit' : /transf|ted|doc/.test(m) ? 'transfer' : /boleto/.test(m) ? 'boleto' : /convenio/.test(m) ? 'insurance' : 'other'; };
const group = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) ?? []), r]), new Map());

export function importExtra(ctx, { clinic, all, pro, pat, proc, appt, at, tick, fail }) {
  const { db, vault } = ctx, today = at.slice(0, 10), day = (...v) => v.map(x => brToIso(x)).find(Boolean) ?? today, run = (sql, ...a) => db.prepare(sql).run(...a);
  for (const c of clinic.all('convenios')) { run('INSERT INTO insurer(id,legacy_id,name,provider_code,phone,contact,active) VALUES (?,?,?,?,?,?,?)', uid(), c.id, s(c.nome, 120) || `Convênio ${c.id}`, s(c.codigo, 14), s(c.telefone, 40), s(c.contato, 120), c.ativo === 0 ? 0 : 1); tick('convenios', true); }

  /* Financeiro. Pagamento antigo entra como já repassado: o cálculo novo ignora o que tem legacy_key. */
  const cats = new Map(clinic.all('financeiro_categorias').map(c => [c.id, s(c.nome, 60)])), inCash = new Set(clinic.all('financeiro_caixa_links').map(l => l.caixa_id)), toPayout = new Map(clinic.all('financeiro_repasse_links').map(l => [l.financeiro_lancamento_id, l.repasse_id]));
  const pay = (key, charge, value, m, on, created) => run("INSERT INTO payment(id,legacy_key,charge_id,amount_cents,method,paid_on,created_by,created_at) VALUES (?,?,?,?,?,?,'legacy',?)", uid(), key, charge, value, method(m), on, created);
  const payouts = new Map();
  for (const r of clinic.all('repasses')) {
    const p = pro.get(r.profissional_id)?.id, v = cents(r.valor_repasse); if (!p || !v) { fail('repasses', r.id, p ? 'Sem valor' : 'Profissional não existe'); continue; }
    const id = uid(), off = /cancel/.test(normalize(r.status)); payouts.set(r.id, { id, name: r.profissional_id, v, paid: brToIso(r.data_pagamento) ?? (/pago/.test(normalize(r.status)) ? day(r.criado_em) : null), to: day(r.periodo_fim, r.criado_em), off, used: false });
    run("INSERT INTO payout(id,legacy_key,professional_id,date_from,date_to,base_cents,rate_bp,amount_cents,created_by,created_at,cancelled_at) VALUES (?,?,?,?,?,?,?,?,'legacy',?,?)", id, `repasse:${r.id}`, p, day(r.periodo_inicio, r.criado_em), day(r.periodo_fim, r.criado_em), cents(r.valor_bruto), Math.min(10000, cents(r.percentual)), v, dateTime(r.criado_em) ?? at, off ? at : null); tick('repasses', true);
  }
  const usedAppt = new Set();
  for (const f of clinic.all('financeiro_lancamentos')) {
    const v = cents(f.valor), due = day(f.vencimento_em, f.competencia, f.criado_em), created = dateTime(f.criado_em) ?? at, competence = brToIso(f.competencia) ?? (/^\d{4}-\d{2}$/.test(f.competencia ?? '') ? `${f.competencia}-01` : due), off = f.status === 'cancelado' ? [at, 'Cancelado no sistema antigo'] : [null, null], paid = f.status === 'pago' ? day(f.pago_em, f.vencimento_em, f.criado_em) : null, text = s(f.descricao, 160) || `Lançamento ${f.id}`;
    if (!v) { fail('financeiro_lancamentos', f.id, 'Sem valor'); continue; }
    if (f.tipo === 'receita') {
      const id = uid(), a = appt.get(f.agenda_id) ?? null, link = a && !usedAppt.has(a) && !off[0] ? a : null; if (link) usedAppt.add(link);
      run("INSERT INTO charge(id,legacy_key,patient_id,professional_id,appointment_id,description,amount_cents,due_date,competence,cancelled_at,cancel_reason,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'legacy',?)", id, `lancamento:${f.id}`, pat.get(f.paciente_id) ?? null, pro.get(f.profissional_id)?.id ?? null, link, text, v, due, competence, ...off, created);
      if (paid) pay(`lancamento:${f.id}`, id, v, f.forma_pagamento, paid, created);
    } else {
      const o = payouts.get(toPayout.get(f.id)); if (o) o.used = true;
      run("INSERT INTO expense(id,legacy_key,description,category,amount_cents,due_date,competence,paid_on,method,payout_id,cancelled_at,cancel_reason,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'legacy',?)", uid(), `lancamento:${f.id}`, text, o ? 'Repasse a profissionais' : cats.get(f.categoria_id) || 'Outras', v, due, competence, paid, paid ? method(f.forma_pagamento) : null, o?.id ?? null, ...off, created);
    }
    tick('financeiro_lancamentos', true);
  }
  for (const [key, o] of payouts) if (!o.used && !o.off) run("INSERT INTO expense(id,legacy_key,description,category,amount_cents,due_date,competence,paid_on,method,payout_id,created_by,created_at) VALUES (?,?,?,'Repasse a profissionais',?,?,?,?,?,?,'legacy',?)", uid(), `repasse:${key}`, `Repasse até ${o.to.split('-').reverse().join('/')}`, o.v, o.to, o.to, o.paid, o.paid ? 'other' : null, o.id, at);
  // O caixa antigo repetia o que já estava no financeiro. Só entra o que era avulso.
  for (const c of clinic.all('caixa')) {
    if (inCash.has(c.id)) { tick('caixa', true); continue; }
    const v = cents(Math.abs(c.valor)), on = day(c.data), created = dateTime(c.data) ?? at, text = s(c.descricao, 160) || 'Movimento do caixa antigo'; if (!v) { fail('caixa', c.id, 'Sem valor'); continue; }
    if (c.tipo === 'entrada') { const id = uid(); run("INSERT INTO charge(id,legacy_key,description,amount_cents,due_date,competence,created_by,created_at) VALUES (?,?,?,?,?,?,'legacy',?)", id, `caixa:${c.id}`, text, v, on, on, created); pay(`caixa:${c.id}`, id, v, c.forma_pagamento, on, created); }
    else run("INSERT INTO expense(id,legacy_key,description,category,amount_cents,due_date,competence,paid_on,method,created_by,created_at) VALUES (?,?,?,'Outras',?,?,?,?,?,'legacy',?)", uid(), `caixa:${c.id}`, text, v, on, on, on, method(c.forma_pagamento), created);
    tick('caixa', true);
  }

  /* Estoque: histórico inteiro, e um acerto se a soma não bater com o saldo que o antigo mostrava. */
  const items = new Map(), codes = new Set(), moves = group(clinic.all('estoque_movimentos'), 'item_id');
  for (const i of clinic.all('estoque_itens')) {
    const id = uid(); let code = s(i.codigo, 60); if (codes.has(code)) code = ''; if (code) codes.add(code); items.set(i.id, id);
    run('INSERT INTO stock_item(id,legacy_id,name,code,unit,min_milli,active) VALUES (?,?,?,?,?,?,?)', id, i.id, s(i.nome, 120) || `Item ${i.id}`, code, s(i.unidade, 12) || 'un', Math.max(0, Math.round((num(i.estoque_minimo) ?? 0) * 1000)), i.ativo === 0 ? 0 : 1);
    let sum = 0; for (const m of moves.get(i.id) ?? []) { const d = Math.round((num(m.delta) ?? 0) * 1000); sum += d; run("INSERT INTO stock_move(id,legacy_id,item_id,kind,delta_milli,lot,expires_on,reason,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,'legacy',?)", uid(), m.id, id, d > 0 ? 'in' : 'out', d, s(m.lote, 60), brToIso(m.validade), s(m.motivo, 160) || (d > 0 ? 'Entrada' : 'Saída'), dateTime(m.criado_em) ?? at); tick('estoque_movimentos', true); }
    const left = Math.round((num(i.estoque_atual) ?? 0) * 1000) - sum; if (left) run("INSERT INTO stock_move(id,item_id,kind,delta_milli,reason,created_by,created_at) VALUES (?,?,'adjust',?,'Saldo trazido do sistema antigo','legacy',?)", uid(), id, left, at); tick('estoque_itens', true);
  }
  for (const m of clinic.all('procedimento_estoque')) { const p = proc.get(m.procedimento_id)?.id, i = items.get(m.item_id), q = Math.round((num(m.quantidade) ?? 0) * 1000); if (m.ativo === 0) { tick('procedimento_estoque', true); continue; } if (!p || !i || q < 1) { fail('procedimento_estoque', m.id, 'Procedimento ou item não existe'); continue; } run('INSERT OR IGNORE INTO procedure_material VALUES (?,?,?)', p, i, q); tick('procedimento_estoque', true); }

  /* Contatos */
  const follow = (key, patient, kind, note, due, done, outcome, created) => run("INSERT INTO followup(id,legacy_key,patient_id,kind,note,due_on,done_at,outcome,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,'legacy',?)", uid(), key, patient, kind, note, due, done, outcome, created);
  for (const c of clinic.all('crm_pacientes')) { const p = pat.get(c.paciente_id); if (!p) { fail('crm_pacientes', c.id, 'Paciente não existe'); continue; } if (s(c.origem)) run("UPDATE patient SET how_found=? WHERE id=? AND how_found=''", s(c.origem, 80), p); const next = brToIso(c.proximo_contato_em); if (next) follow(`crm:${c.id}`, p, 'other', s(c.observacao, 300), next, null, '', at); tick('crm_pacientes', true); }
  for (const c of clinic.all('crm_interacoes')) { const p = pat.get(c.paciente_id), when = dateTime(c.criado_em) ?? at; if (!p) { fail('crm_interacoes', c.id, 'Paciente não existe'); continue; } follow(`interacao:${c.id}`, p, 'other', '', when.slice(0, 10), when, s([c.descricao, c.resultado].filter(Boolean).join('. '), 300) || s(c.tipo, 80), when); tick('crm_interacoes', true); }
  for (const c of clinic.all('crm_oportunidades')) { const p = pat.get(c.paciente_id), next = brToIso(c.proxima_acao_em), open = !/ganh|perd|fech|cancel/.test(normalize(c.etapa)); if (!p) { fail('crm_oportunidades', c.id, 'Paciente não existe'); continue; } const when = dateTime(c.criado_em) ?? at; follow(`oportunidade:${c.id}`, p, 'quote', s(c.titulo, 300), next ?? when.slice(0, 10), open && next ? null : when, open && next ? '' : `Oportunidade: ${s(c.titulo, 200)} (${s(c.etapa, 40)})`, when); tick('crm_oportunidades', true); }

  /* Parte clínica: cada profissional tem a sua cópia; a da clínica só entra se ninguém tiver. */
  const seen = new Set();
  for (const src of all) {
    const shared = src.uid === 'clinica', mine = src.own ? pro.get(src.own)?.id : null, fresh = key => { if (shared && seen.has(key)) return false; seen.add(key); return true; };
    const owner = p => { if (mine) return mine; const l = p ? db.prepare('SELECT professional_id p FROM patient_professional WHERE patient_id=?').all(p) : []; return l.length === 1 ? l[0].p : pro.size === 1 ? [...pro.values()][0].id : null; };
    const results = group(src.db.all('exames_resultados'), 'exame_id');
    for (const e of src.db.all('exames_laboratoriais')) {
      if (!fresh(`e:${e.id}:${e.paciente_id}:${e.criado_em}`)) continue; const p = pat.get(e.paciente_id), by = owner(p), l = (results.get(e.id) ?? []).map(r => ({ marker: s(r.marcador, 80) || 'Marcador', value: num(r.valor), text: [s(r.valor_texto, 200), s(r.referencia_texto, 90) && `ref.: ${s(r.referencia_texto, 90)}`].filter(Boolean).join(' '), unit: s(r.unidade, 20), min: num(r.referencia_min), max: num(r.referencia_max) }));
      if (!p || !by) { fail('exames_laboratoriais', `${src.uid}:${e.id}`, !p ? 'Paciente não existe' : 'Não dá para saber de qual profissional é'); continue; } const id = uid();
      run('INSERT INTO exam(id,legacy_key,patient_id,professional_id,collected_on,data_sealed,reviewed_at,created_at) VALUES (?,?,?,?,?,?,?,?)', id, `${src.uid}:${e.id}`, p, by, day(e.data_coleta, e.criado_em), vault.seal({ lab: s(e.laboratorio, 120), notes: s(e.observacao, 2000), results: l }, `exam:${id}`), /revisad|ok|conclu/.test(normalize(e.status_revisao)) ? dateTime(e.criado_em) ?? at : null, dateTime(e.criado_em) ?? at); tick('exames_laboratoriais', true); for (const _ of l) tick('exames_resultados', true);
    }
    for (const t of src.db.all('pendencias_clinicas')) {
      if (!fresh(`t:${t.id}:${t.paciente_id}:${t.criado_em}`)) continue; const p = pat.get(t.paciente_id), by = owner(p); if (!p || !by) { fail('pendencias_clinicas', `${src.uid}:${t.id}`, !p ? 'Paciente não existe' : 'Não dá para saber de qual profissional é'); continue; } const id = uid();
      run('INSERT INTO task(id,legacy_key,patient_id,professional_id,title_sealed,due_on,done_at,created_at) VALUES (?,?,?,?,?,?,?,?)', id, `${src.uid}:${t.id}`, p, by, vault.seal(s([t.titulo, t.descricao].filter(Boolean).join(': '), 200), `task:${id}`), brToIso(t.vencimento_em), /abert|pend/.test(normalize(t.status)) ? null : dateTime(t.resolvido_em) ?? at, dateTime(t.criado_em) ?? at); tick('pendencias_clinicas', true);
    }
    const chart = new Map(src.db.all('odontogramas').map(o => [o.id, o])), extra = new Map(src.db.all('odontograma_elementos').map(x => [x.id, x])), tooth = (n, el) => { const x = extra.get(el), fdi = Number(x?.dente_referencia_fdi ?? n); return odontology.isValidFdiTooth(fdi) ? `${fdi}${x ? `-SN${x.indice}` : ''}` : ''; };
    const mark = (key, o, t, condition, face, note, created, off) => { const p = pat.get(o?.paciente_id), by = owner(p), type = odontology.CONDITION_TYPES.includes(condition) ? condition : 'observacao'; if (!p || !by || !t) return !p ? 'Paciente não existe' : !t ? 'Dente inválido' : 'Não dá para saber de qual profissional é'; const id = uid(), surfaces = s(face).split(/[,;/ ]+/).filter(Boolean).flatMap(x => { try { return [odontology.normalizeSurface(x)]; } catch { return []; } }); run('INSERT INTO dental_mark(id,legacy_key,patient_id,professional_id,data_sealed,created_at,resolved_at,resolved_reason) VALUES (?,?,?,?,?,?,?,?)', id, key, p, by, vault.seal({ tooth: t, condition: type, surfaces, note: s([type !== condition && condition, note].filter(Boolean).join(': '), 500) }, `dental:${id}`), created, off, off ? 'Encerrado no sistema antigo' : null); return null; };
    for (const c of src.db.all('odontograma_condicoes')) { const o = chart.get(c.odontograma_id); if (!fresh(`o:${c.id}:${o?.paciente_id}:${c.criado_em}`)) continue; const why = mark(`${src.uid}:c${c.id}`, o, tooth(c.dente, c.elemento_dental_id), s(c.condicao, 60), c.face, s(c.observacao), dateTime(c.criado_em) ?? at, c.ativo === 0 ? dateTime(c.atualizado_em) ?? at : null); if (why) fail('odontograma_condicoes', `${src.uid}:${c.id}`, why); else tick('odontograma_condicoes', true); }
    for (const x of extra.values()) { const o = chart.get(x.odontograma_id); if (!fresh(`x:${x.external_id}`)) continue; const why = mark(`${src.uid}:x${x.id}`, o, tooth(0, x.id), 'observacao', '', `Dente extranumerário ${s(x.status, 20)}`, dateTime(x.criado_em) ?? at, x.ativo === 0 ? at : null); if (why) fail('odontograma_elementos', `${src.uid}:${x.id}`, why); else tick('odontograma_elementos', true); }
    for (const o of chart.values()) { if (s(o.observacao) && fresh(`g:${o.id}:${o.paciente_id}`)) { const p = pat.get(o.paciente_id), by = owner(p); if (p && by) { const id = uid(); run("INSERT INTO task(id,legacy_key,patient_id,professional_id,title_sealed,done_at,created_at) VALUES (?,?,?,?,?,?,?)", id, `${src.uid}:g${o.id}`, p, by, vault.seal(`Observação do odontograma antigo: ${s(o.observacao, 1000)}`, `task:${id}`), null, at); } } }

    /* Orçamento: a versão mais nova de cada plano. Não cria cobrança: o que foi cobrado já veio do financeiro. */
    const plans = src.db.all('planos_tratamento'), pItems = group(src.db.all('plano_tratamento_itens'), 'plano_id'), budgets = group(src.db.all('orcamentos_odontologicos'), 'plano_id'), bItems = group(src.db.all('orcamento_odontologico_itens'), 'orcamento_id');
    for (const q of plans) {
      if (!fresh(`q:${q.id}:${q.paciente_id}:${q.criado_em}`)) continue; const p = pat.get(q.paciente_id), by = pro.get(q.profissional_id)?.id ?? owner(p), versions = (budgets.get(q.id) ?? []).sort((a, b) => b.versao - a.versao), last = versions[0], planned = pItems.get(q.id) ?? [], byPlan = new Map(planned.map(i => [i.id, i]));
      if (!p || !by) { fail('planos_tratamento', `${src.uid}:${q.id}`, !p ? 'Paciente não existe' : 'Não dá para saber de qual profissional é'); continue; }
      const id = uid(), created = dateTime(q.criado_em) ?? at, rows = last ? (bItems.get(last.id) ?? []).map(i => ({ ...byPlan.get(i.plano_item_id), ...i, plan: byPlan.get(i.plano_item_id) })) : planned.map(i => ({ ...i, plan: i }));
      run("INSERT INTO quote(id,legacy_key,patient_id,professional_id,title,valid_until,notes,sent_at,cancelled_at,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,'legacy',?)", id, `${src.uid}:${q.id}`, p, by, s(q.titulo, 120) || 'Plano de tratamento', brToIso(last?.validade_em), s([q.observacao, last?.observacao].filter(Boolean).join('\n'), 2000), last && last.status !== 'rascunho' ? dateTime(last.enviado_em) ?? created : null, q.status === 'cancelado' || last?.status === 'cancelado' ? at : null, created);
      rows.forEach((i, n) => {
        const done = i.plan?.status === 'realizado', yes = done || i.status === 'aprovado' || (!last && ['aprovado', 'em_tratamento', 'concluido'].includes(q.status)), no = !yes && (i.status === 'recusado' || i.plan?.status === 'cancelado'), whole = Number.isInteger(num(i.quantidade)) && i.quantidade > 0 && i.quantidade < 1000, qty = whole ? i.quantidade : 1, unit = whole ? cents(i.valor_unitario) : cents((num(i.quantidade) ?? 1) * (num(i.valor_unitario) ?? 0)), t = tooth(i.dente, i.elemento_dental_id);
        run('INSERT INTO quote_item(id,quote_id,procedure_id,description,tooth,surface,qty,unit_cents,discount_cents,decision,decided_at,done_at,done_by,position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', uid(), id, proc.get(i.plan?.procedimento_id)?.id ?? null, s(i.descricao, 160) || 'Item', t, s(i.face, 60), qty, unit, Math.min(qty * unit, cents(i.desconto)), yes ? 'approved' : no ? 'refused' : 'pending', yes || no ? dateTime(i.decidido_em) ?? created : null, done ? dateTime(i.plan.realizado_em) ?? created : null, done ? 'legacy' : null, n);
        tick('plano_tratamento_itens', true);
      });
      tick('planos_tratamento', true); for (const _ of versions) tick('orcamentos_odontologicos', true);
    }
  }
}
