import { Alert, Button, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { CalendarCheck, FilePen, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { api, useData } from '../api';
import { AppointmentPanel, attend } from '../kit/AppointmentPanel';
import { Empty, Loaded, Page, StatusTag, dayTime, fail, go, longDay, useApp } from '../kit/ui';
import type { Appointment } from '../types';
type Data = { items: Appointment[]; drafts: { id: string; patientName: string; occurredAt: string }[]; notices: { id: string; reason: string; createdAt: string; operator: string; patientId: string; patientName: string }[]; waiting: number };
export function MyDay() {
  const { boot, user, can } = useApp(), [open, setOpen] = useState<string | null>(null), pro = user.role === 'professional';
  const q = useData<Data>(async () => { const [a, drafts, notices] = await Promise.all([api.get(`/agenda?from=${boot.today}&to=${boot.today}`), can('records:read') ? api.get('/records/drafts') : [], pro ? api.get('/notices') : []]); return { ...a, drafts, notices }; }, [boot.today], 15_000);
  const first = !boot.professionals.length && can('team:write');
  return <Page title={`Olá, ${user.displayName}`} sub={longDay(boot.today)}><Loaded q={q}>{d => {
    const live = d.items.filter(a => !['cancelled', 'no_show'].includes(a.status)), n = (...s: string[]) => live.filter(a => s.includes(a.status)).length;
    return <Stack>
      {d.notices.map(x => <Alert key={x.id} color="orange" icon={<ShieldAlert />} title="Acesso emergencial a um prontuário seu"><Text fz="sm">{x.operator} abriu o prontuário de {x.patientName} em {dayTime(x.createdAt)}. Motivo: {x.reason}</Text><Button mt="xs" size="xs" variant="white" onClick={async () => { try { await api.post(`/notices/${x.id}/seen`); await q.reload(); } catch (e) { fail(e); } }}>Ciente</Button></Alert>)}
      {first && <Alert title="Falta pouco para começar"><Text fz="sm">Cadastre os profissionais e os horários deles. Depois a agenda já funciona.</Text><Button mt="xs" size="xs" onClick={() => go('ajustes/equipe')}>Cadastrar profissionais</Button></Alert>}
      <SimpleGrid cols={{ base: 2, sm: 4 }}>{[['Marcados', live.length], ['Na espera', n('arrived', 'called')], ['Em atendimento', n('in_service')], ['Atendidos', n('done')]].map(([l, v]) => <div className="card" key={l}><Text fz={28} fw={700} lh={1.1}>{v}</Text><Text fz="sm" c="dimmed">{l}</Text></div>)}</SimpleGrid>
      {d.drafts.length > 0 && <section><Title order={2} fz="lg" mb="xs">Registros para finalizar</Title><div className="card flush">{d.drafts.map(r => <a className="row" key={r.id} href={`#/registro/${r.id}`}><FilePen size={18} aria-hidden /><div className="grow"><Text fw={600}>{r.patientName}</Text><Text fz="sm" c="dimmed">{dayTime(r.occurredAt)}</Text></div><Text fz="sm" fw={600} c="sage.7">Continuar</Text></a>)}</div></section>}
      <section><Title order={2} fz="lg" mb="xs">{pro ? 'Sua agenda de hoje' : 'Agenda de hoje'}</Title><div className="card flush">{live.length ? live.map(a => <Group key={a.id} className="row" wrap="nowrap"><button type="button" style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 12, flex: 1, minWidth: 0 }} onClick={() => setOpen(a.id)} onKeyDown={e => e.key === 'Enter' && setOpen(a.id)}><span className="hour">{a.start}</span><span className="grow"><Text fw={600} className="cut">{a.patientName}</Text><Text fz="sm" c="dimmed" className="cut">{[pro ? null : a.professionalName, a.procedureName ?? (a.kind === 'return' ? 'Retorno' : 'Consulta'), a.roomName].filter(Boolean).join(' · ')}</Text></span></button><StatusTag status={a.status} />
        {pro && ['arrived', 'called', 'in_service'].includes(a.status) && <Button size="xs" onClick={() => attend(a).catch(fail)}>{a.status === 'in_service' ? 'Continuar' : 'Atender'}</Button>}</Group>) : <Empty icon={<CalendarCheck size={34} />} title="Nada marcado para hoje" />}</div></section>
      {open && <AppointmentPanel id={open} onClose={() => setOpen(null)} onChanged={() => void q.reload()} />}
    </Stack>; }}</Loaded></Page>;
}
