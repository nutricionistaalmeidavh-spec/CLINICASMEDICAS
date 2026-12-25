/**
 * Fichas de registro. Mudou uma ficha? Suba a versão e guarde a antiga em `old`: registro antigo continua com a dele.
 * `for`: profissões que veem a ficha. `restricted`: só o autor lê, nem o acesso emergencial abre.
 */
const text = (id, label, extra = {}) => ({ id, label, type: 'text', ...extra }), short = (id, label, extra = {}) => ({ id, label, type: 'short', ...extra });
const num = (id, label, min, max, extra = {}) => ({ id, label, type: 'number', min, max, ...extra }), scale = (id, label, extra = {}) => ({ id, label, type: 'scale', min: 0, max: 10, ...extra });
const choice = (id, label, options, extra = {}) => ({ id, label, type: 'choice', options, ...extra }), checks = (id, label, options, extra = {}) => ({ id, label, type: 'checks', options, ...extra });
const grid = (id, label, rows, cols, extra = {}) => ({ id, label, type: 'grid', rows, cols, ...extra }), body = (id, label, kinds) => ({ id, label, type: 'bodymap', kinds });
const VITAL = 'Sinais vitais', vitals = [short('bloodPressure', 'Pressão (mmHg)', { group: VITAL }), num('heartRate', 'Freq. cardíaca (bpm)', 0, 400, { group: VITAL }), num('temperature', 'Temperatura (°C)', 20, 50, { group: VITAL }), num('weight', 'Peso (kg)', 0, 600, { group: VITAL }), num('height', 'Altura (m)', 0, 3, { group: VITAL })];
const JOINTS = ['Ombro: flexão', 'Ombro: abdução', 'Ombro: rotação externa', 'Cotovelo: flexão', 'Punho: extensão', 'Quadril: flexão', 'Quadril: abdução', 'Joelho: flexão', 'Joelho: extensão', 'Tornozelo: dorsiflexão', 'Cervical: rotação', 'Lombar: flexão'];
const FORCE = ['Ombro: abdutores', 'Cotovelo: flexores', 'Cotovelo: extensores', 'Quadril: flexores', 'Quadril: abdutores', 'Joelho: extensores', 'Joelho: flexores', 'Tornozelo: dorsiflexores', 'Tornozelo: flexores plantares'];
const SIDES = ['Direito', 'Esquerdo'];
export const TEMPLATES = [
  { id: 'soap', version: 1, name: 'Consulta (SOAP)', for: ['medicina', 'odontologia', 'enfermagem', 'nutricao', 'biomedicina'], fields: [text('subjective', 'Queixa e história', { rows: 4 }), ...vitals, text('objective', 'Exame físico', { rows: 3 }), short('cid10', 'CID-10'), text('assessment', 'Avaliação', { rows: 3 }), text('plan', 'Conduta', { rows: 3 }), text('prescription', 'Prescrição', { rows: 4 })], required: ['subjective', 'assessment', 'plan', 'prescription'] },
  { id: 'evolucao', version: 1, name: 'Evolução da sessão', for: null, fields: [text('demand', 'Demanda e objetivos', { rows: 3 }), text('evolution', 'Evolução', { rows: 8 }), text('procedures', 'Procedimentos adotados', { rows: 3 }), text('referral', 'Encaminhamento ou encerramento', { rows: 2 })], required: ['evolution'] },
  { id: 'med-anamnese', version: 1, name: 'Anamnese médica', for: ['medicina'], fields: [text('subjective', 'Queixa principal e história', { rows: 5 }), text('history', 'Antecedentes pessoais', { rows: 3 }), text('family', 'Antecedentes familiares', { rows: 2 }), checks('habits', 'Hábitos', ['Fuma', 'Consome álcool', 'Faz atividade física', 'Sono ruim']), ...vitals, text('objective', 'Exame físico', { rows: 3 }), short('cid10', 'CID-10'), text('assessment', 'Hipótese diagnóstica', { rows: 2 }), text('plan', 'Conduta', { rows: 3 }), text('prescription', 'Prescrição', { rows: 4 })], required: ['subjective'] },
  { id: 'odo-anamnese', version: 1, name: 'Anamnese odontológica', for: ['odontologia'], fields: [text('subjective', 'Queixa principal', { rows: 3 }), checks('risks', 'Condições de atenção', ['Hipertensão', 'Diabetes', 'Cardiopatia', 'Usa anticoagulante', 'Alergia a anestésico', 'Gestante', 'Fuma', 'Bruxismo']), text('history', 'História odontológica', { rows: 3 }), choice('hygiene', 'Higiene bucal', ['Boa', 'Regular', 'Ruim']), text('soft', 'Tecidos moles', { rows: 2 }), text('occlusion', 'Oclusão e ATM', { rows: 2 }), text('plan', 'Conduta', { rows: 3 })], required: ['subjective'] },
  { id: 'odo-procedimento', version: 1, name: 'Procedimento odontológico', for: ['odontologia'], fields: [short('teeth', 'Dentes'), text('evolution', 'O que foi feito', { rows: 5 }), short('anesthetic', 'Anestésico e quantidade'), text('materials', 'Materiais e lotes', { rows: 2 }), text('complications', 'Intercorrências', { rows: 2 }), text('plan', 'Orientações e próximo passo', { rows: 3 })], required: ['evolution'] },
  { id: 'psi-anamnese', version: 1, name: 'Avaliação de demanda', for: ['psicologia'], fields: [text('demand', 'Demanda', { rows: 4 }), text('history', 'História de vida relevante', { rows: 5 }), text('context', 'Contexto familiar, social e de trabalho', { rows: 3 }), text('previous', 'Atendimentos anteriores', { rows: 2 }), text('goals', 'Objetivos do trabalho', { rows: 3 }), text('plan', 'Plano e combinados', { rows: 3 })], required: ['demand'] },
  { id: 'psi-encerramento', version: 1, name: 'Encaminhamento ou encerramento', for: ['psicologia'], fields: [choice('reason', 'Situação', ['Alta', 'Encaminhamento', 'Interrupção pelo paciente', 'Encerramento pelo profissional']), text('evolution', 'Síntese do trabalho', { rows: 5 }), text('referral', 'Orientações e encaminhamento', { rows: 3 })], required: ['evolution'] },
  { id: 'psi-restrito', version: 1, name: 'Material restrito de avaliação', restricted: true, for: ['psicologia'], fields: [short('instrument', 'Instrumento aplicado'), text('evolution', 'Resultados e folhas de resposta', { rows: 8 }), text('analysis', 'Análise', { rows: 5 })], required: ['evolution'] },
  { id: 'fis-avaliacao', version: 1, name: 'Avaliação fisioterapêutica', for: ['fisioterapia'], fields: [text('subjective', 'Queixa principal e história', { rows: 4 }), text('history', 'Antecedentes e hábitos de vida', { rows: 2 }), body('map', 'Mapa corporal', ['Dor', 'Formigamento', 'Edema', 'Limitação', 'Cicatriz']), scale('pain', 'Dor agora (0 a 10)'), text('objective', 'Inspeção, palpação e postura', { rows: 3 }), grid('rom', 'Amplitude de movimento (graus)', JOINTS, SIDES, { min: 0, max: 360 }), grid('force', 'Força muscular (0 a 5)', FORCE, SIDES, { min: 0, max: 5 }), text('tests', 'Testes especiais', { rows: 2 }), text('assessment', 'Diagnóstico fisioterapêutico', { rows: 2 }), text('goals', 'Prognóstico e objetivos', { rows: 2 }), text('plan', 'Plano: recursos, condutas e número de sessões', { rows: 3 })], required: ['subjective', 'assessment'] },
  { id: 'fis-evolucao', version: 1, name: 'Evolução de fisioterapia', for: ['fisioterapia'], fields: [scale('pain', 'Dor na chegada (0 a 10)'), checks('conducts', 'Condutas', ['Cinesioterapia', 'Terapia manual', 'Eletroterapia', 'Termoterapia', 'Fortalecimento', 'Alongamento', 'Treino de marcha', 'Treino de equilíbrio', 'Orientações']), text('evolution', 'Evolução e resposta', { rows: 5 }), body('map', 'Mapa corporal', ['Dor', 'Formigamento', 'Edema', 'Limitação']), scale('painAfter', 'Dor na saída (0 a 10)'), text('plan', 'Próxima sessão', { rows: 2 })], required: ['evolution', 'conducts'] },
  { id: 'to-avaliacao', version: 1, name: 'Avaliação de terapia ocupacional', for: ['terapia-ocupacional'], fields: [text('demand', 'Queixa, demanda e história', { rows: 4 }), grid('daily', 'Atividades de vida diária (0 dependente, 4 independente)', ['Alimentação', 'Banho', 'Vestuário', 'Higiene', 'Mobilidade', 'Uso do banheiro'], ['Nível'], { min: 0, max: 4 }), checks('areas', 'Áreas de atenção', ['Motora', 'Sensorial', 'Cognitiva', 'Brincar e lazer', 'Escola ou trabalho', 'Participação social']), text('objective', 'Desempenho observado', { rows: 4 }), text('assessment', 'Diagnóstico terapêutico ocupacional', { rows: 2 }), text('goals', 'Objetivos', { rows: 2 }), text('plan', 'Plano', { rows: 3 })], required: ['demand'] },
  { id: 'fon-avaliacao', version: 1, name: 'Avaliação fonoaudiológica', for: ['fonoaudiologia'], fields: [text('demand', 'Queixa e história', { rows: 4 }), checks('areas', 'Áreas avaliadas', ['Linguagem', 'Fala', 'Voz', 'Motricidade orofacial', 'Deglutição', 'Audição', 'Leitura e escrita', 'Fluência']), text('objective', 'Achados', { rows: 5 }), text('assessment', 'Hipótese fonoaudiológica', { rows: 2 }), text('plan', 'Conduta, orientações e encaminhamentos', { rows: 3 })], required: ['demand', 'objective'] },
  { id: 'nut-avaliacao', version: 1, name: 'Avaliação nutricional', for: ['nutricao'], fields: [text('subjective', 'Objetivo e história', { rows: 3 }), text('routine', 'Rotina e hábitos alimentares', { rows: 4 }), ...vitals.slice(3), num('waist', 'Cintura (cm)', 0, 300, { group: VITAL }), num('hip', 'Quadril (cm)', 0, 300, { group: VITAL }), num('fat', 'Gordura (%)', 0, 80, { group: VITAL }), text('assessment', 'Diagnóstico nutricional', { rows: 2 }), text('plan', 'Conduta', { rows: 4 })], required: ['subjective'] },
  { id: 'est-avaliacao', version: 1, name: 'Avaliação estética', for: ['estetica', 'biomedicina', 'enfermagem', 'fisioterapia'], fields: [text('demand', 'Queixa e expectativa', { rows: 3 }), checks('risks', 'Contraindicações e cuidados', ['Gestante ou amamentando', 'Marca-passo', 'Isotretinoína nos últimos meses', 'Histórico de queloide', 'Herpes', 'Doença autoimune', 'Usa anticoagulante', 'Bronzeamento recente']), choice('phototype', 'Fototipo (Fitzpatrick)', ['I', 'II', 'III', 'IV', 'V', 'VI']), body('map', 'Regiões', ['Flacidez', 'Gordura', 'Mancha', 'Cicatriz', 'Linha', 'Lesão']), text('objective', 'Análise', { rows: 3 }), text('plan', 'Protocolo proposto', { rows: 3 })], required: ['demand'] },
  { id: 'est-sessao', version: 1, name: 'Sessão de estética', for: ['estetica', 'biomedicina', 'enfermagem', 'fisioterapia'], fields: [short('area', 'Região'), text('evolution', 'O que foi feito', { rows: 4 }), text('settings', 'Equipamento e parâmetros', { rows: 2 }), text('materials', 'Produtos, lotes e validade', { rows: 2 }), body('map', 'Pontos de aplicação', ['Aplicação', 'Reação']), text('complications', 'Intercorrências', { rows: 2 }), text('plan', 'Cuidados e próxima sessão', { rows: 2 })], required: ['evolution'] },
];
export const template = id => TEMPLATES.find(t => t.id === id) ?? null;
export const templatesFor = profession => TEMPLATES.filter(t => !t.for || t.for.includes(profession));

export function cleanRecordData(t, data) {
  const out = {};
  for (const f of t.fields) {
    const value = data?.[f.id], fail = m => { throw new Error(`${f.label}: ${m}`); };
    if (value === undefined || value === null || value === '') continue;
    if (f.type === 'number' || f.type === 'scale') { const n = Number(String(value).replace(',', '.')); if (!Number.isFinite(n) || n < f.min || n > f.max || (f.type === 'scale' && !Number.isInteger(n))) fail('valor fora do esperado'); out[f.id] = n; }
    else if (f.type === 'choice') { if (!f.options.includes(value)) fail('opção inválida'); out[f.id] = value; }
    else if (f.type === 'checks') { if (!Array.isArray(value) || value.some(v => !f.options.includes(v))) fail('opção inválida'); if (value.length) out[f.id] = f.options.filter(o => value.includes(o)); }
    else if (f.type === 'grid') {
      if (typeof value !== 'object' || Array.isArray(value)) fail('tabela inválida'); const g = {};
      for (const [r, cells] of Object.entries(value)) for (const [c, v] of Object.entries(cells ?? {})) { if (v === '' || v === null) continue; if (!f.rows.includes(r) || !f.cols.includes(c)) fail('linha inválida'); const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || n < f.min || n > f.max) fail(`${r}: use de ${f.min} a ${f.max}`); (g[r] ??= {})[c] = n; }
      if (Object.keys(g).length) out[f.id] = g;
    } else if (f.type === 'bodymap') {
      if (!Array.isArray(value) || value.length > 60) fail('marcas demais');
      const marks = value.map(m => { if (!['front', 'back'].includes(m?.side) || !f.kinds.includes(m.kind) || !(m.x >= 0 && m.x <= 100 && m.y >= 0 && m.y <= 100)) fail('marca inválida'); return { side: m.side, kind: m.kind, x: Math.round(m.x * 10) / 10, y: Math.round(m.y * 10) / 10 }; }); if (marks.length) out[f.id] = marks;
    } else { if (typeof value !== 'string' || value.length > (f.type === 'short' ? 200 : 40_000)) fail('texto inválido ou longo demais'); out[f.id] = value; }
  }
  return out;
}
/** Valor de um campo em texto, igual na tela, no PDF e na cópia para o paciente. */
export function fieldText(f, v) {
  const n = x => String(x).replace('.', ',');
  if (v === undefined || v === null || v === '') return '';
  if (f.type === 'number' || f.type === 'scale') return n(v);
  if (f.type === 'checks') return v.join(', ');
  if (f.type === 'grid') return f.rows.filter(r => v[r]).map(r => `${r}: ${f.cols.filter(c => v[r][c] !== undefined).map(c => f.cols.length > 1 ? `${c.toLowerCase()} ${n(v[r][c])}` : n(v[r][c])).join(', ')}`).join('\n');
  if (f.type === 'bodymap') return f.kinds.map(k => { const l = v.filter(m => m.kind === k); return l.length ? `${k}: ${['front', 'back'].map(s => { const c = l.filter(m => m.side === s).map(m => region(m)); return c.length ? `${s === 'front' ? 'frente' : 'costas'} (${[...new Set(c)].join(', ')})` : ''; }).filter(Boolean).join('; ')}` : ''; }).filter(Boolean).join('\n');
  return String(v);
}
/** Nome aproximado da região, para o mapa também poder ser lido. Na frente, a direita do paciente fica à esquerda da tela. */
export function region({ side, x, y }) {
  const mid = x > 42 && x < 58, who = (x < 50) === (side === 'front') ? 'direito' : 'esquerdo', f = who === 'direito' ? 'direita' : 'esquerda';
  if (y < 13) return 'cabeça'; if (y < 18) return 'pescoço';
  if (x < 30 || x > 70) return y < 26 ? `ombro ${who}` : y < 40 ? `braço ${who}` : y < 52 ? `antebraço ${who}` : `mão ${f}`;
  if (y < 32) return side === 'front' ? (mid ? 'tórax' : `tórax ${who}`) : (mid ? 'torácica' : `escápula ${f}`); if (y < 46) return side === 'front' ? 'abdome' : 'lombar'; if (y < 54) return side === 'front' ? 'pelve' : `glúteo ${who}`;
  if (y < 70) return `coxa ${f}`; if (y < 76) return `joelho ${who}`; if (y < 92) return `perna ${f}`; return `pé ${who}`;
}
const filled = v => Array.isArray(v) ? v.length > 0 : String(v ?? '').trim() !== '';
/** Basta um dos campos principais: a trava aqui é contra registro vazio, não contra registro curto. */
export const hasContent = (t, data) => t.required.some(id => filled(data?.[id]));
export const bmi = d => d?.weight > 0 && d?.height > 0 ? Math.round((d.weight / d.height ** 2) * 10) / 10 : null;
/** O que vira gráfico de acompanhamento. */
export const TRENDS = { weight: 'Peso (kg)', bmi: 'IMC', heartRate: 'Freq. cardíaca (bpm)', temperature: 'Temperatura (°C)', systolic: 'Pressão máxima (mmHg)', diastolic: 'Pressão mínima (mmHg)', pain: 'Dor (0 a 10)', waist: 'Cintura (cm)', fat: 'Gordura (%)' };
export function trendValues(data) { const bp = /^(\d{2,3})\s*[x/]\s*(\d{1,3})/i.exec(data?.bloodPressure ?? ''); const k = bp && Number(bp[1]) < 30 ? 10 : 1; return Object.fromEntries(Object.entries({ weight: data?.weight, bmi: bmi(data), heartRate: data?.heartRate, temperature: data?.temperature, systolic: bp ? Number(bp[1]) * k : null, diastolic: bp ? Number(bp[2]) * k : null, pain: data?.pain, waist: data?.waist, fat: data?.fat }).filter(([, v]) => typeof v === 'number')); }
