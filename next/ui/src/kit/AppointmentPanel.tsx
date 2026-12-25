import { Button, Checkbox, Drawer, Group, Stack, Text, Textarea } from '@mantine/core';
import { CalendarClock, ExternalLink, FileText, MessageCircle, ShieldPlus, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, useData } from '../api';
import type { Appointment, Status } from '../types';
import { GuideForm } from '../screens/Insurance';
import { ReceiveDialog } from './Money';
import { AppointmentForm, Scope } from './AppointmentForm';
import { Dialog, ErrorBox, StatusTag, fail, go, longDay, money, ok, useApp, useBusy } from './ui';

/** Ação principal de cada situação, igual na agenda, na recepção e em Meu dia. */
export const NEXT: Partial<Record<Status, [Status, string][]>> = {
  scheduled: [['arrived', 'Chegou'], ['confirmed', 'Confirmou']], confirmed: [['arrived', 'Chegou']], arrived: [['called', 'Chamar']], called: [['arrived', 'Voltar para a espera']], in_service: [], done: [], no_show: [['scheduled', 'Desfazer falta']], cancelled: [['scheduled', 'Remarcar neste horário']] };
export const setStatus = (a: Appointment, status: Status, extra = {}) => api.post<Appointment & { changed: number }>(`/appointments/${a.id}/status`, { status, revision: a.revision, ...extra });
/** Começa o atendimento e já abre o registro ligado a ele. */
export async function attend(a: Appointment) { if (['arrived', 'called'].includes(a.status)) await setStatus(a, 'in_service'); const r = await api.post('/records', { appointmentId: a.id }); go(`registro/${r.id}`); }

/** `fixed` deixa o painel ao lado da agenda; sem ele, abre por cima. `rev` muda quando a lista recebe versão nova. */
export function AppointmentPanel({ id, onClose, onChanged, fixed = false, rev = 0 }: { id: string; onClose: () => void; onChanged: () => void; fixed?: boolean; rev?: number }) {
  const { boot, user, can } = useApp(), [a, setA] = useState<Appointment | null>(null), [edit, setEdit] = useState(false), [end, setEnd] = useState<'cancelled' | 'no_show' | null>(null), [pay, setPay] = useState<string | null>(null), [guide, setGuide] = useState(false), b = useBusy(), msg = useData<{ ready: boolean; items: { id: string; status: string; error: string; answer: string }[] }>(() => api.get(`/appointments/${id}/messages`), [id, rev]);
  const load = () => api.get<Appointment>(`/appointments/${id}`).then(setA).catch(e => { fail(e); onClose(); });
  useEffect(() => { void load(); // eslint-disable-next-line
  }, [id, rev]);
  const act = (s: Status) => b.run(async () => { setA(await setStatus(a!, s)); onChanged(); }, e => { if (e.code === 'STALE') { void load(); onChanged(); } });
  if (!a) return null;
  const today = a.date === boot.today, w = can('agenda:write'), mine = a.professionalId === user.professionalId, live = ['scheduled', 'confirmed', 'arrived'].includes(a.status);
  const body = <Stack>
    <Group gap="xs"><StatusTag status={a.status} />{a.overbooked && <Text fz="sm">Encaixe</Text>}{a.seriesId && <Text fz="sm">Faz parte de uma série</Text>}</Group>
    <div><Text fw={600}>{longDay(a.date)}, {a.start} às {a.end}</Text><Text fz="sm">{a.professionalName}{a.roomName ? ` · ${a.roomName}` : ''}</Text><Text fz="sm" c="dimmed">{a.procedureName ?? (a.kind === 'return' ? 'Retorno' : 'Consulta')} · {a.kind === 'return' ? 'sem cobrança' : money(a.priceCents)}{['no_show', 'cancelled'].includes(a.status) ? a.charge ? ' · será cobrado' : ' · não será cobrado' : ''}</Text></div>
    {a.patientPhone && <Text fz="sm">Telefone: <a href={`tel:${a.patientPhone.replace(/[^\d+]/g, '')}`}>{a.patientPhone}</a></Text>}{a.notes && <Text className="card pre" fz="sm">{a.notes}</Text>}{a.cancelReason && <Text fz="sm">Motivo: {a.cancelReason}</Text>}
    <ErrorBox>{b.error}</ErrorBox>
    {mine && can('records:write') && ['arrived', 'called', 'in_service', 'done'].includes(a.status) && <Button leftSection={<FileText size={18} />} loading={b.busy} onClick={() => b.run(() => attend(a))}>{a.status === 'done' || a.recordStatus ? 'Abrir registro' : 'Iniciar atendimento'}</Button>}
    {w && (NEXT[a.status] ?? []).filter(([s]) => today || !['arrived', 'called'].includes(s)).map(([s, label], i) => <Button key={s} variant={i || mine ? 'light' : 'filled'} loading={b.busy} onClick={() => act(s)}>{label}</Button>)}
    {w && a.status === 'in_service' && !mine && <Button variant="light" loading={b.busy} onClick={() => act('done')}>Concluir atendimento</Button>}
    {w && live && <Button variant="default" leftSection={<CalendarClock size={18} />} onClick={() => setEdit(true)}>Remarcar ou alterar</Button>}
    {can('cash:use') && a.kind !== 'return' && a.priceCents > 0 && !['no_show', 'cancelled'].includes(a.status) && <Button variant="default" leftSection={<Wallet size={18} />} loading={b.busy} onClick={() => b.run(async () => setPay((await api.post(`/appointments/${a.id}/charge`)).id))}>Receber</Button>}
    {msg.data?.items[0] && <Text fz="sm">WhatsApp: {msg.data.items[0].answer === 'yes' ? 'o paciente confirmou' : msg.data.items[0].answer === 'no' ? 'o paciente avisou que não vem' : { sending: 'enviando', sent: 'enviado', delivered: 'entregue', read: 'lido', failed: `não enviado. ${msg.data.items[0].error}` }[msg.data.items[0].status]}</Text>}
    {w && msg.data?.ready && ['scheduled', 'confirmed'].includes(a.status) && (!msg.data.items.length || msg.data.items[0].status === 'failed') && <Button variant="default" leftSection={<MessageCircle size={18} />} loading={b.busy} onClick={() => b.run(async () => { await api.post(`/appointments/${a.id}/confirm-message`); ok('Mensagem enviada'); await msg.reload(); })}>Pedir confirmação</Button>}
    {can('insurance:use') && a.status === 'done' && a.kind !== 'return' && <Button variant="default" leftSection={<ShieldPlus size={18} />} onClick={() => setGuide(true)}>Fazer guia do convênio</Button>}
    <Button variant="default" leftSection={<ExternalLink size={18} />} onClick={() => go(`pacientes/${a.patientId}`)}>Ficha do paciente</Button>
    {w && live && <Group grow><Button variant="subtle" color="red" onClick={() => setEnd('no_show')} disabled={a.status === 'arrived'}>Faltou</Button><Button variant="subtle" color="red" onClick={() => setEnd('cancelled')}>Desmarcar</Button></Group>}
  </Stack>;
  return <>{fixed ? <section className="glass detail" aria-label="Atendimento escolhido"><Text fz={21} fw={600} lh={1.2}>{a.patientName}</Text>{body}</section> : <Drawer opened={!edit && !end && !pay && !guide} onClose={onClose} position="right" title={<Text fw={700} fz="lg">{a.patientName}</Text>} closeButtonProps={{ 'aria-label': 'Fechar' }}>{body}</Drawer>}
    {edit && <AppointmentForm edit={a} onClose={() => setEdit(false)} onSaved={x => { setA(x); setEdit(false); onChanged(); }} />}
    {pay && <ReceiveDialog id={pay} onClose={() => setPay(null)} onChanged={onChanged} />}
    {guide && <GuideForm a={a} onClose={() => setGuide(false)} onSaved={() => { setGuide(false); onChanged(); }} />}
    {end && <EndDialog a={a} to={end} onClose={() => setEnd(null)} onDone={x => { setA(x); setEnd(null); onChanged(); }} />}</>;
}
function EndDialog({ a, to, onClose, onDone }: { a: Appointment; to: 'cancelled' | 'no_show'; onClose: () => void; onDone: (a: Appointment) => void }) {
  const [reason, setReason] = useState(''), [scope, setScope] = useState('one'), [charge, setCharge] = useState(false), [rule, setRule] = useState<{ cancelled: boolean; no_show: boolean; noticeHours: number } | null>(null), [ready, setReady] = useState(false), b = useBusy();
  useEffect(() => { api.get(`/appointments/${a.id}/absence`).then(r => { setRule(r); setCharge(r[to]); }).catch(() => {}).finally(() => setReady(true)); }, [a.id, to]);
  // Sem a regra carregada, a tela não opina: quem decide a cobrança é o servidor.
  const free = a.kind === 'return' || !rule;
  return <Dialog open onClose={onClose} title={to === 'cancelled' ? 'Desmarcar atendimento' : 'Registrar falta'}><form onSubmit={e => { e.preventDefault(); void b.run(async () => { const r = await setStatus(a, to, { reason, scope, ...(free || scope !== 'one' ? {} : { charge }) }); ok(to === 'cancelled' ? r.changed > 1 ? `${r.changed} atendimentos desmarcados` : 'Atendimento desmarcado' : 'Falta registrada'); onDone(r); }); }}><Stack>
    <Text>{a.patientName}, {a.date.split('-').reverse().join('/')} às {a.start}</Text>
    {to === 'cancelled' && a.seriesId && <Scope value={scope} onChange={setScope} />}{to === 'cancelled' && <Textarea label="Motivo" value={reason} onChange={e => setReason(e.target.value)} required maxLength={300} autosize minRows={2} data-autofocus />}
    {!free && scope === 'one' && <Checkbox label={`Cobrar ${money(a.priceCents)} mesmo assim`} checked={charge} onChange={e => setCharge(e.target.checked)} description={rule?.[to] ? to === 'no_show' ? 'Pela regra deste profissional, falta é cobrada.' : `Pela regra deste profissional, desmarcar com menos de ${rule.noticeHours} horas é cobrado.` : 'Pela regra atual, não é cobrado.'} />}
    <ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={onClose}>Voltar</Button><Button type="submit" color="red" loading={b.busy || !ready}>{to === 'cancelled' ? 'Desmarcar' : 'Registrar falta'}</Button></Group></Stack></form></Dialog>;
}
