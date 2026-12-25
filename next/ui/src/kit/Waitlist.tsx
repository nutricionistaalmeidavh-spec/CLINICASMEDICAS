import { Button, Group, Select, Stack, Text, TextInput } from '@mantine/core';
import { ListOrdered } from 'lucide-react';
import { useState } from 'react';
import { api, useData } from '../api';
import type { Wait } from '../types';
import { PatientPicker, type Pick } from './AppointmentForm';
import { Dialog, Empty, ErrorBox, Loaded, day, ok, useApp, useBusy } from './ui';
export function WaitlistDialog({ onClose, onBook }: { onClose: () => void; onBook: (w: Wait) => void }) {
  const { boot, user } = useApp(), q = useData<Wait[]>(() => api.get('/waitlist'), []), [add, setAdd] = useState(false), [p, setP] = useState<Pick>(null), [v, set] = useState({ professionalId: user.professionalId ?? '', procedureId: '', preference: '' }), b = useBusy();
  return <Dialog open onClose={onClose} title="Fila de espera" size="lg"><Stack>
    {add ? <Stack className="card"><PatientPicker value={p} onChange={setP} /><Select label="Profissional" clearable placeholder="Qualquer um" data={boot.professionals.filter(x => x.active).map(x => ({ value: x.id, label: x.name }))} value={v.professionalId || null} onChange={x => set({ ...v, professionalId: x ?? '' })} /><Select label="Procedimento" clearable data={boot.procedures.filter(x => x.active).map(x => ({ value: x.id, label: x.name }))} value={v.procedureId || null} onChange={x => set({ ...v, procedureId: x ?? '' })} /><TextInput label="Preferência" placeholder="De manhã, às terças" value={v.preference} onChange={e => set({ ...v, preference: e.target.value })} maxLength={200} /><ErrorBox>{b.error}</ErrorBox>
      <Group justify="flex-end"><Button variant="default" onClick={() => setAdd(false)}>Voltar</Button><Button disabled={!p} loading={b.busy} onClick={() => b.run(async () => { await api.post('/waitlist', { ...v, patientId: p!.id }); setAdd(false); setP(null); ok('Paciente na fila'); await q.reload(); })}>Pôr na fila</Button></Group></Stack> : <Button variant="light" onClick={() => setAdd(true)}>Adicionar paciente</Button>}
    {!add && <Loaded q={q}>{list => list.length ? <div className="card flush">{list.map(w => <div className="row" key={w.id}><div className="grow"><Text fw={600}>{w.patientName}</Text><Text fz="sm" c="dimmed">{[w.professionalName ?? 'Qualquer profissional', w.procedureName, w.preference, w.phone, `desde ${day(w.createdAt)}`].filter(Boolean).join(' · ')}</Text></div><Button size="xs" onClick={() => onBook(w)}>Marcar</Button><Button size="xs" variant="subtle" color="red" loading={b.busy} onClick={() => b.run(async () => { await api.del(`/waitlist/${w.id}`); await q.reload(); })}>Tirar</Button></div>)}</div> : <Empty icon={<ListOrdered size={32} />} title="Ninguém na fila">Quando alguém desmarcar, você acha aqui quem quer o horário.</Empty>}</Loaded>}
  </Stack></Dialog>;
}
