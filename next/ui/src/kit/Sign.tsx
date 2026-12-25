import { Alert, Button, FileButton, Group, PasswordInput, Stack, Text } from '@mantine/core';
import { FileKey } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Dialog, ErrorBox, ok, useBusy } from './ui';
/** Assinatura com certificado A1. O arquivo e a senha são usados uma vez e não ficam guardados. */
export function SignDialog({ url, onClose, onSaved }: { url: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<File | null>(null), [password, setPassword] = useState(''), b = useBusy();
  return <Dialog open onClose={onClose} title="Assinar com certificado digital"><form onSubmit={e => { e.preventDefault(); void b.run(async () => { const bytes = new Uint8Array(await f!.arrayBuffer()); let s = ''; for (const x of bytes) s += String.fromCharCode(x); const r = await api.read(url, { pfx: btoa(s), password }); ok(r.icp ? 'Assinado. O PDF está na linha do tempo.' : 'Assinado, mas este certificado não é da ICP-Brasil.'); onSaved(); }); }}><Stack><FileButton onChange={setF} accept=".pfx,.p12">{p => <Button {...p} variant="default" leftSection={<FileKey size={17} />}>{f?.name ?? 'Escolher certificado A1 (.pfx)'}</Button>}</FileButton><PasswordInput label="Senha do certificado" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="off" /><Text fz="sm" c="dimmed">O certificado e a senha são usados só agora e não ficam guardados.</Text><Alert color="yellow">Confira o PDF em validar.iti.gov.br antes de entregar. Receita de remédio controlado segue regras próprias.</Alert><ErrorBox>{b.error}</ErrorBox><Group justify="flex-end"><Button variant="default" onClick={onClose}>Voltar</Button><Button type="submit" disabled={!f} loading={b.busy}>Assinar</Button></Group></Stack></form></Dialog>;
}
