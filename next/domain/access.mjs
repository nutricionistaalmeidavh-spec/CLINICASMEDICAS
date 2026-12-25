/** Quem pode o quê. A tela só esconde; o servidor confere cada pedido com estas regras. */
export const ROLES = { admin: 'Administrador', manager: 'Gestão', professional: 'Profissional', reception: 'Recepção' };
const ALL = ['admin', 'manager', 'professional', 'reception'];
export const POLICY = {
  'settings:read': ALL, 'settings:write': ['admin'], 'team:read': ALL, 'team:write': ['admin'],
  'operators:manage': ['admin'], 'audit:read': ['admin'], 'backup:manage': ['admin'], 'devices:manage': ['admin'], 'emergency:open': ['admin'],
  'agenda:read': ALL, 'agenda:write': ['admin', 'reception', 'professional'], 'block:write': ['admin', 'reception', 'professional'],
  'patients:read': ALL, 'patients:write': ['admin', 'reception', 'professional'], 'patients:import': ['admin'],
  'consents:write': ['admin', 'reception', 'professional'],
  'records:read': ['professional'], 'records:write': ['professional'], 'documents:write': ['professional'],
  'templates:write': ['admin'],
  // Dinheiro. A recepção cuida do caixa e do que há a receber; o resto é da gestão.
  'cash:use': ['admin', 'manager', 'reception'], 'receivables:read': ['admin', 'manager', 'reception'],
  'quotes:read': ALL, 'quotes:write': ['admin', 'reception', 'professional'], 'packages:write': ['admin', 'reception'],
  'charges:manage': ['admin', 'manager'], 'cash:history': ['admin', 'manager'],
  'expenses:use': ['admin', 'manager'], 'payouts:use': ['admin', 'manager'], 'payouts:own': ['professional'], 'result:read': ['admin', 'manager'], 'rs:use': ['admin', 'manager'],
  'invoices:use': ['admin', 'manager'], 'fiscal:setup': ['admin'],
  'crm:use': ['admin', 'manager', 'reception'], 'reports:read': ['admin', 'manager'],
  'license:manage': ['admin'], 'insurance:use': ['admin', 'manager', 'reception'],
  'stock:read': ALL, 'stock:write': ['admin', 'manager', 'reception'],
};
/** O que o administrador pode liberar para a recepção. Registro clínico não está aqui, e não pode estar. */
export const GRANTS = { expenses: ['expenses:use'], payouts: ['payouts:use'], result: ['result:read', 'cash:history'], rs: ['rs:use'] };
export const can = (role, permission, grants = {}) => (POLICY[permission] ?? []).includes(role)
  || (role === 'reception' && Object.keys(GRANTS).some(k => grants[k] === true && GRANTS[k].includes(permission)));
export const permissionsFor = (role, grants = {}) => Object.keys(POLICY).filter(p => can(role, p, grants));

/**
 * Leitura de um registro clínico.
 * O autor sempre lê o que escreveu. Compartilhar é escolha da clínica, vale só para quem atende
 * o paciente e nunca inclui psicologia. Fora disso, só com acesso emergencial aberto.
 */
export function canReadRecord({ viewerProfessionalId, authorProfessionalId, authorProfession, linked, shareRecords, emergency, restricted = false }) {
  // Material de avaliação psicológica é de acesso exclusivo do psicólogo (Resolução CFP 1/2009). Nem a emergência abre.
  if (restricted) return Boolean(viewerProfessionalId) && viewerProfessionalId === authorProfessionalId;
  if (emergency) return true;
  if (!viewerProfessionalId) return false;
  if (viewerProfessionalId === authorProfessionalId) return true;
  return Boolean(shareRecords && linked && authorProfession !== 'psicologia');
}
