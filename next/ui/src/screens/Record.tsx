import { Alert, Button, Group, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { ArrowLeft, CloudCheck, CloudOff, Lock, Printer } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { bmi } from '../../../domain/record-templates.mjs';
import { ApiError, api, errorText, useData } from '../api';
import { RecordBody } from '../kit/RecordBody';
import { Dialog, ErrorBox, Loaded, Page, dayTime, go, ok, useApp, useBusy } from '../kit/ui';
import type { Patient, Rec } from '../types';
export function RecordScreen({ id }: { id: string }) {
  const q = useData<{ r: Rec; p: Patient }>(async () => { const r = await api.get<Rec>(`/records/${id}`); return { r, p: await api.get<Patient>(`/patients/${r.patientId}`) }; }, [id]);
  return <Loaded q={q}>{({ r, p }) => r.status === 'draft' ? <Editor key={r.id} r={r} p={p} onFinal={q.reload} /> : <Final r={r} p={p} reload={q.reload} />}</Loaded>;
}
const Head = ({ p }: { p: Patient }) => p.clinical?.allergies ? <div className="danger" role="note"><b>Alergias:</b> {p.clinical.allergies}</div> : null;
const Back = ({ p }: { p: Patient }) => <Button variant="default" leftSection={<ArrowLeft size={16} />} onClick={() => go(`pacientes/${p.id}`)}>Ficha</Button>;
/** Salva sozinho pouco depois de parar de digitar, e também ao sair da tela. */
function Editor({ r, p, onFinal }: { r: Rec; p: Patient; onFinal: () => Promise<void> }) {
  const { boot } = useApp(), t = boot.templates.find(x => x.id === r.template)!, [data, setData] = useState<Record<string, string | number>>(r.data), [state, setState] = useState<'saved' | 'typing' | 'saving' | 'error' | 'stale'>('saved'), [msg, setMsg] = useState(''), [when, setWhen] = useState(r.updatedAt), [ask, setAsk] = useState<'final' | 'drop' | null>(null), b = useBusy();
  const cur = useRef(data), rev = useRef(r.revision), dirty = useRef(false), queue = useRef<Promise<void>>(Promise.resolve()), gone = useRef(false);
  const flush = useCallback(() => queue.current = queue.current.then(async () => {
    if (!dirty.current || gone.current) return;
    dirty.current = false; setState('saving');
    try { const x = await api.put(`/records/${r.id}`, { revision: rev.current, data: cur.current }); rev.current = x.revision; setWhen(x.updatedAt); setMsg(''); setState(dirty.current ? 'typing' : 'saved'); }
    catch (e) { dirty.current = true; setMsg(errorText(e)); setState(e instanceof ApiError && e.code === 'STALE' ? 'stale' : 'error'); }
  }), [r.id]);
  useEffect(() => { if (state !== 'typing' && state !== 'error') return; const x = setTimeout(() => void flush(), state === 'error' ? 5000 : 1000); return () => clearTimeout(x); }, [data, state, flush]);
  useEffect(() => { const h = () => { if (document.hidden) void flush(); }, w = (e: BeforeUnloadEvent) => { if (dirty.current && !gone.current) { void flush(); e.preventDefault(); } }; document.addEventListener('visibilitychange', h); addEventListener('beforeunload', w); return () => { document.removeEventListener('visibilitychange', h); removeEventListener('beforeunload', w); void flush(); }; }, [flush]);
  const on = (k: string, v: string) => { cur.current = { ...cur.current, [k]: v }; dirty.current = true; setData(cur.current); if (state !== 'stale') setState('typing'); };
  const vit = t.fields.filter(f => f.group), num = (x: unknown) => Number(String(x ?? '').replace(',', '.')) || 0, imc = bmi({ weight: num(data.weight), height: num(data.height) });
  return <Page title={p.socialName || p.name} sub={`${t.name} · ${dayTime(r.occurredAt)}`} actions={<><Back p={p} /><Button onClick={() => { b.setError(null); setAsk('final'); }} disabled={state === 'stale'}>Finalizar</Button></>}>
    <Head p={p} />{state === 'stale' ? <Alert color="red" title="Este rascunho foi alterado em outra tela">Copie o que escreveu aqui antes de recarregar.<br /><Button mt="xs" size="xs" variant="white" onClick={() => { gone.current = true; location.reload(); }}>Recarregar</Button></Alert> : <Group gap={6} aria-live="polite">{state === 'error' ? <CloudOff size={16} aria-hidden /> : <CloudCheck size={16} aria-hidden />}<Text fz="sm" c={state === 'error' ? 'red.8' : 'dimmed'}>{state === 'error' ? `Ainda não salvo. ${msg}` : state === 'saved' ? `Rascunho salvo às ${when.slice(11, 16)}` : 'Salvando…'}</Text></Group>}
    <div className="card"><Stack>{t.fields.map(f => f.group ? f === vit[0] && <fieldset key="vit" style={{ border: '1px solid var(--line)', borderRadius: 12, margin: 0, padding: 14 }}><legend style={{ fontWeight: 600, padding: '0 6px' }}>{f.group}</legend><SimpleGrid cols={{ base: 2, sm: 5 }}>{vit.map(x => <TextInput key={x.id} label={x.label} inputMode={x.type === 'number' ? 'decimal' : undefined} value={String(data[x.id] ?? '')} onChange={e => on(x.id, e.target.value)} />)}</SimpleGrid>{imc && <Text fz="sm" mt="xs">IMC: {String(imc).replace('.', ',')}</Text>}</fieldset>
      : f.type === 'short' ? <TextInput key={f.id} label={f.label} value={String(data[f.id] ?? '')} onChange={e => on(f.id, e.target.value)} maw={240} /> : <Textarea key={f.id} label={f.label} value={String(data[f.id] ?? '')} onChange={e => on(f.id, e.target.value)} autosize minRows={f.rows} maxLength={40_000} />)}</Stack></div>
    <Group justify="space-between"><Button variant="subtle" color="red" onClick={() => setAsk('drop')}>Descartar rascunho</Button><Button onClick={() => { b.setError(null); setAsk('final'); }} disabled={state === 'stale'}>Finalizar</Button></Group>
    {ask === 'final' && <Dialog open onClose={() => setAsk(null)} title="Finalizar registro"><Stack><Text>Depois de finalizado, o texto não muda mais. Se precisar corrigir, você escreve um adendo.</Text><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={() => setAsk(null)}>Continuar escrevendo</Button><Button loading={b.busy} onClick={() => b.run(async () => { await flush(); await api.post(`/records/${r.id}/finalize`, { revision: rev.current, data: cur.current }); gone.current = true; ok('Registro finalizado'); await onFinal(); })}>Finalizar</Button></Group></Stack></Dialog>}
    {ask === 'drop' && <Dialog open onClose={() => setAsk(null)} title="Descartar rascunho"><Stack><Text>O texto deste rascunho será apagado e não dá para recuperar.</Text><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={() => setAsk(null)}>Voltar</Button><Button color="red" loading={b.busy} onClick={() => b.run(async () => { gone.current = true; await queue.current; try { await api.del(`/records/${r.id}`); } catch (e) { gone.current = false; throw e; } go(`pacientes/${p.id}`); })}>Descartar</Button></Group></Stack></Dialog>}
  </Page>;
}
function Final({ r, p, reload }: { r: Rec; p: Patient; reload: () => Promise<void> }) {
  const { boot } = useApp(), [add, setAdd] = useState(false), [v, set] = useState({ reason: '', text: '' }), b = useBusy();
  return <Page title={p.socialName || p.name} sub={`${boot.templates.find(x => x.id === r.template)?.name} · ${dayTime(r.occurredAt)} · ${r.professionalName}`} actions={<><Back p={p} /><Button component="a" href={`/api/records/${r.id}/pdf`} target="_blank" rel="noreferrer" variant="default" leftSection={<Printer size={16} />}>PDF</Button>{r.mine && <Button onClick={() => setAdd(true)}>Escrever adendo</Button>}</>}>
    <Head p={p} /><Group gap={6}><Lock size={15} aria-hidden /><Text fz="sm" c="dimmed">Finalizado em {dayTime(r.finalizedAt!)}</Text></Group><div className="card"><RecordBody r={r} /></div>
    {add && <Dialog open onClose={() => setAdd(false)} title="Escrever adendo" size="lg"><Stack><TextInput label="Motivo" value={v.reason} onChange={e => set({ ...v, reason: e.target.value })} maxLength={300} data-autofocus /><Textarea label="Texto" value={v.text} onChange={e => set({ ...v, text: e.target.value })} autosize minRows={5} /><Text fz="sm" c="dimmed">O texto original continua igual. O adendo entra logo abaixo, com seu nome e a data.</Text><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={() => setAdd(false)}>Fechar</Button><Button loading={b.busy} disabled={!v.reason.trim() || !v.text.trim()} onClick={() => b.run(async () => { await api.post(`/records/${r.id}/addenda`, v); setAdd(false); set({ reason: '', text: '' }); ok('Adendo registrado'); await reload(); })}>Registrar adendo</Button></Group></Stack></Dialog>}</Page>;
}
