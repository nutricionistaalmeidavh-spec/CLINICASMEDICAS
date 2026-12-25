import { Button, FileButton, Group, Stack, Table, Text, TextInput } from '@mantine/core';
import { ChevronRight, FileUp, Search, UserPlus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, useData } from '../api';
import { PatientForm } from '../kit/PatientForm';
import { Dialog, Empty, ErrorBox, Loaded, Page, cpf, day, go, ok, useApp, useBusy } from '../kit/ui';
import type { PatientRow } from '../types';
export function Patients() {
  const { can } = useApp(), [text, setText] = useState(''), [q, setQ] = useState(''), [limit, setLimit] = useState(30), [off, setOff] = useState(false), [add, setAdd] = useState(false), [imp, setImp] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text); setLimit(30); }, 220); return () => clearTimeout(t); }, [text]);
  const r = useData<{ total: number; items: PatientRow[] }>(() => api.read('/patients/search', { q, limit: Math.min(limit, 100), inactive: off }), [q, limit, off]);
  return <Page title="Pacientes" actions={<>{can('patients:import') && <Button variant="default" leftSection={<FileUp size={17} />} onClick={() => setImp(true)}>Importar</Button>}{can('patients:write') && <Button leftSection={<UserPlus size={18} />} onClick={() => setAdd(true)}>Cadastrar</Button>}</>}>
    <TextInput size="md" aria-label="Buscar paciente" placeholder="Nome, CPF ou telefone" leftSection={<Search size={18} />} value={text} onChange={e => setText(e.target.value)} autoComplete="off" />
    <Loaded q={r}>{d => d.items.length ? <><div className="card flush">{d.items.map(p => <a className="row" key={p.id} href={`#/pacientes/${p.id}`}><div className="grow"><Text fw={600} className="cut">{p.name}</Text><Text fz="sm" c="dimmed" className="cut">{[p.birthDate && `${p.age} anos`, p.cpf && cpf(p.cpf), p.mobile || p.phone].filter(Boolean).join(' · ') || 'Cadastro incompleto'}</Text></div><ChevronRight size={18} aria-hidden /></a>)}</div>
      <Group justify="space-between"><Text fz="sm" c="dimmed">{d.total > d.items.length ? `Mostrando ${d.items.length} de ${d.total}. Use a busca para achar os outros.` : `${d.total} ${d.total === 1 ? 'paciente' : 'pacientes'}`}</Text><Group>{d.total > d.items.length && limit < 100 && <Button variant="subtle" onClick={() => setLimit(100)}>Mostrar mais</Button>}<Button variant="subtle" color="gray" onClick={() => setOff(!off)}>{off ? 'Ver ativos' : 'Ver arquivados'}</Button></Group></Group></>
      : <Empty icon={<Users size={36} />} title={q ? 'Nenhum paciente encontrado' : off ? 'Nenhum paciente arquivado' : 'Nenhum paciente ainda'}>{off ? <Button variant="subtle" onClick={() => setOff(false)}>Ver ativos</Button> : !q && 'Cadastre o primeiro ou importe uma planilha.'}</Empty>}</Loaded>
    {add && <PatientForm onClose={() => setAdd(false)} onSaved={p => go(`pacientes/${p.id}`)} />}{imp && <ImportDialog onClose={() => { setImp(false); void r.reload(); }} />}</Page>;
}
type Preview = { total: number; ok: number; duplicates: number; errors: number; rows: { line: number; status: string; errors: string[]; patient: { name: string; birthDate: string | null; cpf: string } }[] };
function ImportDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<{ fileName: string; contentBase64: string } | null>(null), [p, setP] = useState<Preview | null>(null), b = useBusy();
  const read = (f: File | null) => f && b.run(async () => { setP(null); const url = await new Promise<string>((y, n) => { const r = new FileReader(); r.onload = () => y(String(r.result)); r.onerror = () => n(new Error('Não foi possível ler o arquivo')); r.readAsDataURL(f); }); const x = { fileName: f.name, contentBase64: url.slice(url.indexOf(',') + 1) }; setP(await api.read<Preview>('/patients/import/preview', x)); setFile(x); });
  return <Dialog open onClose={onClose} title="Importar pacientes" size="xl"><Stack><Text fz="sm">Use uma planilha .xlsx ou .csv com cabeçalho. Colunas aceitas: Nome, CPF, Data de nascimento, Celular, Telefone, E-mail, Sexo, Cidade, UF e Observações. Nada é gravado antes de você conferir.</Text>
    <FileButton onChange={read} accept=".csv,.xlsx">{props => <Button {...props} variant="default" loading={b.busy} leftSection={<FileUp size={17} />}>{file ? `Trocar arquivo (${file.fileName})` : 'Escolher arquivo'}</Button>}</FileButton><ErrorBox>{b.error}</ErrorBox>
    {p && <><Text><b>{p.ok}</b> prontos para entrar, <b>{p.duplicates}</b> já cadastrados e <b>{p.errors}</b> com erro.</Text><Table.ScrollContainer minWidth={480} mah={320}><Table striped><Table.Thead><Table.Tr><Table.Th>Linha</Table.Th><Table.Th>Nome</Table.Th><Table.Th>Nascimento</Table.Th><Table.Th>Situação</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{p.rows.map(r => <Table.Tr key={r.line}><Table.Td>{r.line}</Table.Td><Table.Td>{r.patient.name || '(vazio)'}</Table.Td><Table.Td>{day(r.patient.birthDate)}</Table.Td><Table.Td>{r.status === 'ok' ? 'Entra' : r.status === 'duplicate' ? 'Já existe, fica de fora' : r.errors.join(', ')}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>
      <Group justify="flex-end"><Button variant="default" onClick={onClose}>Fechar</Button><Button disabled={!p.ok} loading={b.busy} onClick={() => b.run(async () => { const r = await api.post('/patients/import', file!); ok(`${r.inserted} pacientes importados`); onClose(); })}>Importar {p.ok}</Button></Group></>}</Stack></Dialog>;
}
