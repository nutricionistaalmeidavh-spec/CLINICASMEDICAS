import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { Coffee, Megaphone, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import { api, useData } from '../api';
import { AppointmentPanel, setStatus } from '../kit/AppointmentPanel';
import { Empty, Loaded, Page, StatusTag, fail, longDay, useApp } from '../kit/ui';
import type { Appointment, Status } from '../types';
const since = (t: string | null) => t ? Math.max(0, Math.floor((Date.now() - new Date(t.replace(' ', 'T')).getTime()) / 60_000)) : 0;
const span = (m: number) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
/** Quadro da recepção. Atualiza sozinho, para dois balcões verem a mesma coisa. */
export function Reception() {
  const { boot, can } = useApp(), [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState(''), q = useData<{ items: Appointment[] }>(() => api.get(`/agenda?from=${boot.today}&to=${boot.today}`), [boot.today], 8000);
  const act = async (a: Appointment, s: Status) => { if (busy) return; setBusy(a.id); try { await setStatus(a, s); } catch (e) { fail(e); } await q.reload(); setBusy(''); };
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  const card = (a: Appointment) => { const late = ['scheduled', 'confirmed'].includes(a.status) ? now - (Number(a.start.slice(0, 2)) * 60 + Number(a.start.slice(3))) : 0, w = since(a.arrivedAt); return <div className="card" key={a.id} data-card={a.id}><Group justify="space-between" wrap="nowrap" align="flex-start"><button type="button" style={{ all: 'unset', cursor: 'pointer', minWidth: 0 }} onClick={() => setOpen(a.id)} onKeyDown={e => e.key === 'Enter' && setOpen(a.id)}><Text fw={650} className="cut">{a.patientName}</Text><Text fz="sm" c="dimmed">{a.start} · {a.professionalName}{a.roomName ? ` · ${a.roomName}` : ''}</Text></button><StatusTag status={a.status} /></Group>
    {a.status === 'arrived' && <Text fz="sm" mt={6} fw={w >= 20 ? 600 : 400} c={w >= 20 ? 'orange.9' : undefined}>Esperando há {span(w)}</Text>}{late > 5 && <Text fz="sm" mt={6} c="orange.9">{span(late)} de atraso</Text>}
    {can('agenda:write') && <Group gap="xs" mt="sm">{['scheduled', 'confirmed'].includes(a.status) && <><Button size="xs" loading={busy === a.id} onClick={() => act(a, 'arrived')}>Chegou</Button>{a.status === 'scheduled' && <Button size="xs" variant="light" disabled={busy === a.id} onClick={() => act(a, 'confirmed')}>Confirmou</Button>}</>}{a.status === 'arrived' && <Button size="xs" loading={busy === a.id} leftSection={<Megaphone size={14} />} onClick={() => act(a, 'called')}>Chamar</Button>}{a.status === 'called' && <Button size="xs" variant="light" loading={busy === a.id} onClick={() => act(a, 'arrived')}>Voltar para a espera</Button>}</Group>}</div>; };
  return <Page title="Recepção" sub={longDay(boot.today)}><Loaded q={q}>{d => <div className="board">{([['A chegar', ['scheduled', 'confirmed'], <Coffee size={30} key="c" />, 'Ninguém para chegar'], ['Na espera', ['arrived'], <Coffee size={30} key="e" />, 'Sala de espera vazia'], ['Chamados e em atendimento', ['called', 'in_service'], <Stethoscope size={30} key="s" />, 'Ninguém em atendimento']] as const).map(([title, st, icon, none]) => { const list = d.items.filter(a => (st as readonly string[]).includes(a.status)); if (title === 'Na espera') list.sort((a, b) => (a.arrivedAt ?? '').localeCompare(b.arrivedAt ?? '')); return <section key={title} aria-label={title}><Title order={2} fz="md" mb="xs">{title} ({list.length})</Title><Stack gap="xs">{list.length ? list.map(card) : <div className="card"><Empty icon={icon} title={none} /></div>}</Stack></section>; })}</div>}</Loaded>
    {open && <AppointmentPanel id={open} onClose={() => setOpen(null)} onChanged={() => void q.reload()} />}</Page>;
}
