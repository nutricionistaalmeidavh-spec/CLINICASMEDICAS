import { Center, Loader, Text } from '@mantine/core';
import { CalendarDays, DoorOpen, House, LogOut, Settings as Gear, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorText, onAccessChange } from './api';
import { Ctx, Initials } from './kit/ui';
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
  const [session, setSession] = useState<Session | null>(null), [boot, setBoot] = useState<Boot | null>(null), [path, setPath] = useState(route), [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try { const s = await api.get<Session>('/session'); if (s.user && !s.user.mustChange) setBoot(await api.get<Boot>('/bootstrap')); else setBoot(null); setSession(s); setError(''); } catch (e) { setError(errorText(e)); }
  }, []);
  const reloadBoot = useCallback(async () => setBoot(await api.get<Boot>('/bootstrap')), []);
  useEffect(() => { void refresh(); const h = () => { setPath(route()); window.scrollTo(0, 0); }; addEventListener('hashchange', h); const off = onAccessChange(() => void refresh()); return () => { removeEventListener('hashchange', h); off(); }; }, [refresh]);
  const user = session?.user ?? null, ctx = useMemo(() => session && user && boot ? { session, user, boot, reloadBoot, can: (p: string) => user.permissions.includes(p) } : null, [session, user, boot, reloadBoot]);
  if (!session) return <Center h="100dvh">{error ? <Text>{error}</Text> : <Loader aria-label="Abrindo" />}</Center>;
  if (!session.paired) return <Pairing code={path[0] === 'parear' ? path[1] ?? '' : ''} done={refresh} />;
  if (session.needsSetup) return <Setup session={session} done={refresh} />;
  if (!user) return <Login session={session} done={refresh} />;
  if (user.mustChange) return <NewPassword done={refresh} />;
  if (!ctx) return <Center h="100dvh"><Loader aria-label="Abrindo" /></Center>;
  const items = [['dia', 'Meu dia', House, true], ['agenda', 'Agenda', CalendarDays, true], ['recepcao', 'Recepção', DoorOpen, ['admin', 'reception', 'manager'].includes(user.role)], ['pacientes', 'Pacientes', Users, true], ['ajustes', 'Ajustes', Gear, true]] as const;
  const at = path[0] || 'dia', nav = items.filter(i => i[3]).map(([k, label, I]) => <a key={k} className="nav" href={`#/${k}`} aria-current={at === k || (k === 'pacientes' && at === 'registro') ? 'page' : undefined}><I size={19} aria-hidden /><span>{label}</span></a>);
  const logout = async () => { await api.post('/logout').catch(() => {}); location.hash = ''; await refresh(); };
  return <Ctx.Provider value={ctx}><div className="shell">
    <header className="top"><div className="brand"><img src="/icon.svg" width={32} height={32} alt="" /><span className="cut">{ctx.boot.settings.clinicName}</span></div><nav className="links" aria-label="Principal">{nav}</nav>
      <div className="me" title={`${user.displayName}, ${session.roles[user.role]}`}><Initials name={user.displayName} /><div className="who"><Text fz="sm" fw={600} className="cut">{user.displayName}</Text><Text fz="xs" c="dimmed">{session.roles[user.role]}</Text></div><button className="nav" onClick={logout}><LogOut size={18} aria-hidden /><span>Sair</span></button></div></header>
    <main className="main"><div className="wide" key={path.slice(0, 2).join('/')}>
      {at === 'agenda' ? <AgendaScreen /> : at === 'recepcao' ? <Reception /> : at === 'pacientes' ? path[1] ? <PatientScreen id={path[1]} /> : <Patients /> : at === 'registro' && path[1] ? <RecordScreen id={path[1]} /> : at === 'ajustes' ? <SettingsScreen tab={path[1]} logout={logout} /> : <MyDay />}
    </div></main>
    <nav className="bottom" aria-label="Principal">{nav}</nav>
  </div></Ctx.Provider>;
}
