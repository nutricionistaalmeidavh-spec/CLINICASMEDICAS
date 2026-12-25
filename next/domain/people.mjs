export const digits = value => String(value ?? '').replace(/\D/g, '');
export function validCpf(value) {
  const cpf = digits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const check = n => { let sum = 0; for (let i = 0; i < n; i += 1) sum += Number(cpf[i]) * (n + 1 - i); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10]);
}
export const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
export const searchText = p => [normalize(p.name), normalize(p.socialName), digits(p.cpf), digits(p.mobile), digits(p.phone)].filter(Boolean).join(' ');

/** Profissão, conselho e, quando existe, o código da ocupação no Receita Saúde. */
export const PROFESSIONS = [
  { id: 'medicina', label: 'Médico(a)', council: 'CRM', receitaSaude: '225', template: 'soap' },
  { id: 'odontologia', label: 'Dentista', council: 'CRO', receitaSaude: '226', template: 'soap' },
  { id: 'psicologia', label: 'Psicólogo(a)', council: 'CRP', receitaSaude: '255', template: 'evolucao' },
  { id: 'fisioterapia', label: 'Fisioterapeuta', council: 'CREFITO', receitaSaude: '231', template: 'fis-evolucao' },
  { id: 'terapia-ocupacional', label: 'Terapeuta ocupacional', council: 'CREFITO', receitaSaude: '232', template: 'evolucao' },
  { id: 'fonoaudiologia', label: 'Fonoaudiólogo(a)', council: 'CREFONO', receitaSaude: '230', template: 'evolucao' },
  { id: 'enfermagem', label: 'Enfermeiro(a)', council: 'COREN', receitaSaude: null, template: 'evolucao' },
  { id: 'nutricao', label: 'Nutricionista', council: 'CRN', receitaSaude: null, template: 'evolucao' },
  { id: 'biomedicina', label: 'Biomédico(a)', council: 'CRBM', receitaSaude: null, template: 'evolucao' },
  { id: 'estetica', label: 'Esteticista', council: '', receitaSaude: null, template: 'est-sessao' },
  { id: 'outra', label: 'Outra', council: '', receitaSaude: null, template: 'evolucao' },
];
export const profession = id => PROFESSIONS.find(p => p.id === id) ?? PROFESSIONS.at(-1);
