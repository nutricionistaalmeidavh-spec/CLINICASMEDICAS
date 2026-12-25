import { ActionIcon, Button, Checkbox, Group, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { CalendarOff, ChevronLeft, ChevronRight, ListOrdered, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addDays, weekday } from '../../../domain/time.mjs';
import { ApiError, api, useData } from '../api';
import { AppointmentForm, Conflicts, Scope, type Draft } from '../kit/AppointmentForm';
import { AppointmentPanel } from '../kit/AppointmentPanel';
import { TimeGrid, time, type Column } from '../kit/TimeGrid';
import { WaitlistDialog } from '../kit/Waitlist';
import { Chips, Dialog, Empty, ErrorBox, Loaded, Page, day, fail, go, longDay, minutes, ok, useApp, useBusy } from '../kit/ui';
import type { Appointment, Block, Professional, Wait } from '../types';

type Range = { items: Appointment[]; blocks: Block[]; waiting: number };
type Move = { a: Appointment; body: { date: string; start: string; professionalId: string; roomId: string | null } };
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const offHours = (p: Professional | undefined, date: string): [number, number][] => { if (!p || !Object.keys(p.hours).length) return []; const list = (p.hours[weekday(date)] ?? []).map(h => [minutes(h.start), h.end === '24:00' ? 1440 : minutes(h.end)]); const out: [number, number][] = []; let at = 0; for (const [a, b] of list) { if (a > at) out.push([at, a]); at = b; } if (at < 1440) out.push([at, 1440]); return out; };
const blocksFor = (blocks: Block[], date: string, pro?: string) => blocks.filter(b => (!b.professionalId || b.professionalId === pro) && b.dateFrom <= date && b.dateTo >= date && (b.weekday === null || b.weekday === weekday(date))).map(block => ({ block, start: block.start ?? 0, end: block.end ?? 1440 }));

export function AgendaScreen() {
  const { boot, user, can } = useApp(), solo = user.role === 'professional', active = boot.professionals.filter(p => p.active);
  const saved = (k: string, d: string) => { try { return sessionStorage.getItem(k) ?? d; } catch { return d; } }, keep = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* segue sem lembrar */ } };
  const [date, setDateRaw] = useState(() => saved('ag.date', boot.today)), [mode, setModeRaw] = useState(() => saved('ag.mode', 'day')), [by, setBy] = useState('pro'), [who, setWho] = useState(solo ? user.professionalId! : active[0]?.id ?? ''), [off, setOff] = useState(false);
  const setDate = (d: string) => { if (d) { setDateRaw(d); keep('ag.date', d); } }, setMode = (m: string) => { setModeRaw(m); keep('ag.mode', m); };
  const [draft, setDraft] = useState<Draft | null>(null), [open, setOpen] = useState<string | null>(null), [move, setMove] = useState<Move | null>(null), [block, setBlock] = useState<Block | 'new' | null>(null), [wait, setWait] = useState(false), [area, setArea] = useState(''), big = useMediaQuery('(min-width: 1240px)', innerWidth >= 1240, { getInitialValueInEffect: false });
  // A semana precisa da largura toda para os sete dias; nela o painel abre por cima.
  const wide = big && mode === 'day', week = mode === 'week', from = week ? addDays(date, -((weekday(date) + 6) % 7)) : date, to = week ? addDays(from, 6) : date, only = week || solo ? who : '';
  const q = useData<Range>(() => api.get(`/agenda?from=${from}&to=${to}${only ? `&professionalId=${only}` : ''}`), [from, to, only], 20_000);
  const patch = async (m: Move, extra: object = {}) => { const before = m.a, r = await api.patch<Appointment & { changed: number }>(`/appointments/${m.a.id}`, { ...m.body, revision: m.a.revision, ...extra }); await q.reload(); return { before, r }; };
  const quick = async (a: Appointment, c: Column, start: number) => {
    const m = { a, body: { date: c.date, start: time(start), professionalId: c.professionalId ?? a.professionalId, roomId: by === 'room' && !week ? c.id : a.roomId } };
    if (a.seriesId) return setMove(m);
    try {
      const { before, r } = await patch(m), key = notifications.show({ color: 'green', autoClose: 8000, message: <Group justify="space-between" wrap="nowrap"><Text fz="sm">{a.patientName} foi para {day(r.date)} às {r.start}</Text><Button size="compact-sm" variant="light" onClick={async () => { notifications.hide(key); try { await patch({ a: r, body: { date: before.date, start: before.start, professionalId: before.professionalId, roomId: before.roomId } }, { onConflict: 'overbook' }); } catch (e) { fail(e); } }}>Desfazer</Button></Group> });
    } catch (e) { if (e instanceof ApiError && e.code === 'SLOT_TAKEN') setMove(m); else { fail(e); void q.reload(); } }
  };
  const columns = useMemo<Column[]>(() => {
    const d = q.data; if (!d) return [];
    const items = d.items.filter(a => off || !['cancelled', 'no_show'].includes(a.status));
    if (week) { const p = boot.professionals.find(x => x.id === who); return Array.from({ length: 7 }, (_, i) => addDays(from, i)).map(x => ({ id: x, title: `${WD[weekday(x)]} ${day(x).slice(0, 5)}`, sub: x === boot.today ? 'Hoje' : ' ', date: x, professionalId: who, accept: true, today: x === boot.today, off: offHours(p, x), blocks: blocksFor(d.blocks, x, who), items: items.filter(a => a.date === x) })); }
    const today = date === boot.today;
    if (by === 'room' && !solo) return [...boot.rooms.filter(r => r.active).map(r => ({ id: r.id, title: r.name, date, accept: true, today, off: [], blocks: blocksFor(d.blocks, date), items: items.filter(a => a.roomId === r.id) })), ...(items.some(a => !a.roomId) ? [{ id: 'none', title: 'Sem sala', date, accept: false, today, off: [], blocks: [], items: items.filter(a => !a.roomId) }] : [])];
    return boot.professionals.filter(p => solo ? p.id === who : (p.active || items.some(a => a.professionalId === p.id)) && (!area || p.professionLabel === area)).map(p => ({ id: p.id, title: p.name, sub: p.specialty || p.professionLabel, date, professionalId: p.id, accept: p.active, today, off: offHours(p, date), blocks: blocksFor(d.blocks, date, p.id), items: items.filter(a => a.professionalId === p.id) }));
  }, [q.data, week, by, who, off, date, from, boot, solo, area]);
  const all = q.data?.items ?? [], first = Math.min(minutes(boot.settings.openTime), ...all.map(a => minutes(a.start))), last = Math.max(minutes(boot.settings.closeTime), ...all.map(a => minutes(a.start) + a.durationMin));
  const areas = [...new Set(active.map(p => p.professionLabel))].sort((a, b) => a.localeCompare(b)), nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  // Vaga: alguém desmarcou, o horário ainda não passou nem foi ocupado, e tem gente na fila para aquele profissional.
  const queue = useData<Wait[]>(() => can('agenda:write') && q.data?.waiting ? api.get('/waitlist') : Promise.resolve([]), [q.data?.waiting, date], 60_000);
  const gap = useMemo(() => { for (const a of all.filter(x => x.status === 'cancelled' && (x.date > boot.today || x.date === boot.today && minutes(x.start) > nowMin)).sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start))) { const s = minutes(a.start), taken = all.some(x => x.id !== a.id && x.date === a.date && x.professionalId === a.professionalId && !['cancelled', 'no_show'].includes(x.status) && minutes(x.start) < s + a.durationMin && s < minutes(x.start) + x.durationMin), w = !taken && queue.data?.find(x => (!x.professionalId || x.professionalId === a.professionalId) && x.patientId !== a.patientId); if (w) return { a, w }; } return null; }, [all, queue.data, boot.today, nowMin]);
  // Sem escolha, o painel mostra quem vem agora.
  const shown = columns.flatMap(c => c.items), upcoming = shown.filter(a => a.date === boot.today && ['scheduled', 'confirmed', 'arrived', 'called', 'in_service'].includes(a.status) && minutes(a.start) + a.durationMin > nowMin).sort((x, y) => x.start.localeCompare(y.start))[0], picked = all.find(a => a.id === open) ?? (wide ? upcoming : undefined), offer = gap && <section className="offer" aria-label="Vaga na agenda"><Text fw={600}>Vaga {gap.a.date === boot.today ? 'hoje' : `em ${day(gap.a.date).slice(0, 5)}`} às {gap.a.start} com {gap.a.professionalName}</Text><Text fz="sm">{gap.w.patientName} está na fila de espera{gap.w.preference ? `. Preferência: ${gap.w.preference.toLowerCase()}` : ''}.</Text><Button size="sm" fullWidth onClick={() => setDraft({ date: gap.a.date, start: gap.a.start, professionalId: gap.a.professionalId, roomId: gap.a.roomId ?? undefined, patient: { id: gap.w.patientId, name: gap.w.patientName }, procedureId: gap.w.procedureId ?? undefined, waitlistId: gap.w.id })}>Oferecer a vaga</Button></section>;
  const book = (x: Partial<Draft> = {}) => setDraft({ date, professionalId: week || solo ? who : undefined, ...x });
  if (!active.length) return <Page title="Agenda"><Empty icon={<CalendarOff size={36} />} title="Cadastre o primeiro profissional">A agenda aparece assim que houver alguém para atender.{can('team:write') && <Button mt="md" onClick={() => go('ajustes/equipe')}>Cadastrar profissional</Button>}</Empty></Page>;
  return <Page title={week ? `${day(from).slice(0, 5)} a ${day(to).slice(0, 5)}` : longDay(date)} actions={can('agenda:write') && <>
    <Button variant="default" leftSection={<ListOrdered size={17} />} onClick={() => setWait(true)}>Fila de espera{q.data?.waiting ? ` (${q.data.waiting})` : ''}</Button><Button variant="default" leftSection={<CalendarOff size={17} />} onClick={() => setBlock('new')}>Bloquear</Button><Button leftSection={<Plus size={18} />} onClick={() => book()}>Marcar</Button></>}>
    <Group gap="sm"><Group gap={4}><ActionIcon variant="default" size={36} aria-label={week ? 'Semana anterior' : 'Dia anterior'} onClick={() => setDate(addDays(date, week ? -7 : -1))}><ChevronLeft size={18} /></ActionIcon><Button variant="default" onClick={() => setDate(boot.today)}>Hoje</Button><ActionIcon variant="default" size={36} aria-label={week ? 'Próxima semana' : 'Próximo dia'} onClick={() => setDate(addDays(date, week ? 7 : 1))}><ChevronRight size={18} /></ActionIcon></Group>
      <TextInput type="date" aria-label="Ir para a data" value={date} onChange={e => setDate(e.target.value)} /><SegmentedControl aria-label="Período" value={mode} onChange={setMode} data={[{ value: 'day', label: 'Dia' }, { value: 'week', label: 'Semana' }]} />
      {!week && !solo && boot.rooms.some(r => r.active) && <SegmentedControl aria-label="Agrupar por" value={by} onChange={setBy} data={[{ value: 'pro', label: 'Profissionais' }, { value: 'room', label: 'Salas' }]} />}
      {week && !solo && <Select aria-label="Profissional" data={active.map(p => ({ value: p.id, label: p.name }))} value={who} onChange={x => x && setWho(x)} allowDeselect={false} />}
      <Checkbox label="Mostrar faltas e desmarcados" checked={off} onChange={e => setOff(e.target.checked)} /></Group>
    {!week && !solo && by === 'pro' && areas.length > 1 && <Chips label="Especialidade" value={area} onChange={setArea} options={[['', 'Todos'], ...areas.map(a => [a, a] as [string, string])]} />}
    {!wide && offer}
    <div className={wide ? 'agenda' : undefined}><Loaded q={q}>{() => <TimeGrid key={`${from}${mode}${by}`} selected={wide ? picked?.id : undefined} columns={columns} from={Math.floor(first / 60) * 60} to={Math.min(1440, Math.ceil(last / 60) * 60)} step={boot.settings.slotMinutes} onOpen={a => setOpen(a.id)} onMove={quick} onBlock={b => can('block:write') && (!solo || b.professionalId) && setBlock(b)} onSlot={(c, s) => book({ date: c.date, start: time(s), professionalId: c.professionalId, roomId: by === 'room' && !week ? c.id : undefined })} />}</Loaded>
      {wide && <aside className="aside">{offer}{picked ? <AppointmentPanel key={picked.id} fixed id={picked.id} rev={picked.revision} onClose={() => setOpen(null)} onChanged={() => void q.reload()} /> : <section className="glass"><Text fw={600}>Escolha um horário</Text><Text fz="sm" c="dimmed">Toque em um atendimento para ver os dados e as ações, ou em um horário livre para marcar.</Text></section>}</aside>}</div>
    {draft && <AppointmentForm draft={draft} onClose={() => setDraft(null)} onSaved={a => { setDraft(null); if (!week && a.date !== date) setDate(a.date); void q.reload(); }} />}
    {!wide && open && <AppointmentPanel id={open} onClose={() => setOpen(null)} onChanged={() => void q.reload()} />}
    {move && <MoveDialog m={move} save={x => patch(move, x)} onClose={() => { setMove(null); void q.reload(); }} />}
    {block && <BlockDialog block={block} date={date} pro={solo || week ? who : ''} onClose={() => setBlock(null)} onSaved={() => { setBlock(null); void q.reload(); }} />}
    {wait && <WaitlistDialog onClose={() => { setWait(false); void q.reload(); }} onBook={w => { setWait(false); setDraft({ date, patient: { id: w.patientId, name: w.patientName }, professionalId: w.professionalId ?? undefined, procedureId: w.procedureId ?? undefined, waitlistId: w.id }); }} />}
  </Page>;
}
function MoveDialog({ m, save, onClose }: { m: Move; save: (x: object) => Promise<{ r: { changed: number } }>; onClose: () => void }) {
  const [scope, setScope] = useState('one'), [conflict, setConflict] = useState<any>(null), b = useBusy();
  const run = (onConflict?: string) => b.run(async () => { const { r } = await save({ scope, onConflict }); ok(r.changed > 1 ? `${r.changed} atendimentos remarcados` : 'Atendimento remarcado'); onClose(); }, e => { if (e.code === 'SLOT_TAKEN') { setConflict(e.details); return true; } });
  return <Dialog open onClose={onClose} title="Remarcar"><Stack><Text>{m.a.patientName}: de {day(m.a.date)} às {m.a.start} para <b>{day(m.body.date)} às {m.body.start}</b></Text>
    {m.a.seriesId && <Scope value={scope} onChange={v => { setScope(v); setConflict(null); }} />}{conflict && <Conflicts c={conflict} />}<ErrorBox>{b.error}</ErrorBox>
    <Group justify="flex-end"><Button variant="default" onClick={onClose}>Deixar como estava</Button>{conflict ? <Button color="orange" loading={b.busy} onClick={() => run('overbook')}>Encaixar mesmo assim</Button> : <Button loading={b.busy} onClick={() => run()}>Remarcar</Button>}</Group></Stack></Dialog>;
}
function BlockDialog({ block, date, pro, onClose, onSaved }: { block: Block | 'new'; date: string; pro: string; onClose: () => void; onSaved: () => void }) {
  const { boot, user } = useApp(), b = useBusy(), solo = user.role === 'professional', [v, set] = useState({ professionalId: pro, dateFrom: date, dateTo: date, start: '12:00', end: '13:00', allDay: false, weekday: '', reason: '' }), up = (x: Partial<typeof v>) => set({ ...v, ...x });
  if (block !== 'new') return <Dialog open onClose={onClose} title="Bloqueio"><Stack><Text><b>{block.reason}</b><br />{day(block.dateFrom)}{block.dateTo !== block.dateFrom && ` a ${day(block.dateTo)}`}{block.weekday !== null && `, só ${WD[block.weekday]}`}, {block.start === null ? 'o dia todo' : `${time(block.start)} às ${time(block.end!)}`}<br />{block.professionalId ? boot.professionals.find(p => p.id === block.professionalId)?.name : 'Clínica inteira'}</Text><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={onClose}>Fechar</Button><Button color="red" loading={b.busy} onClick={() => b.run(async () => { await api.del(`/blocks/${block.id}`); ok('Horário liberado'); onSaved(); })}>Liberar horário</Button></Group></Stack></Dialog>;
  return <Dialog open onClose={onClose} title="Bloquear horário"><form onSubmit={e => { e.preventDefault(); void b.run(async () => { await api.post('/blocks', { ...v, weekday: v.weekday === '' ? null : Number(v.weekday), start: v.allDay ? null : v.start, end: v.allDay ? null : v.end }); ok('Horário bloqueado'); onSaved(); }); }}><Stack>
    <TextInput label="Motivo" placeholder="Almoço, férias, reunião" value={v.reason} onChange={e => up({ reason: e.target.value })} required maxLength={120} data-autofocus />{!solo && <Select label="Para quem" value={v.professionalId || 'all'} onChange={x => up({ professionalId: x === 'all' ? '' : x ?? '' })} allowDeselect={false} data={[{ value: 'all', label: 'Clínica inteira' }, ...boot.professionals.filter(p => p.active).map(p => ({ value: p.id, label: p.name }))]} />}
    <SimpleGrid cols={2}><TextInput label="De" type="date" value={v.dateFrom} onChange={e => up({ dateFrom: e.target.value, dateTo: v.dateTo < e.target.value ? e.target.value : v.dateTo })} required /><TextInput label="Até" type="date" value={v.dateTo} onChange={e => up({ dateTo: e.target.value })} required /></SimpleGrid>
    <Checkbox label="O dia todo" checked={v.allDay} onChange={e => up({ allDay: e.target.checked })} />{!v.allDay && <SimpleGrid cols={2}><TextInput label="Das" type="time" value={v.start} onChange={e => up({ start: e.target.value })} required /><TextInput label="Às" type="time" value={v.end} onChange={e => up({ end: e.target.value })} required /></SimpleGrid>}
    {v.dateTo > v.dateFrom && <Select label="Dia da semana" value={v.weekday || 'all'} onChange={x => up({ weekday: x === 'all' ? '' : x ?? '' })} allowDeselect={false} data={[{ value: 'all', label: 'Todos os dias do período' }, ...['Domingos', 'Segundas', 'Terças', 'Quartas', 'Quintas', 'Sextas', 'Sábados'].map((l, i) => ({ value: String(i), label: `Só ${l.toLowerCase()}` }))]} />}
    <Text fz="sm" c="dimmed">Quem já está marcado nesse horário continua marcado.</Text><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={onClose}>Fechar</Button><Button type="submit" loading={b.busy}>Bloquear</Button></Group></Stack></form></Dialog>;
}
