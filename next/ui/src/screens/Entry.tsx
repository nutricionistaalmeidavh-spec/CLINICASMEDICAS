import { Alert, Button, List, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { Database } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../api';
import { ErrorBox, useBusy } from '../kit/ui';
import type { Session } from '../types';

/** Desenho da grade da agenda: [coluna, topo, altura, tom]. Só enfeite, por isso fora da leitura de tela. */
const ART: [number, number, number, string][] = [[0, 0, 96, 'a'], [0, 112, 150, 'b'], [0, 278, 70, 'c'], [1, 40, 130, 'c'], [1, 186, 86, 'd'], [1, 288, 120, 'a'], [2, 0, 64, 'c'], [2, 80, 120, 'a'], [2, 216, 96, 'b'], [2, 328, 80, 'c']];
const Frame = ({ title, sub, onSubmit, children }: { title: string; sub: ReactNode; onSubmit: () => void; children: ReactNode }) => <div className="entry"><div className="entry-art" aria-hidden><img src="/icon-claro.svg" width={48} height={48} alt="" /><div className="blocks">{ART.map(([c, y, h, t]) => <i key={`${c}-${y}`} className={t} style={{ left: `${c * 33.8}%`, top: y, height: h }} />)}<b /></div><p>Agenda, recepção e prontuário da clínica no mesmo lugar.</p></div><form onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}><Stack><img src="/icon.svg" width={48} height={48} alt="" /><div><Title order={1} fz={30} lh={1.2} lts="-0.02em">{title}</Title><Text c="dimmed" mt={6} component="div">{sub}</Text></div>{children}</Stack></form></div>;
const LEN = 'Pelo menos 10 caracteres';
export function Login({ session, done }: { session: Session; done: () => Promise<void> }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [c, setC] = useState(''), b = useBusy();
  return <Frame title={session.clinicName || 'ArtiSys Clínica'} sub="Entre com seu usuário." onSubmit={() => b.run(async () => { await api.read('/login', { username: u, password: p, code: c }); await done(); })}>
    {session.demo && <Alert color="blue">Demonstração com dados fictícios. Usuários: admin, gestao, recepcao, ana, bruno, clara e edson. Senha: demonstracao</Alert>}
    <TextInput label="Usuário" value={u} onChange={e => setU(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required /><PasswordInput label="Senha" value={p} onChange={e => setP(e.target.value)} autoComplete="current-password" required />{session.remote && <TextInput label="Código do aplicativo autenticador" inputMode="numeric" autoComplete="one-time-code" value={c} onChange={e => setC(e.target.value)} required maxLength={7} />}
    <ErrorBox>{b.error}</ErrorBox><Button type="submit" size="md" loading={b.busy}>Entrar</Button></Frame>;
}
export function NewPassword({ done }: { done: () => Promise<void> }) {
  const [v, set] = useState({ current: '', next: '', again: '' }), b = useBusy(), on = (k: keyof typeof v) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return <Frame title="Crie sua senha" sub="A senha atual é provisória ou antiga. Escolha uma só sua para continuar." onSubmit={() => b.run(async () => { if (v.next !== v.again) throw new Error('As duas senhas novas não são iguais'); await api.read('/password', v); await done(); })}>
    <PasswordInput label="Senha atual" value={v.current} onChange={on('current')} autoComplete="current-password" required /><PasswordInput label="Senha nova" description={LEN} value={v.next} onChange={on('next')} autoComplete="new-password" required minLength={10} /><PasswordInput label="Repita a senha nova" value={v.again} onChange={on('again')} autoComplete="new-password" required />
    <ErrorBox>{b.error}</ErrorBox><Button type="submit" size="md" loading={b.busy}>Salvar senha</Button></Frame>;
}
export function Pairing({ code, done }: { code: string; done: () => Promise<void> }) {
  const [c, setC] = useState(code), [name, setName] = useState(''), b = useBusy();
  return <Frame title="Autorizar este aparelho" sub="No computador da clínica, abra Ajustes, Aparelhos e gere um código. Ele vale por dez minutos." onSubmit={() => b.run(async () => { await api.read('/pair', { code: c, name }); location.hash = ''; await done(); })}>
    <TextInput label="Código" value={c} onChange={e => setC(e.target.value.toUpperCase())} autoComplete="off" required maxLength={12} /><TextInput label="Nome do aparelho" placeholder="Celular da recepção" value={name} onChange={e => setName(e.target.value)} required maxLength={60} />
    <ErrorBox>{b.error}</ErrorBox><Button type="submit" size="md" loading={b.busy}>Autorizar</Button></Frame>;
}
const TABLES: Record<string, string> = { pacientes: 'Pacientes', profissionais: 'Profissionais', usuarios: 'Usuários', agenda: 'Agendamentos', prontuario_atendimentos: 'Registros clínicos', prontuario_adendos: 'Adendos', documentos_emitidos: 'Documentos', arquivos_clinicos: 'Arquivos', consentimentos: 'Consentimentos', procedimentos: 'Procedimentos', documentos_templates: 'Modelos', grade_horarios: 'Horários', caixa: 'Movimentos de caixa', repasses: 'Repasses', convenios: 'Convênios', financeiro_lancamentos: 'Lançamentos financeiros', estoque_itens: 'Itens de estoque', estoque_movimentos: 'Movimentos de estoque', procedimento_estoque: 'Materiais por procedimento', crm_pacientes: 'Contatos combinados', crm_interacoes: 'Histórico de contatos', crm_oportunidades: 'Oportunidades', exames_laboratoriais: 'Exames', exames_resultados: 'Resultados de exame', pendencias_clinicas: 'Tarefas clínicas', odontograma_condicoes: 'Marcações do odontograma', odontograma_elementos: 'Dentes extranumerários', planos_tratamento: 'Planos de tratamento', plano_tratamento_itens: 'Itens de tratamento', orcamentos_odontologicos: 'Orçamentos' };
export function LegacyReport({ r }: { r: any }) {
  const wait = Object.keys(r.waiting ?? {}).length;
  return <Stack gap="xs"><List spacing={4} fz="sm">{Object.entries(r.counts as Record<string, { found: number; migrated: number }>).map(([k, c]) => <List.Item key={k}>{TABLES[k] ?? k}: <b>{c.migrated}</b> de {c.found}</List.Item>)}</List>
    {r.problems.length > 0 && <details><summary>{r.problems.length} {r.problems.length === 1 ? 'item precisa' : 'itens precisam'} de atenção</summary><List fz="sm" mt={6}>{r.problems.slice(0, 200).map((p: any, i: number) => <List.Item key={i}>{TABLES[p.table] ?? p.table}, nº {p.id}: {p.message}</List.Item>)}</List></details>}
    {wait > 0 && <Text fz="sm" c="dimmed">O histórico de mensagens de WhatsApp continua guardado só na cópia do sistema antigo.</Text>}</Stack>;
}
export function Setup({ session, done }: { session: Session; done: () => Promise<void> }) {
  const [v, set] = useState({ clinicName: '', displayName: '', username: '', password: '', again: '' }), [skip, setSkip] = useState(false), [report, setReport] = useState<any>(null), b = useBusy();
  const on = (k: keyof typeof v) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  if (report) return <Frame title="Dados trazidos" sub="Confira os totais. Seu usuário e sua senha são os mesmos do sistema antigo." onSubmit={() => void done()}><LegacyReport r={report} /><Button type="submit" size="md">Continuar</Button></Frame>;
  if (session.legacyFound && !skip) return <Frame title="Encontrei o sistema antigo" sub="Os dados dele podem vir para cá. O sistema antigo não é alterado, e uma cópia é guardada antes." onSubmit={() => b.run(async () => setReport(await api.read('/legacy/import', {})))}>
    <ErrorBox>{b.error}</ErrorBox><Button type="submit" size="md" loading={b.busy} leftSection={<Database size={18} />}>Trazer meus dados</Button><Button variant="subtle" onClick={() => setSkip(true)} disabled={b.busy}>Começar do zero</Button></Frame>;
  return <Frame title="Vamos preparar a clínica" sub="Crie a conta do administrador. Ela cadastra a equipe e cuida do backup." onSubmit={() => b.run(async () => { if (v.password !== v.again) throw new Error('As duas senhas não são iguais'); await api.read('/setup', v); location.hash = '#/ajustes'; await done(); })}>
    <TextInput label="Nome da clínica" value={v.clinicName} onChange={on('clinicName')} required autoFocus maxLength={120} /><TextInput label="Seu nome" value={v.displayName} onChange={on('displayName')} autoComplete="name" required maxLength={120} /><TextInput label="Usuário" description="Letras e números, sem espaço" value={v.username} onChange={on('username')} autoCapitalize="none" autoComplete="username" required />
    <PasswordInput label="Senha" description={LEN} value={v.password} onChange={on('password')} autoComplete="new-password" required minLength={10} /><PasswordInput label="Repita a senha" value={v.again} onChange={on('again')} autoComplete="new-password" required />
    <ErrorBox>{b.error}</ErrorBox><Button type="submit" size="md" loading={b.busy}>Criar e entrar</Button></Frame>;
}
