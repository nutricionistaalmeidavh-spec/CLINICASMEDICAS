export class HttpError extends Error { constructor(status, code, message, details) { super(message); Object.assign(this, { status, code, details }); } }
export const bad = (message, details) => { throw new HttpError(400, 'INVALID', message, details); };
export const forbidden = (message = 'Seu perfil não permite esta ação') => { throw new HttpError(403, 'FORBIDDEN', message); };
export const missing = (message = 'Não encontrado') => { throw new HttpError(404, 'NOT_FOUND', message); };
export const conflict = (code, message, details) => { throw new HttpError(409, code, message, details); };
/** Erro de quem mandou o dado, não do sistema: vira 400 com a mensagem da regra. */
export function rule(fn) { try { return fn(); } catch (e) { if (e instanceof HttpError) throw e; bad(e.message); } }
export function text(value, label, { max = 200, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') bad(`${label}: texto inválido`);
  const v = value.trim();
  if (required && !v) bad(`${label}: preencha este campo`);
  if (v.length > max) bad(`${label}: use até ${max} caracteres`);
  return v;
}
export function int(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (!Number.isInteger(value) || value < min || value > max) bad(`${label}: valor inválido`);
  return value;
}
export function oneOf(value, list, label) { if (!list.includes(value)) bad(`${label}: opção inválida`); return value; }
