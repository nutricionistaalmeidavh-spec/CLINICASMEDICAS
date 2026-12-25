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
};
export const can = (role, permission) => (POLICY[permission] ?? []).includes(role);
export const permissionsFor = role => Object.keys(POLICY).filter(p => can(role, p));

/**
 * Leitura de um registro clínico.
 * O autor sempre lê o que escreveu. Compartilhar é escolha da clínica, vale só para quem atende
 * o paciente e nunca inclui psicologia. Fora disso, só com acesso emergencial aberto.
 */
export function canReadRecord({ viewerProfessionalId, authorProfessionalId, authorProfession, linked, shareRecords, emergency }) {
  if (emergency) return true;
  if (!viewerProfessionalId) return false;
  if (viewerProfessionalId === authorProfessionalId) return true;
  return Boolean(shareRecords && linked && authorProfession !== 'psicologia');
}
