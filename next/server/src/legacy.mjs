/**
 * Migração do Plennus Clinic antigo. Só lê: os arquivos originais ficam onde estão e ainda
 * ganham uma cópia em legacy-original/. O que esta versão ainda não usa é contado no relatório.
 * O banco antigo é aberto em memória, então nada decifrado passa pelo disco.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { PROFESSIONS, digits, normalize, searchText } from '../../domain/people.mjs';
import { cleanRecordData, template } from '../../domain/record-templates.mjs';
import { brToIso, toMinutes } from '../../domain/time.mjs';
import { atomic, audit, uid } from './db.mjs';
import { storeFile } from './records.mjs';
import { EXTRA, importExtra } from './legacy-extra.mjs';

const CLINIC = ['data/clinic/clinic.db.enc', 'plennus-clinic.db.enc'];
export const findLegacy = dir => dir ? CLINIC.map(f => path.join(dir, f)).find(f => fs.existsSync(f)) ?? null : null;
export const importReport = db => { const r = db.prepare('SELECT * FROM legacy_import WHERE id=1').get(); return r ? { importedAt: r.imported_at, ...JSON.parse(r.report_json) } : null; };

const MOVED = ['usuarios', 'profissionais', 'procedimentos', 'pacientes', 'agenda', 'grade_horarios', 'prontuario_atendimentos', 'prontuario_adendos', 'documentos_emitidos', 'documentos_templates', 'arquivos_clinicos', 'consentimentos', 'configuracoes', ...EXTRA];
const TECHNICAL = /^(sqlite_|schema_|data_isolation|audit_log|import_history)/;
const STATUS = { agendado: 'scheduled', confirmado: 'confirmed', espera: 'arrived', atendimento: 'in_service', em_atendimento: 'in_service', realizado: 'done', finalizado: 'done', faltou: 'no_show', cancelado: 'cancelled' };
const COLORS = ['teal', 'blue', 'grape', 'orange', 'green', 'pink', 'cyan', 'indigo'];
const cents = v => Math.max(0, Math.round((Number(v) || 0) * 100));
const s = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
/** Aceita "25/12/2026 14:30", "25/12/2026, 14:30:00" e ISO. */
export function dateTime(v) {
  const day = brToIso(v), t = /(\d{1,2}):(\d{2})/.exec(String(v ?? '').replace(/^\S+/, ''));
  return day && `${day} ${t ? `${t[1].padStart(2, '0')}:${t[2]}` : '00:00'}:00`;
}
function openLegacy(SQL, file, decrypt) {
  const bytes = JSON.parse(decrypt(fs.readFileSync(file))), db = new SQL.Database(Uint8Array.from(bytes));
  const rows = (sql, args = []) => { const st = db.prepare(sql), out = []; st.bind(args); while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
  const tables = rows("SELECT name FROM sqlite_master WHERE type='table'").map(r => r.name);
  return { all: t => tables.includes(t) ? rows(`SELECT * FROM "${t}"`) : [], tables, count: t => rows(`SELECT COUNT(*) n FROM "${t}"`)[0].n, close: () => db.close() };
}
function guessProfession(p) {
  const by = normalize(p.profissao), council = normalize(p.tipo_conselho).toUpperCase(), spec = normalize(p.especialidade);
  const exact = PROFESSIONS.find(x => normalize(x.label) === by);
  if (exact) return exact.id;
  // O sistema antigo gravava CRM para todo mundo: a especialidade vale mais que o conselho.
  for (const [re, id] of [[/odonto|dent/, 'odontologia'], [/psicol/, 'psicologia'], [/fisio/, 'fisioterapia'], [/fono/, 'fonoaudiologia'], [/nutric/, 'nutricao'], [/enferm/, 'enfermagem'], [/ocupacional/, 'terapia-ocupacional'], [/biomed/, 'biomedicina'], [/estetic/, 'estetica']]) if (re.test(spec)) return id;
  if (council && council !== 'CRM') return PROFESSIONS.find(x => x.council === council)?.id ?? 'outra';
  return s(p.crm) ? 'medicina' : 'outra';
}

/** decrypt recebe o arquivo cifrado e devolve o texto. No Windows é o safeStorage do Electron. */
export async function importLegacy(ctx, legacyDir, decrypt) {
  const file = findLegacy(legacyDir);
  if (!file) throw new Error('Não encontrei o banco do sistema antigo');
  if (importReport(ctx.db)) throw new Error('O banco antigo já foi migrado');
  if (ctx.db.prepare('SELECT (SELECT COUNT(*) FROM patient)+(SELECT COUNT(*) FROM operator_account) n').get().n) throw new Error('A migração só pode ser feita em um sistema vazio');

  // 1. Cópia de segurança dos originais, ainda cifrados como estavam.
  const copy = path.join(ctx.dataDir, 'legacy-original');
  if (!fs.existsSync(copy)) {
    const tmp = `${copy}.tmp`; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
    for (const f of ['plennus-clinic.db.enc', 'data', 'clinical-files']) if (fs.existsSync(path.join(legacyDir, f))) fs.cpSync(path.join(legacyDir, f), path.join(tmp, f), { recursive: true });
    fs.renameSync(tmp, copy);
  }

  const SQL = await initSqlJs(), clinic = openLegacy(SQL, file, decrypt), sources = [];
  const proRoot = path.join(legacyDir, 'data', 'professionals'), written = [];
  try {
    for (const name of fs.existsSync(proRoot) ? fs.readdirSync(proRoot).sort() : []) {
      const f = path.join(proRoot, name, 'clinical.db.enc');
      if (fs.existsSync(f)) sources.push({ uid: name, db: openLegacy(SQL, f, decrypt) });
    }
    return atomic(ctx.db, () => {
      const { db, vault } = ctx, at = ctx.stamp(), counts = {}, problems = [], waiting = {};
      const tick = (k, ok) => { counts[k] ??= { found: 0, migrated: 0 }; counts[k].found += 1; if (ok) counts[k].migrated += 1; };
      const fail = (k, id, message) => { tick(k, false); problems.push({ table: k, id, message }); };
      const pro = new Map(), pat = new Map(), proc = new Map(), appt = new Map();

      const cfg = Object.fromEntries(clinic.all('configuracoes').map(r => [r.chave, r.valor]));
      db.prepare('UPDATE settings SET data_json=? WHERE id=1').run(JSON.stringify({ clinicName: s(cfg.nome_clinica, 120), address: s(cfg.endereco_clinica, 200), city: s(cfg.cidade_clinica, 100), phone: s(cfg.telefone_clinica, 40), cnpj: s(cfg.cnpj_clinica, 20) }));

      /* Equipe */
      const grid = new Map(), step = new Map();
      for (const g of clinic.all('grade_horarios')) {
        const a = toMinutes(s(g.hora_inicio).slice(0, 5)), b = toMinutes(s(g.hora_fim).slice(0, 5));
        if (!Number.isInteger(g.dia_semana) || g.dia_semana < 0 || g.dia_semana > 6 || a === null || b === null || b <= a) { fail('grade_horarios', g.id, 'Horário inválido'); continue; }
        const h = grid.get(g.profissional_id) ?? {}; (h[(g.dia_semana + 1) % 7] ??= []).push({ start: a, end: b }); grid.set(g.profissional_id, h); // no antigo, 0 = segunda
        if (g.intervalo_minutos >= 5 && g.intervalo_minutos <= 480) step.set(g.profissional_id, g.intervalo_minutos);
        tick('grade_horarios', true);
      }
      for (const h of grid.values()) for (const d of Object.keys(h)) h[d] = h[d].sort((a, b) => a.start - b.start).reduce((l, p) => { const last = l.at(-1); if (last && p.start <= last.end) last.end = Math.max(last.end, p.end); else l.push({ ...p }); return l; }, []);
      clinic.all('profissionais').forEach((p, i) => {
        const id = uid(), prof = guessProfession(p); pro.set(p.id, { id, uid: p.uid, profession: prof });
        db.prepare('INSERT INTO professional(id,legacy_id,name,profession,specialty,council,registry,phone,color,default_minutes,payout_bp,hours_json,active,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, p.id, s(p.nome, 120) || `Profissional ${p.id}`, prof, s(p.especialidade, 200), s(PROFESSIONS.find(x => x.id === prof).council || (p.crm ? p.tipo_conselho : ''), 20), s(p.crm, 30), s(p.telefone, 30), COLORS[i % COLORS.length], step.get(p.id) ?? 30, Math.min(10000, cents(p.percentual_repasse)), JSON.stringify(grid.get(p.id) ?? {}), p.ativo ? 1 : 0, at);
        tick('profissionais', true);
      });
      const weak = new Set(['123', '1234', '12345', '123456', 'admin'].map(x => crypto.createHash('sha256').update(x).digest('hex')));
      for (const u of clinic.all('usuarios')) {
        const role = { admin: 'admin', medico: 'professional', recepcao: 'reception' }[u.nivel], name = s(u.usuario, 60);
        if (!role || !name) { fail('usuarios', u.id, `Perfil "${u.nivel}" ou usuário inválido`); continue; }
        if (db.prepare('SELECT 1 FROM operator_account WHERE username=?').get(name)) { fail('usuarios', u.id, `Já existe outro usuário "${name}"`); continue; }
        let link = role === 'professional' ? pro.get(u.profissional_id)?.id ?? null : null;
        if (link && db.prepare('SELECT 1 FROM operator_account WHERE professional_id=?').get(link)) { problems.push({ table: 'usuarios', id: u.id, message: `"${name}" ficou sem ligação: o profissional já tem outra conta` }); link = null; }
        const pass = String(u.senha ?? ''), hash = /^[0-9a-f]{64}$/i.test(pass) ? pass.toLowerCase() : crypto.createHash('sha256').update(pass || crypto.randomUUID()).digest('hex');
        db.prepare('INSERT INTO operator_account(id,legacy_id,username,display_name,role,professional_id,legacy_sha256,must_change,enabled,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(uid(), u.id, name, s(u.nome, 120) || name, role, link, hash, weak.has(hash) ? 1 : 0, u.ativo ? 1 : 0, at);
        tick('usuarios', true);
      }
      for (const p of clinic.all('procedimentos')) {
        const id = uid(); proc.set(p.id, { id, price: cents(p.valor_particular) });
        db.prepare('INSERT INTO procedure_type(id,legacy_id,name,price_cents,active) VALUES (?,?,?,?,?)').run(id, p.id, s(p.nome, 120) || `Procedimento ${p.id}`, cents(p.valor_particular), p.ativo ? 1 : 0); tick('procedimentos', true);
      }
      for (const t of clinic.all('documentos_templates')) { db.prepare('INSERT INTO document_template(id,legacy_id,name,body,active) VALUES (?,?,?,?,?)').run(uid(), t.id, s(t.nome, 120) || `Modelo ${t.id}`, s(t.conteudo, 20_000) || ' ', t.ativo ? 1 : 0); tick('documentos_templates', true); }

      /* Pacientes: o cadastro é o da clínica; dado de saúde vazio lá é completado pelo banco do profissional */
      const people = new Map(clinic.all('pacientes').map(p => [p.id, p]));
      for (const src of sources) for (const p of src.db.all('pacientes')) {
        const have = people.get(p.id);
        if (!have) people.set(p.id, p);
        else if (have.uid && p.uid && have.uid !== p.uid) problems.push({ table: 'pacientes', id: p.id, message: `O número ${p.id} é de pessoas diferentes na clínica e no banco do profissional ${src.uid}` });
        else for (const k of ['alergias', 'comorbidades', 'medicamentos_continuos', 'tipo_sanguineo']) if (!s(have[k]) && s(p[k])) have[k] = p[k];
      }
      for (const p of people.values()) {
        const id = uid(), name = s(p.nome, 160) || `Paciente ${p.id}`, birth = brToIso(p.data_nascimento), cpf = digits(p.cpf).slice(0, 14), clinical = { allergies: s(p.alergias), conditions: s(p.comorbidades), medications: s(p.medicamentos_continuos), bloodType: s(p.tipo_sanguineo, 10) };
        if (s(p.data_nascimento) && !birth) problems.push({ table: 'pacientes', id: p.id, message: `Nascimento "${s(p.data_nascimento, 20)}" não é uma data válida` });
        pat.set(p.id, id);
        const notes = s(p.observacoes) + (s(p.data_nascimento) && !birth ? `\nNascimento no sistema antigo: ${s(p.data_nascimento, 20)}` : '');
        db.prepare('INSERT INTO patient(id,legacy_id,name,birth_date,cpf,sex,mobile,phone,email,zip,street,number,district,city,state,notes,clinical_sealed,search,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, p.id, name, birth, cpf, s(p.sexo, 20), s(p.celular, 30), s(p.telefone, 30), s(p.email, 160), s(p.cep, 12), s(p.logradouro, 160), s(p.numero, 20), s(p.bairro, 100), s(p.cidade, 100), s(p.uf, 2), notes.trim(), Object.values(clinical).some(Boolean) ? vault.seal(clinical, `patient:${id}`) : null, searchText({ name, cpf, mobile: p.celular, phone: p.telefone }), p.ativo === 0 ? 0 : 1, dateTime(p.criado_em) ?? at, at);
        tick('pacientes', true);
      }
      const link = (a, b) => db.prepare('INSERT OR IGNORE INTO patient_professional VALUES (?,?,?)').run(a, b, at);

      /* Agenda */
      for (const a of clinic.all('agenda')) {
        const who = pat.get(a.paciente_id), by = pro.get(a.profissional_id)?.id, date = brToIso(a.data), start = toMinutes(s(a.hora).slice(0, 5)), status = STATUS[normalize(a.status) || 'agendado'];
        const why = !who ? 'Paciente não existe' : !by ? 'Profissional não existe' : !date ? `Data "${a.data}" inválida` : start === null ? `Hora "${a.hora}" inválida` : !status ? `Situação "${a.status}" desconhecida` : null;
        if (why) { fail('agenda', a.id, why); continue; }
        const id = uid(), minutes = a.duracao_minutos >= 5 && a.duracao_minutos <= 480 ? a.duracao_minutos : step.get(a.profissional_id) ?? 30, p = proc.get(a.procedimento_id);
        db.prepare(`INSERT INTO appointment(id,legacy_id,patient_id,professional_id,procedure_id,date,start_min,end_min,status,price_cents,charge,arrived_at,cancel_reason,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'legacy',?,?)`)
          .run(id, a.id, who, by, p?.id ?? null, date, Math.min(start, 1435), Math.min(1440, start + minutes), status, p?.price ?? 0, status === 'done' ? 1 : 0, a.chegada_em ? dateTime(a.chegada_em) ?? `${date} ${s(a.chegada_em).slice(0, 5)}:00` : null, status === 'cancelled' ? 'Sem motivo informado (sistema antigo)' : null, s(a.observacao, 500), dateTime(a.criado_em) ?? at, at);
        appt.set(a.id, id); link(who, by); tick('agenda', true);
      }

      /* Prontuário: cada profissional tem o seu banco. O da clínica só completa o que não estiver neles. */
      const done = new Set(), all = [...sources.map(x => ({ ...x, own: [...pro.entries()].find(([id, p]) => p.uid && p.uid.replace(/[^\w-]/g, '').slice(0, 96) === x.uid  || `id-${id}` === x.uid)?.[0] ?? null })), { uid: 'clinica', db: clinic, own: null }];
      const covered = new Set(all.filter(x => x.own).map(x => x.own)), soap = template('soap');
      const seen = key => done.has(key) || !done.add(key);
      for (const src of all) {
        const ownPro = src.own ? pro.get(src.own) : null, shared = src.uid === 'clinica', recs = new Map();
        for (const r of src.db.all('prontuario_atendimentos')) {
          // Cópia de antes da separação: o banco do próprio profissional é o que vale.
          if (shared && covered.has(r.profissional_id) && done.has(`r:${r.profissional_id}:${r.id}`)) continue;
          if (seen(`r:${r.profissional_id}:${r.id}`)) continue;
          const who = pat.get(r.paciente_id), by = pro.get(r.profissional_id)?.id, when = dateTime(r.data_hora) ?? dateTime(r.criado_em);
          if (!who || !by || !when) { fail('prontuario_atendimentos', `${src.uid}:${r.id}`, !who ? 'Paciente não existe' : !by ? 'Profissional não existe' : 'Data inválida'); continue; }
          const id = uid(), extra = [], num = (v, f, label) => {
            if (v === null || v === undefined || !String(v).trim()) return undefined;
            // Só vira número o que é número com, no máximo, uma unidade depois. O resto segue como texto.
            const m = /^\s*(\d+(?:[.,]\d+)?)\s*[^\d\s]*\s*$/.exec(String(v));
            try { if (!m) throw 0; return cleanRecordData({ fields: [soap.fields.find(x => x.id === f)] }, { [f]: m[1] })[f]; } catch { extra.push(`${label}: ${v}`); return undefined; } };
          if (s(r.tipo_atendimento) && r.tipo_atendimento !== 'Consulta') extra.push(`Tipo: ${r.tipo_atendimento}`);
          const data = { subjective: r.subjetivo_queixa || undefined, bloodPressure: s(r.pressao_arterial, 200) || undefined, heartRate: num(r.frequencia_cardiaca, 'heartRate', 'Freq. cardíaca'), temperature: num(r.temperatura, 'temperature', 'Temperatura'), weight: num(r.peso, 'weight', 'Peso'), height: num(r.altura, 'height', 'Altura'),
            assessment: r.avaliacao_diagnostico || undefined, cid10: s(r.cid10, 200) || undefined, plan: r.plano_conduta || undefined, prescription: r.prescricao_medicamentos || undefined };
          data.objective = [r.objetivo_exame, extra.length ? `[Do sistema antigo] ${extra.join('; ')}` : ''].filter(Boolean).join('\n') || undefined;
          const final = r.finalizado !== 0;
          db.prepare('INSERT INTO record(id,legacy_key,patient_id,professional_id,template,template_version,occurred_at,data_sealed,status,finalized_at,finalized_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .run(id, `${src.uid}:${r.id}`, who, by, 'soap', 1, when, vault.seal(JSON.parse(JSON.stringify(data)), `record:${id}`), final ? 'final' : 'draft', final ? dateTime(r.criado_em) ?? when : null, final ? 'legacy' : null, dateTime(r.criado_em) ?? when, at);
          recs.set(r.id, { id, by }); link(who, by); tick('prontuario_atendimentos', true);
        }
        for (const a of src.db.all('prontuario_adendos')) {
          const r = recs.get(a.atendimento_id); if (seen(`a:${a.profissional_id}:${a.id}`)) continue;
          if (!r) { fail('prontuario_adendos', `${src.uid}:${a.id}`, 'Registro de origem não existe'); continue; }
          const id = uid(); db.prepare('INSERT INTO addendum VALUES (?,?,?,?,?,?)').run(id, r.id, r.by, s(a.autor_nome, 160), vault.seal({ reason: a.motivo, text: a.texto }, `addendum:${id}`), dateTime(a.criado_em) ?? at); tick('prontuario_adendos', true);
        }
        for (const d of src.db.all('documentos_emitidos')) {
          if (seen(`d:${d.profissional_id}:${d.id}`)) continue;
          const who = pat.get(d.paciente_id), by = pro.get(d.profissional_id)?.id;
          if (!who || !by) { fail('documentos_emitidos', `${src.uid}:${d.id}`, !who ? 'Paciente não existe' : 'Profissional não existe'); continue; }
          const id = uid(); db.prepare('INSERT INTO document VALUES (?,?,?,?,?,?,?)').run(id, `${src.uid}:${d.id}`, who, by, s(d.titulo, 160) || s(d.tipo, 160) || 'Documento', vault.seal(String(d.conteudo ?? ''), `document:${id}`), dateTime(d.data_emissao) ?? at); link(who, by); tick('documentos_emitidos', true);
        }
        for (const c of src.db.all('consentimentos')) {
          const who = pat.get(c.paciente_id), when = dateTime(c.aceito_em) ?? dateTime(c.criado_em) ?? at;
          if (seen(`c:${c.paciente_id}:${c.id}:${s(c.tipo)}:${s(c.aceito_em)}:${s(c.criado_em)}`)) continue;
          if (!who) { fail('consentimentos', `${src.uid}:${c.id}`, 'Paciente não existe'); continue; }
          if (!c.autorizado && !c.revogado_em) { fail('consentimentos', `${src.uid}:${c.id}`, 'Não estava autorizado'); continue; }
          db.prepare('INSERT INTO consent VALUES (?,?,?,?,?,?,?,?,?,?)').run(uid(), `${src.uid}:${c.id}`, who, s(c.tipo, 80), s(c.observacao) || 'Registrado no sistema antigo, sem texto do termo.', people.get(c.paciente_id).nome, when, c.revogado_em ? dateTime(c.revogado_em) ?? at : null, c.revogado_em ? 'Revogado no sistema antigo' : null, 'legacy'); tick('consentimentos', true);
        }
        for (const f of src.db.all('arquivos_clinicos')) {
          const who = pat.get(f.paciente_id), where = s(f.caminho_arquivo, 2000);
          const fileKey = `f:${f.paciente_id}:${path.basename(where.replace(/\\/g, '/'))}`;
          // Cada profissional tinha a sua cópia. A da clínica só entra se ninguém tiver o arquivo.
          if (where && (shared ? done.has(fileKey) : seen(`${src.uid}:${fileKey}`))) continue;
          done.add(fileKey);
          const linked = who ? db.prepare('SELECT professional_id p FROM patient_professional WHERE patient_id=?').all(who).map(x => x.p) : [], by = ownPro?.id ?? (linked.length === 1 ? linked[0] : null);
          // O caminho gravado pode ser de outro computador: procura pelo nome dentro das pastas do sistema.
          const base = path.basename(where.replace(/\\/g, '/')), found = base ? [path.join(proRoot, src.uid, 'files', base), path.join(legacyDir, 'clinical-files', base)].find(x => fs.existsSync(x)) : null;
          if (!who || !by || !found) { fail('arquivos_clinicos', `${src.uid}:${f.id}`, !who ? 'Paciente não existe' : !by ? 'Não dá para saber de qual profissional é' : `Arquivo "${s(f.nome_arquivo, 80)}" não está no disco`); continue; }
          let name = s(f.nome_arquivo, 180) || base; if (path.extname(name).toLowerCase() !== path.extname(base).toLowerCase()) name += path.extname(base);
          try { written.push(storeFile(ctx, { patientId: who, professionalId: by, name, category: s(f.categoria), buffer: fs.readFileSync(found), createdAt: dateTime(f.data_registro) ?? dateTime(f.criado_em) ?? at, legacyKey: `${src.uid}:${f.id}`, strict: false })); tick('arquivos_clinicos', true); }
          catch (e) { fail('arquivos_clinicos', `${src.uid}:${f.id}`, e.message); }
        }
        for (const t of src.db.tables) if (!MOVED.includes(t) && !TECHNICAL.test(t) && !shared) { const n = src.db.count(t); if (n) waiting[t] = Math.max(waiting[t] ?? 0, 0) + n; }
      }

      importExtra(ctx, { clinic, all, pro, pat, proc, appt, at, tick, fail });

      /* O que ainda não tem tela aqui continua guardado na cópia e aparece no relatório */
      for (const t of clinic.tables) if (!MOVED.includes(t) && !TECHNICAL.test(t)) { const n = clinic.count(t); if (n) waiting[t] = Math.max(waiting[t] ?? 0, n); }
      const report = { source: path.basename(file), professionals: sources.length, counts, problems, waiting };
      db.prepare('INSERT INTO legacy_import VALUES (1,?,?)').run(at, JSON.stringify(report));
      audit(ctx, 'LEGACY_IMPORTED', 'legacy', '1', { counts, problems: problems.length });
      return report;
    });
  } catch (e) { for (const id of written) fs.rmSync(path.join(ctx.filesDir, id), { force: true }); throw e; }
  finally { clinic.close(); for (const x of sources) x.db.close(); }
}
