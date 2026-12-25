/**
 * Servidor local da clínica: único escritor do banco. O computador usa HTTP só em 127.0.0.1;
 * os outros aparelhos entram por HTTPS e só depois de pareados.
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { ROLES, can, permissionsFor } from '../../domain/access.mjs';
import { PROFESSIONS } from '../../domain/people.mjs';
import { EXPENSE_CATEGORIES, METHODS } from '../../domain/money.mjs';
import { TEMPLATES } from '../../domain/record-templates.mjs';
import { STATUS } from '../../domain/schedule.mjs';
import { isDate, localDate } from '../../domain/time.mjs';
import * as agenda from './agenda.mjs';
import { createAuth } from './auth.mjs';
import { NAME, applyRestore, createBackup, dailySnapshot, listBackups, stageRestore } from './backup.mjs';
import { atomic, audit, command, openDatabase, schemaVersion } from './db.mjs';
import { HttpError, bad, forbidden, missing } from './errors.mjs';
import { certificate, createPairing, isLocalAddress, lanAddresses } from './lan.mjs';
import { findLegacy, importLegacy, importReport } from './legacy.mjs';
import * as auto from './autobackup.mjs';
import * as insurance from './insurance.mjs';
import { createLicense, readEdition } from './license.mjs';
import * as online from './online.mjs';
import { signPdf } from './sign.mjs';
import * as wa from './whatsapp.mjs';
import * as clinical from './clinical.mjs';
import * as insights from './insights.mjs';
import * as finance from './finance.mjs';
import * as invoices from './invoices.mjs';
import * as patients from './patients.mjs';
import { renderPdf } from './pdf.mjs';
import * as records from './records.mjs';
import * as team from './team.mjs';
import { loadVault, writeKey } from './vault.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const uiDir = fileURLToPath(new URL('../../ui/dist/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const SECURITY = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()' };
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const ID = '([0-9a-f-]{36})';

export async function createApp({ dataDir, now = () => new Date(), protector, legacy = null, demo = false, fetchImpl = fetch, addresses = lanAddresses, edition = readEdition(), updates = null, pickFolder = null } = {}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const restored = applyRestore(dataDir, now()), dbFile = path.join(dataDir, 'clinic.db');
  const vault = loadVault(dataDir, { protector, databaseExists: fs.existsSync(dbFile) }), db = openDatabase(dbFile);
  const pad = n => String(n).padStart(2, '0');
  const stamp = () => { const d = now(); return `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const base = { db, vault, now, stamp, dataDir, filesDir: path.join(dataDir, 'files'), backupsDir: path.join(dataDir, 'backups'), writeKey: (dir, key) => writeKey(dir, key, protector) };
  const auth = createAuth(db, now, vault), pairing = createPairing(db, now), limit = online.createLimiter(now);
  const license = createLicense({ db, vault, now, dataDir, edition, fetchImpl, grandfathered: () => Boolean(importReport(db)) || Boolean(legacy && findLegacy(legacy.dir)) });
  if (restored) audit(base, 'BACKUP_RESTORED', 'backup', null, { previous: restored });
  let local, lan = null, lanError = null, remote = null, remoteError = null, remotePort = 4871, origin, timer, first, importing = false;
  // Sem licença, continua dando para ler, guardar, terminar rascunho e fechar o caixa aberto.
  const FREE = /^\/api\/(charges\/search|patients\/search|documents\/preview|backups.*|auto-backup.*|lan.*|devices.*|license.*|update.*|totp.*|notices.*|cash\/close|records\/[0-9a-f-]{36}(\/finalize)?|patients\/[0-9a-f-]{36}\/emergency)$/;

  const lanStatus = async () => {
    const port = lan?.address()?.port ?? null, urls = port ? addresses().map(ip => `https://${ip}:${port}`) : [];
    return { enabled: team.readSettings(db).lanEnabled, running: Boolean(port), port, urls, fingerprint: lan?.fingerprint ?? null, error: lanError };
  };
  async function syncLan(port = 8443) {
    const want = team.readSettings(db).lanEnabled;
    if (want && !lan) {
      try {
        const c = await certificate(dataDir, vault), srv = https.createServer({ cert: c.cert, key: c.key, minVersion: 'TLSv1.2' }, listener('lan'));
        const listen = p => new Promise((ok, no) => { srv.once('error', no); srv.listen(p, '0.0.0.0', () => { srv.off('error', no); ok(); }); });
        await listen(port).catch(e => { if (e.code === 'EADDRINUSE') return listen(0); throw e; });
        srv.fingerprint = c.fingerprint; lan = srv; lanError = null;
      } catch (e) { lanError = 'Não foi possível abrir o acesso pelo Wi-Fi'; console.error('Wi-Fi:', e.message); }
    } else if (!want && lan) { const s = lan; lan = null; s.closeAllConnections(); await new Promise(r => s.close(r)); }
  }

  /** Porta só deste computador, para um túnel (como o do Cloudflare) levar até o endereço da clínica. */
  async function syncRemote() {
    const s = team.readSettings(db);
    if (s.remoteEnabled && !remote) { const srv = http.createServer(listener('remote')); try { await new Promise((ok, no) => { srv.once('error', no); srv.listen(remotePort, '127.0.0.1', () => { srv.off('error', no); ok(); }); }); remote = srv; remoteError = null; } catch (e) { remoteError = `A porta ${remotePort} está ocupada por outro programa`; console.error('Acesso de fora:', e.message); } }
    else if (!s.remoteEnabled && remote) { const x = remote; remote = null; x.closeAllConnections(); await new Promise(r => x.close(r)); }
  }
  const remoteStatus = () => { const s = team.readSettings(db); return { enabled: s.remoteEnabled, host: s.remoteHost, port: remote?.address()?.port ?? remotePort, running: Boolean(remote), error: remoteError }; };

  const grants = () => team.readSettings(db).receptionFinance;
  /* ---------- Rotas ---------- */
  const routes = [];
  const add = (method, pattern, perm, fn, opts = {}) => routes.push({ method, re: new RegExp(`^/api${pattern.replaceAll(':id', ID)}$`), perm, fn, ...opts });
  const get = (p, perm, fn, o) => add('GET', p, perm, fn, o);
  /** Toda gravação passa por aqui: transação, commandId e resposta repetível. */
  const write = (method, p, perm, fn, status = 200, after) => add(method, p, perm, async (c, m) => { const r = command(c, `${method} ${c.route}`, c.body, () => fn(c, m), status); if (after) await after(c, r.body); return r; }, { write: true });
  const all = c => c.url.searchParams.get('all') === '1';

  get('/bootstrap', 'settings:read', c => ({ settings: team.readSettings(db), professionals: team.listProfessionals(c, true), rooms: team.listSimple(c, 'room', true), procedures: team.listSimple(c, 'procedure_type', true), templates: TEMPLATES, professions: PROFESSIONS, statuses: STATUS, categories: records.CATEGORIES, methods: METHODS, expenseCategories: EXPENSE_CATEGORIES, today: localDate(now()) }));
  write('PUT', '/settings', 'settings:write', c => team.updateSettings(c, c.body), 200, async () => { await syncLan(); await syncRemote(); });
  write('POST', '/professionals', 'team:write', c => team.saveProfessional(c, null, c.body), 201);
  write('PUT', '/professionals/:id', 'team:write', (c, m) => team.saveProfessional(c, m[1], c.body));
  for (const [url, table, read, perm] of [['rooms', 'room', 'team:read', 'team:write'], ['procedures', 'procedure_type', 'team:read', 'team:write'], ['document-templates', 'document_template', 'team:read', 'templates:write']]) {
    get(`/${url}`, read, c => team.listSimple(c, table, all(c)));
    write('POST', `/${url}`, perm, c => team.saveSimple(c, table, null, c.body), 201);
    write('PUT', `/${url}/:id`, perm, (c, m) => team.saveSimple(c, table, m[1], c.body));
  }
  get('/operators', 'operators:manage', () => auth.list());
  write('POST', '/operators', 'operators:manage', c => auth.insert(c, { ...c.body, mustChange: 1 }), 201);
  write('PATCH', '/operators/:id', 'operators:manage', (c, m) => auth.update(c, m[1], c.body));

  get('/agenda', 'agenda:read', c => agenda.range(c, { from: c.url.searchParams.get('from') ?? '', to: c.url.searchParams.get('to') ?? '', professionalId: c.url.searchParams.get('professionalId') }));
  get('/appointments/:id', 'agenda:read', (c, m) => agenda.get(c, m[1]));
  get('/appointments/:id/absence', 'agenda:read', (c, m) => agenda.absencePreview(c, m[1]));
  get('/return-eligibility', 'agenda:read', c => { const q = c.url.searchParams, date = q.get('date') ?? ''; if (!isDate(date)) bad('Data inválida'); return agenda.returnEligibility(c, { patientId: q.get('patientId') ?? '', professionalId: q.get('professionalId') ?? '', date }); });
  write('POST', '/appointments', 'agenda:write', c => agenda.create(c, c.body), 201);
  write('PATCH', '/appointments/:id', 'agenda:write', (c, m) => agenda.update(c, m[1], c.body));
  write('POST', '/appointments/:id/status', 'agenda:write', (c, m) => agenda.setStatus(c, m[1], c.body));
  write('POST', '/blocks', 'block:write', c => team.addBlock(c, c.body), 201);
  write('DELETE', '/blocks/:id', 'block:write', (c, m) => team.removeBlock(c, m[1]));
  get('/waitlist', 'agenda:read', c => agenda.waitlist(c));
  write('POST', '/waitlist', 'agenda:write', c => agenda.addWaitlist(c, c.body), 201);
  write('DELETE', '/waitlist/:id', 'agenda:write', (c, m) => agenda.removeWaitlist(c, m[1]));

  const num = (c, k, d, max) => Math.min(Math.max(Number(c.url.searchParams.get(k)) || d, 0), max);
  // A busca vai por POST: nome e CPF não ficam na URL nem no histórico.
  add('POST', '/patients/search', 'patients:read', c => patients.list(c, { q: String(c.body.q ?? '').slice(0, 100), limit: Math.min(Math.max(Number(c.body.limit) || 30, 1), 100), offset: Math.max(Number(c.body.offset) || 0, 0), inactive: c.body.inactive === true }));
  write('POST', '/patients', 'patients:write', c => patients.save(c, null, c.body), 201);
  add('POST', '/patients/import/preview', 'patients:import', c => { const p = patients.previewImport(c, c.body); return { ...p, rows: p.rows.filter(r => r.status !== 'ok').slice(0, 200).concat(p.rows.filter(r => r.status === 'ok').slice(0, 20)) }; }, { max: 12_000_000 });
  add('POST', '/patients/import', 'patients:import', c => command(c, 'POST /api/patients/import', c.body, () => patients.runImport(c, c.body), 201), { max: 12_000_000 });
  get('/patients/:id', 'patients:read', (c, m) => patients.view(c, patients.row(c, m[1])));
  write('PUT', '/patients/:id', 'patients:write', (c, m) => patients.save(c, m[1], c.body));
  get('/patients/:id/timeline', 'patients:read', (c, m) => atomic(db, () => records.timeline(c, m[1], { brief: c.url.searchParams.get('resumo') === '1' })));
  get('/patients/:id/consents', 'patients:read', (c, m) => patients.consents(c, m[1]));
  write('POST', '/patients/:id/consents', 'consents:write', (c, m) => patients.addConsent(c, m[1], c.body), 201);
  write('POST', '/consents/:id/revoke', 'consents:write', (c, m) => patients.revokeConsent(c, m[1], c.body));
  add('POST', '/patients/:id/emergency', 'emergency:open', (c, m) => { auth.verify(c.user.username, c.body.password); return command(c, `POST ${c.route}`, { ...c.body, password: undefined }, () => patients.openEmergency(c, m[1], c.body), 201); });
  get('/notices', 'agenda:read', c => patients.notices(c));
  write('POST', '/notices/:id/seen', 'agenda:read', (c, m) => patients.seeNotice(c, m[1]));

  get('/records/drafts', 'records:read', c => records.drafts(c));
  write('POST', '/records', 'records:write', c => records.open(c, c.body), 201);
  // Emergência também lê: quem confere é o próprio registro, não só o perfil.
  get('/records/:id', 'patients:read', (c, m) => records.get(c, m[1]));
  write('PUT', '/records/:id', 'records:write', (c, m) => records.saveDraft(c, m[1], c.body));
  write('POST', '/records/:id/finalize', 'records:write', (c, m) => records.finalize(c, m[1], c.body));
  write('POST', '/records/:id/addenda', 'records:write', (c, m) => records.addAddendum(c, m[1], c.body), 201);
  write('DELETE', '/records/:id', 'records:write', (c, m) => records.discardDraft(c, m[1]));
  const pdf = async (c, content, name) => ({ raw: await renderPdf({ clinic: team.readSettings(db), ...content }), type: 'application/pdf', name });
  get('/records/:id/pdf', 'patients:read', (c, m) => pdf(c, records.recordContent(c, m[1]), 'registro.pdf'));
  add('POST', '/documents/preview', 'documents:write', c => records.previewDocument(c, c.body));
  write('POST', '/documents', 'documents:write', c => records.issueDocument(c, c.body), 201);
  get('/documents/:id/pdf', 'patients:read', (c, m) => pdf(c, records.documentContent(c, m[1]), 'documento.pdf'));
  get('/consents/:id/pdf', 'patients:read', (c, m) => {
    const x = db.prepare('SELECT * FROM consent WHERE id=?').get(m[1]) ?? missing();
    return pdf(c, { title: x.kind, body: x.body + (x.revoked_at ? `\n\nRevogado em ${x.revoked_at.slice(0, 10).split('-').reverse().join('/')}. Motivo: ${x.revoked_reason}` : ''), issuedAt: x.granted_at, signLine: x.granted_by }, 'consentimento.pdf');
  });
  add('POST', '/patients/:id/attachments', 'records:write', (c, m) => {
    let name; try { name = decodeURIComponent(c.req.headers['x-file-name'] ?? ''); } catch { bad('Nome do arquivo inválido'); }
    return { status: 201, body: atomic(db, () => records.attach(c, m[1], { name, category: decodeURIComponent(c.req.headers['x-file-category'] ?? ''), buffer: c.body })) };
  }, { binary: records.MAX_FILE + 1 });
  get('/attachments/:id/file', 'patients:read', (c, m) => { const f = records.readFile(c, m[1]); return { raw: f.buffer, type: f.mime, name: f.name, download: !/^(image\/|application\/pdf)/.test(f.mime) }; });
  write('POST', '/attachments/:id/hide', 'records:write', (c, m) => records.hideFile(c, m[1], c.body));

  /* ---------- Dinheiro ---------- */
  const q = (c, k) => c.url.searchParams.get(k) || null, dates = c => { for (const k of ['from', 'to']) if (q(c, k) && !isDate(q(c, k))) bad('Data inválida'); return { from: q(c, 'from'), to: q(c, 'to') }; };
  get('/cash', 'cash:use', c => finance.cashDay(c));
  write('POST', '/cash/open', 'cash:use', c => finance.openCash(c, c.body), 201);
  write('POST', '/cash/move', 'cash:use', c => finance.moveCash(c, c.body), 201);
  write('POST', '/cash/close', 'cash:use', c => finance.closeCash(c, c.body));
  get('/cash/history', 'cash:history', c => finance.cashHistory(c));
  add('POST', '/charges/search', 'receivables:read', c => finance.listCharges(c, { filter: String(c.body.filter ?? 'open'), patientId: c.body.patientId || null, q: String(c.body.q ?? '').slice(0, 80) }));
  write('POST', '/charges', 'cash:use', c => finance.addCharge(c, c.body), 201);
  get('/charges/:id', 'receivables:read', (c, m) => finance.getCharge(c, m[1]));
  write('POST', '/charges/:id/cancel', 'charges:manage', (c, m) => finance.cancelCharge(c, m[1], c.body));
  write('POST', '/charges/:id/payments', 'cash:use', (c, m) => finance.pay(c, m[1], c.body), 201);
  get('/charges/:id/pix', 'cash:use', async (c, m) => { const p = finance.pixFor(c, m[1], Number(q(c, 'cents')) || null); return { ...p, qr: await QRCode.toDataURL(p.code, { margin: 1, width: 280 }) }; });
  write('POST', '/appointments/:id/charge', 'cash:use', (c, m) => finance.chargeForAppointment(c, m[1]), 201);
  write('POST', '/payments/:id/reverse', 'cash:use', (c, m) => finance.reverse(c, m[1], c.body));
  get('/payments/:id/receipt', 'cash:use', (c, m) => pdf(c, finance.receiptContent(c, m[1]), 'recibo.pdf'));
  get('/patients/:id/packages', 'quotes:read', (c, m) => finance.listPackages(c, m[1]));
  write('POST', '/packages', 'packages:write', c => finance.addPackage(c, c.body), 201);
  write('POST', '/packages/:id/cancel', 'packages:write', (c, m) => finance.cancelPackage(c, m[1], c.body));
  get('/quotes', 'quotes:read', c => finance.listQuotes(c, { patientId: q(c, 'patientId') }));
  get('/quotes/:id', 'quotes:read', (c, m) => finance.getQuote(c, m[1]));
  get('/quotes/:id/pdf', 'quotes:read', (c, m) => pdf(c, finance.quoteContent(c, m[1]), 'orcamento.pdf'));
  write('POST', '/quotes', 'quotes:write', c => finance.saveQuote(c, null, c.body), 201);
  write('PUT', '/quotes/:id', 'quotes:write', (c, m) => finance.saveQuote(c, m[1], c.body));
  write('POST', '/quotes/:id/decide', 'quotes:write', (c, m) => finance.decideQuote(c, m[1], c.body));
  write('POST', '/quotes/:id/touch', 'quotes:write', (c, m) => finance.touchQuote(c, m[1], c.body));
  write('POST', '/quote-items/:id/done', 'records:write', (c, m) => finance.doneItem(c, m[1], c.body));
  get('/expenses', 'expenses:use', c => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(q(c, 'month') ?? '')) bad('Mês inválido'); return finance.listExpenses(c, q(c, 'month')); });
  write('POST', '/expenses', 'expenses:use', c => finance.addExpense(c, c.body), 201);
  write('POST', '/expenses/:id/pay', 'expenses:use', (c, m) => finance.payExpense(c, m[1], c.body));
  write('POST', '/expenses/:id/cancel', 'expenses:use', (c, m) => finance.cancelExpense(c, m[1], c.body));
  get('/payouts', 'payouts:use', c => finance.listPayouts(c)); get('/payouts/mine', 'payouts:own', c => finance.listPayouts(c));
  get('/payouts/preview', 'payouts:use', c => finance.payoutPreview(c, q(c, 'professionalId') ?? '', q(c, 'to') ?? ''));
  write('POST', '/payouts', 'payouts:use', c => finance.closePayout(c, c.body), 201);
  write('POST', '/payouts/:id/cancel', 'payouts:use', (c, m) => finance.cancelPayout(c, m[1], c.body));
  get('/payouts/:id/pdf', 'payouts:use', (c, m) => pdf(c, finance.payoutContent(c, m[1]), 'repasse.pdf')); get('/payouts/mine/:id/pdf', 'payouts:own', (c, m) => pdf(c, finance.payoutContent(c, m[1]), 'repasse.pdf'));
  get('/result', 'result:read', c => finance.result(c, q(c, 'month')));
  get('/receita-saude', 'rs:use', c => ({ professionals: finance.rsProfessionals(c), ...(q(c, 'professionalId') ? finance.rsPreview(c, { professionalId: q(c, 'professionalId'), ...dates(c) }) : {}) }));
  write('POST', '/receita-saude/export', 'rs:use', c => finance.rsExport(c, c.body), 201);
  write('POST', '/receita-saude/:id/undo', 'rs:use', (c, m) => finance.rsUndo(c, m[1]));
  get('/fiscal', 'fiscal:setup', c => invoices.fiscalConfig(c));
  write('PUT', '/fiscal', 'fiscal:setup', c => invoices.saveFiscal(c, c.body));
  get('/invoices', 'invoices:use', c => invoices.list(c));
  add('POST', '/charges/:id/invoice', 'invoices:use', async (c, m) => ({ status: 201, body: await invoices.issue(c, m[1], fetchImpl) }));
  add('POST', '/invoices/:id/refresh', 'invoices:use', (c, m) => invoices.refresh(c, m[1], fetchImpl).then(body => ({ status: 200, body })));
  add('POST', '/invoices/:id/cancel', 'invoices:use', (c, m) => invoices.cancel(c, m[1], c.body, fetchImpl).then(body => ({ status: 200, body })));
  get('/stock', 'stock:read', c => finance.listStock(c, all(c)));
  write('POST', '/stock', 'stock:write', c => finance.saveStock(c, null, c.body), 201);
  write('PUT', '/stock/:id', 'stock:write', (c, m) => finance.saveStock(c, m[1], c.body));
  write('POST', '/stock/:id/move', 'stock:write', (c, m) => finance.moveStock(c, m[1], c.body), 201);
  get('/stock/:id/history', 'stock:read', (c, m) => finance.stockHistory(c, m[1]));
  get('/procedures/:id/materials', 'stock:read', (c, m) => finance.materials(c, m[1]));
  write('PUT', '/procedures/:id/materials', 'team:write', (c, m) => finance.saveMaterials(c, m[1], c.body));

  /* ---------- Especialidades, contatos e relatórios ---------- */
  get('/patients/:id/exams', 'patients:read', (c, m) => clinical.exams(c, m[1]));
  write('POST', '/patients/:id/exams', 'records:write', (c, m) => clinical.saveExam(c, m[1], c.body), 201);
  write('POST', '/exams/:id/review', 'records:write', (c, m) => clinical.reviewExam(c, m[1], c.body));
  get('/patients/:id/trends', 'patients:read', (c, m) => clinical.trends(c, m[1]));
  get('/patients/:id/teeth', 'patients:read', (c, m) => clinical.marks(c, m[1]));
  write('POST', '/patients/:id/teeth', 'records:write', (c, m) => clinical.addMark(c, m[1], c.body), 201);
  write('POST', '/teeth/:id/resolve', 'records:write', (c, m) => clinical.resolveMark(c, m[1], c.body));
  get('/tasks', 'records:read', c => clinical.tasks(c));
  write('POST', '/tasks', 'records:write', c => clinical.addTask(c, c.body), 201);
  write('POST', '/tasks/:id/done', 'records:write', (c, m) => clinical.doneTask(c, m[1]));
  get('/alerts', 'agenda:read', c => insights.alerts(c, p => can(c.user.role, p, grants())));
  get('/contacts', 'crm:use', c => insights.contacts(c));
  write('POST', '/contacts', 'crm:use', c => insights.logContact(c, c.body), 201);
  get('/patients/:id/contacts', 'crm:use', (c, m) => insights.contactHistory(c, m[1]));
  get('/reports', 'reports:read', c => insights.report(c, q(c, 'from'), q(c, 'to')));

  /* ---------- Convênios ---------- */
  get('/insurers', 'patients:read', c => insurance.listInsurers(c)); write('POST', '/insurers', 'insurance:use', c => insurance.saveInsurer(c, null, c.body), 201); write('PUT', '/insurers/:id', 'insurance:use', (c, m) => insurance.saveInsurer(c, m[1], c.body));
  get('/patients/:id/insurance', 'patients:read', (c, m) => ({ insurance: insurance.patientInsurance(c, m[1]) })); write('PUT', '/patients/:id/insurance', 'patients:write', (c, m) => insurance.savePatientInsurance(c, m[1], c.body));
  get('/guides', 'insurance:use', c => insurance.listGuides(c)); write('POST', '/appointments/:id/guide', 'insurance:use', (c, m) => insurance.addGuide(c, m[1], c.body), 201); write('DELETE', '/guides/:id', 'insurance:use', (c, m) => insurance.removeGuide(c, m[1])); write('POST', '/guides/:id/settle', 'insurance:use', (c, m) => insurance.settleGuide(c, m[1], c.body));
  get('/tiss-batches', 'insurance:use', c => insurance.listBatches(c)); write('POST', '/tiss-batches', 'insurance:use', c => insurance.closeBatch(c, c.body), 201); write('POST', '/tiss-batches/:id/undo', 'insurance:use', (c, m) => insurance.undoBatch(c, m[1]));
  get('/tiss-batches/:id/file', 'insurance:use', (c, m) => { const f = insurance.batchFile(c, m[1]); return { raw: f.raw, type: 'application/xml', name: f.name, download: true }; });

  /* ---------- Internet, WhatsApp e assinatura ---------- */
  get('/bookings', 'agenda:write', c => ({ pending: online.pending(c), declined: wa.declined(c) })); write('POST', '/bookings/:id/decide', 'agenda:write', (c, m) => online.decide(c, m[1], c.body));
  get('/whatsapp', 'settings:write', c => ({ ...wa.waConfig(c), url: team.readSettings(db).remoteHost ? `https://${team.readSettings(db).remoteHost}/api/public/whatsapp` : '' })); write('PUT', '/whatsapp', 'settings:write', c => wa.saveWa(c, c.body));
  get('/appointments/:id/messages', 'agenda:read', (c, m) => ({ ready: wa.waConfig(c).hasToken, items: wa.messages(c, m[1]) })); add('POST', '/appointments/:id/confirm-message', 'agenda:write', async (c, m) => ({ status: 201, body: await wa.sendConfirm(c, m[1], fetchImpl) }));
  const sign = async (c, content, patientId, professionalId) => {
    if (professionalId !== c.user.professionalId) forbidden('Só quem escreveu assina'); const pfx = Buffer.from(String(c.body.pfx ?? ''), 'base64'), own = db.prepare('SELECT cpf FROM professional WHERE id=?').get(professionalId).cpf, s = team.readSettings(db); if (!pfx.length) bad('Escolha o arquivo do certificado');
    const { who, pdf: signed } = await signPdf({ clinic: s, ...content }, pfx, c.body.password, { now: now(), reason: 'Documento clínico', location: s.city }); if (own && who.cpf && own !== who.cpf) bad('Este certificado é de outra pessoa');
    const file = atomic(db, () => { const f = records.attach(c, patientId, { name: `${content.title} assinado.pdf`.replace(/[\\/:*?"<>|]/g, ' '), category: 'Documento assinado', buffer: signed }); audit(c, 'SIGNED', 'attachment', f.id, { icp: who.icp }); return f; }); return { status: 201, body: { id: file.id, signer: who.name, icp: who.icp } };
  };
  add('POST', '/documents/:id/sign', 'documents:write', (c, m) => { const d = db.prepare('SELECT patient_id,professional_id FROM document WHERE id=?').get(m[1]) ?? missing(); return sign(c, records.documentContent(c, m[1]), d.patient_id, d.professional_id); });
  add('POST', '/records/:id/sign', 'records:write', (c, m) => { const d = db.prepare("SELECT patient_id,professional_id,restricted FROM record WHERE id=? AND status='final'").get(m[1]) ?? missing(); if (d.restricted) bad('Material restrito não vira anexo'); return sign(c, records.recordContent(c, m[1]), d.patient_id, d.professional_id); });

  /* ---------- Licença, atualização e acesso de fora ---------- */
  get('/license', 'agenda:read', () => license.status()); add('POST', '/license/activate', 'license:manage', async c => { const r = await license.activate(c.body); audit(c, 'LICENSE_ACTIVATED', 'license', null); return { status: 200, body: r }; }, { local: true });
  get('/update', 'license:manage', () => updates?.status() ?? { status: 'unsupported', version: pkg.version }, { local: true }); add('POST', '/update/(check|download|install)', 'license:manage', async (c, m) => { if (!updates) bad('Atualização só no aplicativo instalado'); if (m[1] === 'install') dailySnapshot(base, true); await updates[m[1]](); return { status: 200, body: updates.status() }; }, { local: true });
  get('/remote', 'devices:manage', () => remoteStatus(), { local: true });
  add('POST', '/totp/start', 'agenda:read', async c => { if (c.channel === 'remote') forbidden('Faça isso na clínica'); const t = auth.totpStart(c); return { status: 200, body: { secret: t.secret, qr: await QRCode.toDataURL(t.uri, { margin: 1, width: 240 }) } }; }); add('POST', '/totp/confirm', 'agenda:read', c => { if (c.channel === 'remote') forbidden('Faça isso na clínica'); return auth.totpConfirm(c, c.body); });
  get('/auto-backup', 'backup:manage', c => ({ ...auto.autoStatus(c), canPick: Boolean(pickFolder) }), { local: true }); add('POST', '/auto-backup', 'backup:manage', async c => { auto.saveAuto(c, c.body); return { status: 200, body: await auto.runAuto(c, true) }; }, { local: true }); add('POST', '/auto-backup/pick', 'backup:manage', async () => ({ status: 200, body: { dir: await pickFolder?.() ?? null } }), { local: true });

  get('/audit', 'audit:read', c => {
    const before = num(c, 'before', 9e15, 9e15), rows = db.prepare('SELECT a.*,COALESCE(o.display_name,a.actor_id) AS actor FROM audit_log a LEFT JOIN operator_account o ON o.id=a.actor_id WHERE a.id<? ORDER BY a.id DESC LIMIT 60').all(before);
    return { items: rows.map(r => ({ id: r.id, at: r.at, actor: r.actor === 'system' ? 'Sistema' : r.actor, action: r.action, entity: r.entity, detail: JSON.parse(r.detail_json) })), next: rows.length === 60 ? rows.at(-1).id : null };
  });
  get('/backups', 'backup:manage', () => ({ items: listBackups(base), legacy: importReport(db) }), { local: true });
  add('POST', '/backups', 'backup:manage', async c => { const r = await createBackup(base, c.body.password); audit(c, 'BACKUP_CREATED', 'backup', null, { size: r.size }); return { status: 201, body: r }; }, { local: true });
  get('/backups/(clinica-[\\w-]+\\.plbackup)', 'backup:manage', (c, m) => { const f = path.join(base.backupsDir, m[1]); if (!NAME.test(m[1]) || !fs.existsSync(f)) missing('Backup não encontrado'); return { stream: f, type: 'application/octet-stream', name: m[1], download: true }; }, { local: true });
  add('POST', '/backups/upload', 'backup:manage', async c => {
    fs.mkdirSync(base.backupsDir, { recursive: true, mode: 0o700 });
    const name = `clinica-trazido-${Date.now()}.plbackup`, file = path.join(base.backupsDir, name), out = fs.createWriteStream(`${file}.tmp`, { mode: 0o600 });
    try { const { pipeline } = await import('node:stream/promises'); await pipeline(c.req, out); fs.renameSync(`${file}.tmp`, file); } finally { fs.rmSync(`${file}.tmp`, { force: true }); }
    return { status: 201, body: { fileName: name } };
  }, { local: true, stream: true });
  add('POST', '/backups/restore', 'backup:manage', async c => { auth.verify(c.user.username, c.body.adminPassword); const r = await stageRestore(base, c.body.fileName, c.body.password); audit(c, 'BACKUP_RESTORE_REQUESTED', 'backup', null); return r; }, { local: true });
  get('/lan', 'devices:manage', async () => ({ ...await lanStatus(), devices: pairing.list() }), { local: true });
  add('POST', '/lan/pairing', 'devices:manage', async c => {
    const st = await lanStatus(); if (!st.urls.length) bad('Ligue o acesso pelo Wi-Fi e confira se o computador está na rede');
    const p = pairing.start(c), url = `${st.urls[0]}/#/parear/${p.code}`; // o código vai depois do #, fora do que é enviado ao servidor
    return { ...p, url, qr: await QRCode.toDataURL(url, { margin: 1, width: 280 }) };
  }, { local: true });
  write('DELETE', '/devices/:id', 'devices:manage', (c, m) => pairing.revoke(c, m[1]));

  /* ---------- HTTP ---------- */
  function send(res, status, body, extra = {}) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, ...extra }); res.end(JSON.stringify(body ?? { ok: true })); }
  async function readBody(req, max, binary) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, 'TOO_LARGE', 'Arquivo ou texto grande demais'); chunks.push(c); }
    const buf = Buffer.concat(chunks), type = req.headers['content-type'] ?? '';
    if (binary) { if (!type.startsWith('application/octet-stream')) throw new HttpError(415, 'TYPE', 'Envio inválido'); return buf; }
    if (!type.startsWith('application/json')) throw new HttpError(415, 'TYPE', 'Envie JSON');
    let v; try { v = JSON.parse(buf.toString() || '{}'); } catch { bad('JSON inválido'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad('JSON inválido');
    return v;
  }
  function serveUi(res, route) {
    const file = path.resolve(uiDir, `.${route}`);
    const target = file.startsWith(uiDir) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(uiDir, 'index.html');
    if (!fs.existsSync(target)) { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8', ...SECURITY }); return res.end('Interface não compilada. Rode: npm run build'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(target)] ?? 'application/octet-stream', 'cache-control': target.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache', 'content-security-policy': CSP, ...SECURITY });
    fs.createReadStream(target).pipe(res);
  }
  const cookie = (name, value, viaLan, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Strict${viaLan ? '; Secure' : ''}${age === undefined ? '' : `; Max-Age=${age}`}`;
  const cookies = req => Object.fromEntries((req.headers.cookie ?? '').split(';').map(x => x.trim().split('=')).filter(x => x.length === 2));

  async function handle(req, res, channel) {
    const viaLan = channel !== 'local', isRemote = channel === 'remote', url = new URL(req.url, 'http://local'), route = url.pathname, m = req.method, host = req.headers.host ?? '';
    if (channel === 'lan' && !isLocalAddress(req.socket.remoteAddress)) forbidden('Acesso só pela rede da clínica');
    // Impede que um site aponte um domínio próprio para este computador.
    if (!viaLan && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) forbidden('Endereço inválido');
    if (isRemote && host !== team.readSettings(db).remoteHost) forbidden('Endereço inválido');
    if (!route.startsWith('/api/')) return m === 'GET' || m === 'HEAD' ? serveUi(res, route) : send(res, 405, { code: 'METHOD', message: 'Método inválido' });
    // A Meta chama sem origem e sem cookie. Quem prova que é ela é a assinatura do corpo.
    if (route === '/api/public/whatsapp') {
      if (m === 'GET') { const t = wa.verifyHook(base, url.searchParams); res.writeHead(200, { 'content-type': 'text/plain', ...SECURITY }); return res.end(t); }
      const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 1_000_000) throw new HttpError(413, 'TOO_LARGE', 'Grande demais'); chunks.push(c); } wa.hook(base, Buffer.concat(chunks), req.headers['x-hub-signature-256']); return send(res, 200, { ok: true });
    }
    if (m !== 'GET' && req.headers.origin && req.headers.origin !== (viaLan ? `https://${host}` : `http://${host}`)) forbidden('Origem não permitida');
    const jar = cookies(req), ctx = { ...base, req, url, route, viaLan, channel, user: null };
    if (route.startsWith('/api/public/')) {
      const who = isRemote ? String(req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'] ?? 'fora').slice(0, 60) : req.socket.remoteAddress;
      if (m === 'GET') { limit(`ver:${who}`, 240, 60_000); limit('ver', 3000, 60_000); if (route === '/api/public/clinic') return send(res, 200, online.publicClinic(ctx)); if (route === '/api/public/slots') return send(res, 200, { slots: online.slots(ctx, url.searchParams.get('professionalId'), url.searchParams.get('date')) }); }
      if (m === 'POST' && route === '/api/public/booking') { const b = await readBody(req, 5000); limit(`pedir:${who}`, 8, 3600_000); limit('pedir', 60, 3600_000); return send(res, 201, atomic(db, () => online.request(ctx, b))); }
      missing('Rota inexistente');
    }
    if (viaLan) {
      ctx.device = pairing.check(jar.pc_device, stamp());
      if (m === 'POST' && route === '/api/pair') { const token = pairing.finish(ctx, await readBody(req, 5000)); return send(res, 201, { ok: true }, { 'set-cookie': cookie('pc_device', token, true, 365 * 86400) }); }
      if (!ctx.device) return m === 'GET' && route === '/api/session' ? send(res, 200, { paired: false, remote: isRemote }) : send(res, 403, { code: 'NOT_PAIRED', message: 'Este aparelho ainda não foi autorizado' });
    }
    const user = auth.current(jar.pc_session, channel), me = u => ({ ...u, permissions: permissionsFor(u.role, grants()) });
    if (m === 'GET' && route === '/api/session') return send(res, 200, { paired: true, lan: viaLan, remote: isRemote, version: pkg.version, schema: schemaVersion(db), needsSetup: !auth.configured(), legacyFound: !auth.configured() && !viaLan && Boolean(legacy && findLegacy(legacy.dir)), clinicName: team.readSettings(db).clinicName, roles: ROLES, professions: PROFESSIONS, demo, user: user && me(user) });
    if (m === 'POST' && route === '/api/setup') {
      if (viaLan) forbidden('O primeiro acesso é feito no computador principal');
      if (auth.configured() || importing) forbidden('O sistema já foi configurado');
      const b = await readBody(req, 20_000);
      const u = atomic(db, () => {
        const s = team.updateSettings({ ...ctx, user: { id: 'setup' } }, { clinicName: b.clinicName, revision: team.readSettings(db).revision });
        const c = { ...ctx, user: { id: 'setup', role: 'admin' } };
        const created = auth.insert(c, { username: b.username, password: b.password, displayName: b.displayName, role: 'admin' });
        return s && created;
      });
      return send(res, 201, { user: me(u) }, { 'set-cookie': cookie('pc_session', auth.start(u, channel), viaLan) });
    }
    if (m === 'POST' && route === '/api/legacy/import') {
      if (viaLan || auth.configured() || !legacy || importing) forbidden('A migração não está disponível');
      await readBody(req, 1000); importing = true;
      try { return send(res, 200, await importLegacy(base, legacy.dir, legacy.decrypt)); } catch (e) { console.error('Migração:', e); throw new HttpError(422, 'LEGACY_FAILED', `A migração não foi feita e nada foi alterado. ${e.message}`); } finally { importing = false; }
    }
    if (m === 'POST' && route === '/api/login') {
      const b = await readBody(req, 5000), u = auth.verify(b.username, b.password);
      if (viaLan && String(b.password).length < 10) throw new HttpError(403, 'WEAK_PASSWORD', 'Sua senha é antiga e curta. Troque no computador da clínica antes de usar outro aparelho.');
      if (isRemote) auth.remoteCheck(db.prepare('SELECT * FROM operator_account WHERE id=?').get(u.id), b.code);
      audit({ ...ctx, user: u }, 'LOGIN', 'operator', u.id, { channel, device: ctx.device });
      const token = auth.start(u, channel);
      return send(res, 200, { user: me(auth.current(token, channel)) }, { 'set-cookie': cookie('pc_session', token, viaLan) });
    }
    if (m === 'POST' && route === '/api/logout') { auth.logout(jar.pc_session); return send(res, 200, { ok: true }, { 'set-cookie': cookie('pc_session', '', viaLan, 0) }); }
    if (!user) throw new HttpError(401, 'AUTH_REQUIRED', 'Entre com seu usuário');
    ctx.user = user;
    if (m === 'POST' && route === '/api/password') return send(res, 200, auth.changePassword(ctx, await readBody(req, 5000), jar.pc_session));
    if (user.mustChange) throw new HttpError(403, 'PASSWORD_CHANGE', 'Troque a senha antes de continuar');

    for (const r of routes) {
      if (r.method !== m) continue;
      const hit = route.match(r.re); if (!hit) continue;
      if (!can(user.role, r.perm, grants())) forbidden();
      if (r.local && viaLan) forbidden('Isso só pode ser feito no computador principal');
      if (m !== 'GET' && !FREE.test(route)) license.guard();
      if (m !== 'GET' && !r.stream) ctx.body = await readBody(req, r.binary ?? r.max ?? 512_000, Boolean(r.binary));
      if (r.stream && !(req.headers['content-type'] ?? '').startsWith('application/octet-stream')) throw new HttpError(415, 'TYPE', 'Envio inválido');
      const out = await r.fn(ctx, hit);
      if (out?.raw || out?.stream) {
        // Arquivo de terceiros abre isolado: mesmo um PDF malicioso não alcança a sessão.
        const head = { 'content-type': out.type, 'cache-control': 'no-store', ...SECURITY, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; object-src 'self'; frame-ancestors 'none'", 'content-disposition': `${out.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(out.name)}` };
        if (out.stream) { res.writeHead(200, { ...head, 'content-length': fs.statSync(out.stream).size }); return void fs.createReadStream(out.stream).pipe(res); }
        res.writeHead(200, { ...head, 'content-length': out.raw.length }); return void res.end(out.raw);
      }
      return Number.isInteger(out?.status) && 'body' in out ? send(res, out.status, out.body) : send(res, 200, out);
    }
    missing('Rota inexistente');
  }
  const listener = channel => (req, res) => handle(req, res, channel).catch(e => {
    if (res.headersSent) return res.destroy();
    if (e instanceof HttpError) return send(res, e.status, { code: e.code, message: e.message, details: e.details });
    if (/Registro finalizado|Adendo não|Documento emitido|Atendimento realizado|Pagamento registrado|Caixa fechado|Marcação do odontograma|Movimento de estoque/.test(e.message)) return send(res, 409, { code: 'LOCKED', message: e.message });
    console.error(e); send(res, 500, { code: 'INTERNAL', message: 'Algo deu errado. Nada foi gravado. Tente de novo.' });
  });

  /** De meia em meia hora: backup automático, confirmação por WhatsApp e licença. Um erro não impede os outros. */
  let running = null;
  const tick = () => running ??= round().finally(() => { running = null; }), round = async () => { if (!auth.configured()) return; for (const f of [() => auto.runAuto(base), () => wa.autoConfirm(base, fetchImpl), () => license.refresh()]) await f().catch(e => console.error('Tarefa automática:', e.message)); };
  return {
    ctx: base, auth, pairing, lanStatus, license, remoteStatus, tick: () => tick(),
    async listen({ port = 0, lanPort = 8443, remotePort: rp = 4871 } = {}) {
      remotePort = rp;
      local = http.createServer(listener('local'));
      await new Promise((ok, no) => { local.once('error', no); local.listen(port, '127.0.0.1', ok); });
      origin = `http://127.0.0.1:${local.address().port}`;
      const daily = () => { try { if (auth.configured()) dailySnapshot(base); } catch (e) { console.error('Cópia diária falhou:', e.message); } };
      daily(); timer = setInterval(() => { daily(); void tick(); }, 1800_000); timer.unref(); first = setTimeout(() => void tick(), 20_000); first.unref();
      await syncLan(lanPort); await syncRemote();
      return origin;
    },
    async close() { clearInterval(timer); clearTimeout(first); await running; for (const s of [lan, remote, local]) if (s) { s.closeAllConnections(); await new Promise(r => s.close(r)); } db.close(); },
  };
}
