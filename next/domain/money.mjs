/** Regras de dinheiro. Tudo em centavos inteiros: nenhuma conta passa por número quebrado. */
import { addMonths } from './time.mjs';
import { digits, normalize, profession, validCpf } from './people.mjs';
export const METHODS = { cash: 'Dinheiro', pix: 'Pix', credit: 'Cartão de crédito', debit: 'Cartão de débito', transfer: 'Transferência', boleto: 'Boleto', insurance: 'Convênio', other: 'Outro' };
export const EXPENSE_CATEGORIES = ['Aluguel e condomínio', 'Água, luz e internet', 'Salários', 'Repasse a profissionais', 'Materiais e insumos', 'Laboratório', 'Equipamentos', 'Impostos e taxas', 'Marketing', 'Outras'];
/** Percentual em centésimos de por cento (6000 = 60%). Meio centavo arredonda para cima, também no estorno. */
export const share = (cents, bp) => Math.sign(cents) * Math.floor((Math.abs(cents) * bp + 5000) / 10000);
/** Divide sem perder centavo: a sobra vai nas primeiras parcelas. */
export function installments(total, n, first) {
  if (!Number.isInteger(n) || n < 1 || n > 24 || n > total) throw new Error('Número de parcelas inválido');
  const base = Math.floor(total / n), extra = total % n;
  return Array.from({ length: n }, (_, i) => ({ amount: base + (i < extra ? 1 : 0), due: addMonths(first, i), label: n > 1 ? `${i + 1}/${n}` : '' }));
}

/* ---------- Pix (BR Code do Banco Central, padrão EMV) ---------- */
const tlv = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
const ascii = (v, max) => normalize(v).toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim().slice(0, max);
export function crc16(text) { let c = 0xffff; for (const ch of text) { c ^= ch.charCodeAt(0) << 8; for (let i = 0; i < 8; i += 1) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; } return c.toString(16).toUpperCase().padStart(4, '0'); }
export function pixKey(raw) {
  const v = String(raw ?? '').trim(), d = digits(v);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 77) return v.toLowerCase();
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) return v.toLowerCase();
  if (/^\+55\d{10,11}$/.test(v.replace(/[\s()-]/g, ''))) return v.replace(/[\s()-]/g, '');
  if (d.length === 14 || validCpf(d)) return d;
  throw new Error('Chave Pix inválida. Para telefone, comece com +55.');
}
export function pixCode({ key, name, city, cents = null, txid = '***' }) {
  const id = String(txid).replace(/[^A-Za-z0-9*]/g, '').slice(0, 25) || '***';
  const body = tlv('00', '01') + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', key)) + tlv('52', '0000') + tlv('53', '986') + (cents ? tlv('54', (cents / 100).toFixed(2)) : '') + tlv('58', 'BR') + tlv('59', ascii(name, 25) || 'CLINICA') + tlv('60', ascii(city, 15) || 'BRASIL') + tlv('62', tlv('05', id)) + '6304';
  return body + crc16(body);
}

/* ---------- Receita Saúde: layout da pergunta 24 do Manual 2.1 (16 colunas, até 1.000 linhas, um ano por arquivo) ---------- */
export const RS_MAX = 1000;
export function rsProblems({ professional, payment }) {
  const out = [];
  if (!profession(professional.profession).receitaSaude) out.push('A profissão não emite Receita Saúde');
  if (!validCpf(professional.cpf)) out.push('Falta o CPF do profissional');
  if (!validCpf(payment.payerCpf)) out.push('Falta o CPF de quem pagou');
  if (!validCpf(payment.patientCpf)) out.push('Falta o CPF do paciente');
  return out;
}
const field = (v, max) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|;|"/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export function rsLine({ professional, payment }) {
  const [y, m, d] = payment.paidOn.split('-');
  return [`${d}/${m}/${y}`, 'R01.001.001', profession(professional.profession).receitaSaude, `${Math.floor(payment.cents / 100)},${String(payment.cents % 100).padStart(2, '0')}`, '', field(payment.description, 255), 'PF', digits(payment.payerCpf), digits(payment.patientCpf), '', '', '', '', 'S', digits(professional.cpf), field(professional.receitaRegistry, 15)].join(';');
}
export function rsFile(rows) {
  if (!rows.length) throw new Error('Não há recebimento pronto neste período');
  if (rows.length > RS_MAX) throw new Error(`O arquivo aceita até ${RS_MAX} linhas. Escolha um período menor.`);
  if (new Set(rows.map(r => r.payment.paidOn.slice(0, 4))).size > 1) throw new Error('Cada arquivo só pode ter pagamentos do mesmo ano');
  return rows.map(rsLine).join('\r\n') + '\r\n';
}
