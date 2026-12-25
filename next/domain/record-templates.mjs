/** Modelos de registro. Mudou o modelo? Suba a versão: registros antigos continuam com a deles. */
const text = (id, label, extra = {}) => ({ id, label, type: 'text', ...extra });
export const TEMPLATES = [
  { id: 'soap', version: 1, name: 'Consulta (SOAP)', fields: [
    text('subjective', 'Queixa e história', { rows: 4 }),
    { id: 'bloodPressure', label: 'Pressão (mmHg)', type: 'short', group: 'Sinais vitais' },
    { id: 'heartRate', label: 'Freq. cardíaca (bpm)', type: 'number', min: 0, max: 400, group: 'Sinais vitais' },
    { id: 'temperature', label: 'Temperatura (°C)', type: 'number', min: 20, max: 50, group: 'Sinais vitais' },
    { id: 'weight', label: 'Peso (kg)', type: 'number', min: 0, max: 600, group: 'Sinais vitais' },
    { id: 'height', label: 'Altura (m)', type: 'number', min: 0, max: 3, group: 'Sinais vitais' },
    text('objective', 'Exame físico', { rows: 3 }),
    { id: 'cid10', label: 'CID-10', type: 'short' },
    text('assessment', 'Avaliação', { rows: 3 }), text('plan', 'Conduta', { rows: 3 }), text('prescription', 'Prescrição', { rows: 4 }),
  ], required: ['subjective', 'assessment', 'plan', 'prescription'] },
  { id: 'evolucao', version: 1, name: 'Evolução da sessão', fields: [
    text('demand', 'Demanda e objetivos', { rows: 3 }), text('evolution', 'Evolução', { rows: 8 }),
    text('procedures', 'Procedimentos adotados', { rows: 3 }), text('referral', 'Encaminhamento ou encerramento', { rows: 2 }),
  ], required: ['evolution'] },
];
export const template = id => TEMPLATES.find(t => t.id === id) ?? null;

export function cleanRecordData(t, data) {
  const out = {};
  for (const f of t.fields) {
    const value = data?.[f.id];
    if (value === undefined || value === null || value === '') continue;
    if (f.type === 'number') {
      const n = Number(String(value).replace(',', '.'));
      if (!Number.isFinite(n) || n < f.min || n > f.max) throw new Error(`${f.label}: valor fora do esperado`);
      out[f.id] = n;
    } else {
      if (typeof value !== 'string' || value.length > (f.type === 'short' ? 200 : 40_000)) throw new Error(`${f.label}: texto inválido ou longo demais`);
      out[f.id] = value;
    }
  }
  return out;
}
/** Basta um dos campos principais: a trava aqui é contra registro vazio, não contra registro curto. */
export const hasContent = (t, data) => t.required.some(id => String(data?.[id] ?? '').trim());
export const bmi = d => d?.weight > 0 && d?.height > 0 ? Math.round((d.weight / d.height ** 2) * 10) / 10 : null;
