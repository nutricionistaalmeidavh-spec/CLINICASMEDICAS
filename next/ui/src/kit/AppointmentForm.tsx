import { ActionIcon, Alert, Button, Checkbox, Combobox, Group, InputBase, List, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Text, TextInput, Textarea, useCombobox } from '@mantine/core';
import { CalendarX, Search, UserPlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Appointment, PatientRow } from '../types';
import { Dialog, ErrorBox, cents, cpf, day, ok, useApp, useBusy } from './ui';

export type Pick = { id: string; name: string } | null;
/** Busca de paciente com cadastro rápido, para a recepção não sair da marcação. */
export function PatientPicker({ value, onChange, label = 'Paciente', search = false }: { value: Pick; onChange: (p: Pick) => void; label?: string; search?: boolean }) {
  const { can } = useApp(), [q, setQ] = useState(''), [list, setList] = useState<PatientRow[]>([]), box = useCombobox(), [quick, setQuick] = useState(false), [phone, setPhone] = useState(''), [birth, setBirth] = useState(''), [guard, setGuard] = useState(''), b = useBusy(), turn = useRef(0);
  useEffect(() => { if (value || !q.trim()) return setList([]); const n = ++turn.current, t = setTimeout(() => api.read<{ items: PatientRow[] }>('/patients/search', { q, limit: 8 }).then(r => { if (n === turn.current) { setList(r.items); box.openDropdown(); } }).catch(() => {}), 200); return () => clearTimeout(t); // eslint-disable-next-line
  }, [q, value]);
  if (value) return <InputBase component="div" label={label} rightSection={<ActionIcon variant="subtle" color="gray" aria-label="Trocar paciente" onClick={() => { onChange(null); setQ(''); }}><X size={16} /></ActionIcon>}><Text fw={600} component="span" lh="34px">{value.name}</Text></InputBase>;
  if (quick) return <Stack gap="xs" className="card"><Text fw={600}>Cadastro rápido</Text><TextInput label="Nome completo" value={q} onChange={e => setQ(e.target.value)} autoFocus maxLength={160} /><SimpleGrid cols={2}><TextInput label="Celular" type="tel" value={phone} onChange={e => setPhone(e.target.value)} /><TextInput label="Nascimento" type="date" value={birth} onChange={e => setBirth(e.target.value)} /></SimpleGrid>
    {b.error?.includes('responsável') && <TextInput label="Nome do responsável" value={guard} onChange={e => setGuard(e.target.value)} />}<ErrorBox>{b.error}</ErrorBox>
    <Group justify="flex-end"><Button variant="default" onClick={() => setQuick(false)}>Voltar</Button><Button loading={b.busy} disabled={!q.trim()} onClick={() => b.run(async () => { const p = await api.post('/patients', { name: q, mobile: phone, birthDate: birth, guardianName: guard }); onChange({ id: p.id, name: p.name }); setQuick(false); })}>Cadastrar</Button></Group></Stack>;
  return <Combobox store={box} onOptionSubmit={v => { if (v === '+') setQuick(true); else { const p = list.find(x => x.id === v)!; onChange({ id: p.id, name: p.name }); } box.closeDropdown(); }}>
    <Combobox.Target><InputBase {...(search ? { 'aria-label': label, leftSection: <Search size={17} aria-hidden />, radius: 'xl', size: 'md', w: '100%' } : { label })} placeholder="Nome, CPF ou telefone" value={q} onChange={e => setQ(e.currentTarget.value)} onFocus={() => q && box.openDropdown()} onBlur={() => box.closeDropdown()} autoComplete="off" /></Combobox.Target>
    <Combobox.Dropdown hidden={!q.trim()}><Combobox.Options>{list.map(p => <Combobox.Option key={p.id} value={p.id}><Text fw={600} fz="sm">{p.name}</Text><Text fz="xs" c="dimmed">{[p.birthDate && `${day(p.birthDate)} (${p.age} anos)`, p.cpf && cpf(p.cpf), p.mobile || p.phone].filter(Boolean).join(' · ') || 'Cadastro sem outros dados'}</Text></Combobox.Option>)}
      {search && !list.length && <Combobox.Empty>Ninguém encontrado</Combobox.Empty>}{!search && can('patients:write') && <Combobox.Option value="+"><Group gap={8}><UserPlus size={16} aria-hidden /><Text fz="sm">Cadastrar “{q.trim()}”</Text></Group></Combobox.Option>}</Combobox.Options></Combobox.Dropdown></Combobox>;
}
export interface Draft { patient?: Pick; professionalId?: string; roomId?: string; procedureId?: string; date: string; start?: string; waitlistId?: string; kind?: 'visit' | 'return' }
type Conflict = { conflicts: { date: string; problems: { message: string }[] }[]; total: number };
export const Scope = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <SegmentedControl fullWidth aria-label="O que mudar" value={value} onChange={onChange} data={[{ value: 'one', label: 'Só este' }, { value: 'following', label: 'Este e os próximos' }, { value: 'all', label: 'Todos' }]} />;
export const Conflicts = ({ c }: { c: Conflict }) => <Alert color="orange" icon={<CalendarX size={18} />} title={c.total > 1 ? `${c.conflicts.length} de ${c.total} datas têm conflito` : 'Este horário tem conflito'}><List fz="sm">{c.conflicts.slice(0, 6).map(x => <List.Item key={x.date}>{c.total > 1 && <b>{day(x.date)}: </b>}{x.problems.map(p => p.message).join('. ')}</List.Item>)}</List>{c.conflicts.length > 6 && <Text fz="sm">e mais {c.conflicts.length - 6}</Text>}</Alert>;

export function AppointmentForm({ draft, edit, onClose, onSaved }: { draft?: Draft; edit?: Appointment; onClose: () => void; onSaved: (a: Appointment) => void }) {
  const { boot, user } = useApp(), src = edit ?? draft!, pros = boot.professionals.filter(p => (p.active || p.id === src.professionalId) && (user.role !== 'professional' || p.id === user.professionalId));
  const [patient, setPatient] = useState<Pick>(edit ? { id: edit.patientId, name: edit.patientName } : draft?.patient ?? null);
  const [v, set] = useState({ professionalId: src.professionalId ?? (pros.length === 1 ? pros[0].id : ''), roomId: src.roomId ?? '', procedureId: src.procedureId ?? '', date: src.date, start: src.start ?? '', durationMin: edit?.durationMin ?? 0, kind: src.kind ?? 'visit', price: edit ? edit.priceCents / 100 : '' as number | '', notes: edit?.notes ?? '', freq: '', interval: 1, end: 'count', count: 8, until: '' });
  const [scope, setScope] = useState('one'), [conflict, setConflict] = useState<Conflict | null>(null), [ret, setRet] = useState<{ eligible: boolean; until: string | null } | null>(null), b = useBusy();
  const pro = pros.find(p => p.id === v.professionalId), proc = boot.procedures.find(p => p.id === v.procedureId), autoMin = proc?.minutes ?? pro?.defaultMinutes ?? 30, autoPrice = (proc?.priceCents ?? pro?.defaultPriceCents ?? 0) / 100;
  const up = (x: Partial<typeof v>) => { set(s => ({ ...s, ...x })); setConflict(null); };
  useEffect(() => { setRet(null); if (edit || !patient || !v.professionalId || !v.date) return; let on = true; api.get(`/return-eligibility?patientId=${patient.id}&professionalId=${v.professionalId}&date=${v.date}`).then(r => on && setRet(r)).catch(() => {}); return () => { on = false; }; }, [edit, patient, v.professionalId, v.date]);
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => { if (conflict || b.error) foot.current?.scrollIntoView({ block: 'end' }); }, [conflict, b.error]);
  const save = (onConflict?: string) => b.run(async () => {
    if (!patient) throw new Error('Escolha o paciente');
    const body = { professionalId: v.professionalId, roomId: v.roomId, procedureId: v.procedureId, date: v.date, start: v.start, durationMin: v.durationMin || autoMin, kind: v.kind, priceCents: v.kind === 'return' ? 0 : v.price === '' ? cents(autoPrice) : cents(v.price), notes: v.notes, onConflict };
    const a = edit ? await api.patch(`/appointments/${edit.id}`, { ...body, scope, revision: edit.revision }) : await api.post('/appointments', { ...body, patientId: patient.id, waitlistId: draft?.waitlistId, ...(v.freq ? { repeat: { freq: v.freq, interval: v.interval, ...(v.end === 'count' ? { count: v.count } : { until: v.until }) } } : {}) });
    ok(edit ? a.changed > 1 ? `${a.changed} atendimentos alterados` : 'Atendimento alterado' : a.created > 1 ? `${a.created} atendimentos marcados${a.skipped ? `, ${a.skipped} pulados` : ''}` : 'Atendimento marcado'); onSaved(a);
  }, e => { if (e.code === 'SLOT_TAKEN') { setConflict(e.details); return true; } });
  return <Dialog open onClose={onClose} title={edit ? 'Alterar atendimento' : 'Marcar atendimento'} size="lg"><form onSubmit={e => { e.preventDefault(); void save(); }}><Stack>
    {edit ? <Text fw={600}>{patient?.name}</Text> : <PatientPicker value={patient} onChange={setPatient} />}
    {edit?.seriesId && <div><Text fz="sm" fw={500} mb={4}>Este atendimento faz parte de uma série</Text><Scope value={scope} onChange={setScope} /></div>}
    <SimpleGrid cols={{ base: 1, xs: 2 }}>
      <Select label="Profissional" data={pros.map(p => ({ value: p.id, label: p.name }))} value={v.professionalId || null} onChange={x => up({ professionalId: x ?? '' })} searchable required allowDeselect={false} />
      <Select label="Procedimento" data={boot.procedures.filter(p => p.active || p.id === v.procedureId).map(p => ({ value: p.id, label: p.name }))} value={v.procedureId || null} onChange={x => up({ procedureId: x ?? '', durationMin: 0, price: '' })} clearable searchable placeholder="Consulta" />
      <TextInput label="Data" type="date" value={v.date} onChange={e => up({ date: e.target.value })} required /><TextInput label="Horário" type="time" step={300} value={v.start} onChange={e => up({ start: e.target.value })} required />
      <NumberInput label="Duração (minutos)" value={v.durationMin || autoMin} onChange={x => up({ durationMin: Number(x) })} min={5} max={480} step={5} allowDecimal={false} />
      {boot.rooms.some(r => r.active) && <Select label="Sala" data={boot.rooms.filter(r => r.active || r.id === v.roomId).map(r => ({ value: r.id, label: r.name }))} value={v.roomId || null} onChange={x => up({ roomId: x ?? '' })} clearable placeholder="Sem sala" />}
      {v.kind === 'visit' && <NumberInput label="Valor" prefix="R$ " decimalSeparator="," thousandSeparator="." decimalScale={2} fixedDecimalScale min={0} value={v.price === '' ? autoPrice : v.price} onChange={x => up({ price: Number(x) || 0 })} />}
    </SimpleGrid>
    {(ret?.eligible || v.kind === 'return') && <Checkbox label="É retorno, sem cobrança" description={ret?.until ? `O prazo vai até ${day(ret.until)}` : undefined} checked={v.kind === 'return'} onChange={e => up({ kind: e.target.checked ? 'return' : 'visit', freq: '' })} />}
    {!edit && v.kind === 'visit' && <Stack gap="xs"><Select label="Repetir" value={v.freq || 'no'} onChange={x => up({ freq: x === 'no' ? '' : x ?? '' })} allowDeselect={false} data={[{ value: 'no', label: 'Não repetir' }, { value: 'week', label: 'Por semana' }, { value: 'month', label: 'Por mês' }]} />
      {v.freq && <SimpleGrid cols={{ base: 1, xs: 3 }}><NumberInput label={v.freq === 'week' ? 'A cada quantas semanas' : 'A cada quantos meses'} value={v.interval} onChange={x => up({ interval: Number(x) })} min={1} max={12} allowDecimal={false} /><Select label="Até" value={v.end} onChange={x => up({ end: x! })} allowDeselect={false} data={[{ value: 'count', label: 'Um número de vezes' }, { value: 'until', label: 'Uma data' }]} />
        {v.end === 'count' ? <NumberInput label="Quantas vezes" value={v.count} onChange={x => up({ count: Number(x) })} min={2} max={104} allowDecimal={false} /> : <TextInput label="Última data" type="date" value={v.until} onChange={e => up({ until: e.target.value })} required />}</SimpleGrid>}</Stack>}
    <Textarea label="Observação da agenda" description="A recepção também lê. Não escreva dados de saúde aqui." value={v.notes} onChange={e => up({ notes: e.target.value })} maxLength={500} autosize minRows={2} />
    {conflict && <Conflicts c={conflict} />}<ErrorBox>{b.error}</ErrorBox>
    <Group justify="flex-end" ref={foot}><Button variant="default" onClick={onClose}>Fechar</Button>{conflict ? <>{!edit && conflict.total > 1 && conflict.conflicts.length < conflict.total && <Button variant="light" loading={b.busy} onClick={() => save('skip')}>Pular essas datas</Button>}<Button color="orange" loading={b.busy} onClick={() => save('overbook')}>Encaixar mesmo assim</Button></> : <Button type="submit" loading={b.busy}>{edit ? 'Salvar' : 'Marcar'}</Button>}</Group>
  </Stack></form></Dialog>;
}
