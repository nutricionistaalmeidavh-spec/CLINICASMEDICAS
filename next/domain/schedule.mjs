/** Regras da agenda. Funções puras: não conhecem banco nem tela. */
import { addDays, addMonths, isDate, weekday } from './time.mjs';

export const STATUS = {
  scheduled: 'Agendado', confirmed: 'Confirmado', arrived: 'Chegou', called: 'Chamado', in_service: 'Em atendimento',
  done: 'Atendido', no_show: 'Faltou', cancelled: 'Desmarcado',
};
/** Estados que ainda podem ser remarcados. */
export const MOVABLE = ['scheduled', 'confirmed', 'arrived'];
/** Estados que ocupam o horário. */
export const BUSY = ['scheduled', 'confirmed', 'arrived', 'called', 'in_service', 'done'];
const NEXT = {
  scheduled: ['confirmed', 'arrived', 'no_show', 'cancelled'],
  confirmed: ['scheduled', 'arrived', 'no_show', 'cancelled'],
  arrived: ['confirmed', 'called', 'in_service', 'cancelled'],
  called: ['arrived', 'in_service'],
  in_service: ['arrived', 'done'],
  done: [], no_show: ['scheduled'], cancelled: ['scheduled'],
};
export const canChangeStatus = (from, to) => (NEXT[from] ?? []).includes(to);

export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;
export const MAX_OCCURRENCES = 104;

/** Datas de uma série. Recebe quantidade ou data final, nunca as duas. */
export function occurrences({ start, freq = 'week', interval = 1, count = null, until = null }) {
  if (!isDate(start)) throw new Error('Data inicial inválida');
  if (!['week', 'month'].includes(freq)) throw new Error('Repetição inválida');
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) throw new Error('Intervalo inválido');
  if ((count === null) === (until === null)) throw new Error('Informe a quantidade ou a data final');
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > MAX_OCCURRENCES)) throw new Error(`A série vai de 1 a ${MAX_OCCURRENCES} atendimentos`);
  if (until !== null && (!isDate(until) || until < start)) throw new Error('A data final precisa ser depois da inicial');
  const out = [];
  for (let i = 0; i < MAX_OCCURRENCES && (count === null || i < count); i += 1) {
    const date = freq === 'week' ? addDays(start, i * 7 * interval) : addMonths(start, i * interval);
    if (until !== null && date > until) break;
    out.push(date);
  }
  return out;
}

/** Quais atendimentos da série mudam. Realizados, em curso, encerrados e passados ficam como estão. */
export function seriesTargets(items, current, scope, today) {
  if (scope === 'one') return [current];
  if (!['following', 'all'].includes(scope)) throw new Error('Escolha o que alterar na série');
  return items.filter(x => ['scheduled', 'confirmed'].includes(x.status)
    && (x.date >= today || x.id === current.id)
    && (scope === 'all' || x.seriesIndex >= current.seriesIndex));
}

/** Jornada: { "1": [{ start: 480, end: 720 }] }, 0 = domingo. Sem jornada cadastrada, não restringe. */
export function insideHours(hours, date, start, end) {
  if (!hours || Object.keys(hours).length === 0) return true;
  return (hours[weekday(date)] ?? []).some(p => start >= p.start && end <= p.end);
}

export function blockApplies(block, { professionalId, date, start, end }) {
  if (block.professionalId && block.professionalId !== professionalId) return false;
  if (date < block.dateFrom || date > block.dateTo) return false;
  if (block.weekday !== null && block.weekday !== undefined && block.weekday !== weekday(date)) return false;
  return overlaps(start, end, block.start ?? 0, block.end ?? 1440);
}

/** Falta ou desmarcação em cima da hora só cobra se a regra do profissional disser. */
export function chargesAbsence({ status, noShowCharges, hoursAhead, noticeHours }) {
  if (!noShowCharges) return false;
  if (status === 'no_show') return true;
  return status === 'cancelled' && hoursAhead < noticeHours;
}
