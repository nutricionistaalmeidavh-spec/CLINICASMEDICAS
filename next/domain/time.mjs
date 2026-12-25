/** Datas locais 'AAAA-MM-DD' e horários em minutos desde 00:00. O fuso é o do computador da clínica. */
const pad = n => String(n).padStart(2, '0');
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export const localDate = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const localMinutes = (now = new Date()) => now.getHours() * 60 + now.getMinutes();
export function toMinutes(text) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export const toTime = min => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
/** Soma meses mantendo o dia. Dia 31 em mês curto cai no último dia. */
export function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00Z`) - Date.parse(`${a}T00:00Z`)) / 864e5);
/** 0 = domingo. */
export const weekday = date => new Date(`${date}T00:00Z`).getUTCDay();
export const brToIso = text => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(text ?? '').trim());
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : String(text ?? '').trim().slice(0, 10);
  return isDate(iso) ? iso : null;
};
export function ageOn(birth, today) {
  if (!isDate(birth) || birth > today) return null;
  return Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - (today.slice(5) < birth.slice(5) ? 1 : 0);
}
