import { Center, Loader, Text } from '@mantine/core';
import { CalendarDays, ChartNoAxesColumn, CircleEllipsis, DoorOpen, House, LogOut, MessageCircle, Package, PanelLeftClose, PanelLeftOpen, Settings as Gear, ShieldPlus, Users, Wallet } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorText, onAccessChange } from './api';
import { Ctx, Initials, Page } from './kit/ui';
import { Contacts, Reports, Stock } from './screens/Desk';
import { Insurance } from './screens/Insurance';
import type { License } from './screens/System';
import { MONEY_TABS, MoneyScreen, MyPayouts } from './screens/Money';
import { AgendaScreen } from './screens/Agenda';
import { Login, NewPassword, Pairing, Setup } from './screens/Entry';
import { MyDay } from './screens/MyDay';
import { PatientScreen } from './screens/Patient';
import { Patients } from './screens/Patients';
import { Reception } from './screens/Reception';
import { RecordScreen } from './screens/Record';
import { SettingsScreen } from './screens/Settings';
import type { Boot, Session } from './types';

const route = () => location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
export function App() {
  const [session, setSession] = useState<Session | null>(null), [boot, setBoot] = useState<Boot | null>(null), [path, setPath] = useState(route), [error, setError] = useState(''), [lic, setLic] = useState<License | null>(null);
  const refresh = useCallback(async () => {
    try { const s = await api.get<Session>('/session'); if (s.user && !s.user.mustChange) { setBoot(await api.get<Boot>('/bootstrap')); setLic(await api.get<License>('/license')); } else setBoot(null); setSession(s); setError(''); } catch (e) { setError(errorText(e)); }
  }, []);
  const reloadBoot = useCallback(async () => setBoot(await api.get<Boot>('/bootstrap')), []);
  useEffect(() => { void refresh(); const h = () => { setPath(route()); window.scrollTo(0, 0); }; addEventListener('hashchange', h); const off = onAccessChange(() => void refresh()); return () => { removeEventListener('hashchange', h); off(); }; }, [refresh]);
  const user = session?.user ?? null, ctx = useMemo(() => session && user && boot ? { session, user, boot, reloadBoot, can: (p: string) => user.permissions.includes(p) } : null, [session, user, boot, reloadBoot]);
  // Cada pessoa deixa o menu do seu jeito. Sem escolha feita, tela estreita já abre recolhida.
  const key = `plennus.menu.${user?.id}`, [choice, setChoice] = useState<Record<string, boolean>>({}), [narrow, setNarrow] = useState(() => innerWidth < 1200);
  useEffect(() => { const h = () => setNarrow(innerWidth < 1200); addEventListener('resize', h); return () => removeEventListener('resize', h); }, []);
  const saved = () => { try { return localStorage.getItem(key); } catch { return null; } }, mini = choice[key] ?? (saved() ? saved() === 'mini' : narrow);
  const fold = () => { setChoice({ ...choice, [key]: !mini }); try { localStorage.setItem(key, mini ? 'open' : 'mini'); } catch { /* vale só até fechar */ } };
  if (!session) return <Center h="100dvh">{error ? <Text>{error}</Text> : <Loader aria-label="Abrindo" />}</Center>;
  if (!session.paired) return <Pairing code={path[0] === 'parear' ? path[1] ?? '' : ''} done={refresh} />;
  if (session.needsSetup) return <Setup session={session} done={refresh} />;
  if (!user) return <Login session={session} done={refresh} />;
  if (user.mustChange) return <NewPassword done={refresh} />;
  if (!ctx) return <Center h="100dvh"><Loader aria-label="Abrindo" /></Center>;
  const items = [['dia', 'Meu dia', House, true], ['agenda', 'Agenda', CalendarDays, true], ['recepcao', 'Recepção', DoorOpen, ['admin', 'reception', 'manager'].includes(user.role)], ['pacientes', 'Pacientes', Users, true], ['financeiro', MONEY_TABS.filter(t => ctx.can(t[2])).length > 2 ? 'Financeiro' : 'Caixa', Wallet, ctx.can('cash:use')], ['repasses', 'Meus repasses', Wallet, ctx.can('payouts:own') && Boolean(user.professionalId)], ['contatos', 'Contatos', MessageCircle, ctx.can('crm:use')], ['convenios', 'Convênios', ShieldPlus, ctx.can('insurance:use')], ['estoque', 'Estoque', Package, ctx.can('stock:write')], ['relatorios', 'Relatórios', ChartNoAxesColumn, ctx.can('reports:read')], ['ajustes', 'Ajustes', Gear, true]] as const;
  const at = path[0] || 'dia', seen = items.filter(i => i[3]), link = ([k, label, I]: readonly [string, string, typeof House, ...unknown[]], on = at === k || (k === 'pacientes' && at === 'registro')) => <a key={k} className="nav" title={mini ? label : undefined} href={`#/${k}`} aria-current={on ? 'page' : undefined}><I size={20} aria-hidden /><span className="label">{label}</span></a>;
  // No celular cabem cinco. A recepção abre o caixa muito mais do que a lista de pacientes, que a busca já resolve.
  const order = user.role === 'manager' ? ['dia', 'agenda', 'financeiro', 'relatorios'] : user.role === 'professional' ? ['dia', 'agenda', 'pacientes', 'ajustes'] : ['dia', 'agenda', 'recepcao', 'financeiro'], fits = seen.length <= 5, main = fits ? seen : seen.filter(i => order.includes(i[0])), rest = seen.filter(i => !main.includes(i)), nav = seen.map(i => link(i));
  const logout = async () => { await api.post('/logout').catch(() => {}); location.hash = ''; await refresh(); };
  return <Ctx.Provider value={ctx}><div className={`shell ${mini ? 'mini' : ''}`}>
    <aside className="side"><div className="brand"><img src="/icon.svg" width={34} height={34} alt="" /><span className="label">{ctx.boot.settings.clinicName}</span></div>
      <nav className="links" aria-label="Principal">{nav}</nav>
      <div className="me" title={`${user.displayName}, ${session.roles[user.role]}`}><Initials name={user.displayName} size={38} /><div className="who label"><Text fz="sm" fw={600}>{user.displayName}</Text><Text fz="xs" c="dimmed">{session.roles[user.role]}</Text></div></div>
      <button className="nav" title={mini ? 'Sair' : undefined} onClick={logout}><LogOut size={20} aria-hidden /><span className="label">Sair</span></button>
      <button className="nav" title={mini ? 'Abrir menu' : undefined} aria-expanded={!mini} onClick={fold}>{mini ? <PanelLeftOpen size={20} aria-hidden /> : <PanelLeftClose size={20} aria-hidden />}<span className="label">{mini ? 'Abrir menu' : 'Recolher menu'}</span></button></aside>
    <main className="main">{lic && (!lic.ok || (lic.mode === 'trial' && lic.daysLeft! <= 5)) && <div className="offer wide" role="status" style={{ marginBottom: 18 }}><Text fw={600}>{lic.mode === 'trial' ? `O período de teste termina ${lic.daysLeft === 1 ? 'hoje' : `em ${lic.daysLeft} dias`}` : lic.mode === 'expired' ? 'A licença venceu. O sistema está só para consulta e backup.' : 'O período de teste acabou. O sistema está só para consulta e backup.'}</Text>{ctx.can('license:manage') && !session.lan && <a href="#/ajustes/licenca">Ativar a licença</a>}</div>}<div className="wide" key={path.slice(0, 2).join('/')}>
      {at === 'agenda' ? <AgendaScreen /> : at === 'recepcao' ? <Reception /> : at === 'pacientes' ? path[1] ? <PatientScreen id={path[1]} /> : <Patients /> : at === 'registro' && path[1] ? <RecordScreen id={path[1]} /> : at === 'financeiro' && ctx.can('cash:use') ? <MoneyScreen tab={path[1]} /> : at === 'repasses' && ctx.can('payouts:own') ? <MyPayouts /> : at === 'contatos' && ctx.can('crm:use') ? <Contacts /> : at === 'convenios' && ctx.can('insurance:use') ? <Insurance /> : at === 'estoque' ? <Stock /> : at === 'relatorios' && ctx.can('reports:read') ? <Reports /> : at === 'mais' ? <Page title="Mais"><div className="card flush more">{rest.map(i => link(i, false))}</div></Page> : at === 'ajustes' ? <SettingsScreen tab={path[1]} logout={logout} /> : <MyDay />}
    </div></main>
    <nav className="bottom" aria-label="Principal">{main.map(i => link(i))}{!fits && link(['mais', 'Mais', CircleEllipsis], at === 'mais' || rest.some(i => i[0] === at))}</nav>
  </div></Ctx.Provider>;
}
