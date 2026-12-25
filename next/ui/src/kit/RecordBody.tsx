import { Stack, Text } from '@mantine/core';
import type { Rec } from '../types';
import { dayTime, useApp } from './ui';
export function RecordBody({ r }: { r: Rec }) {
  const { boot } = useApp(), t = boot.templates.find(x => x.id === r.template);
  return <Stack gap="sm">{t?.fields.filter(f => r.data[f.id] !== undefined && r.data[f.id] !== '').map(f => <div key={f.id}><Text fz="xs" c="dimmed" fw={600}>{f.label}</Text><Text className="pre">{f.type === 'number' ? String(r.data[f.id]).replace('.', ',') : String(r.data[f.id])}</Text></div>)}
    {r.addenda.map(a => <div key={a.id} style={{ borderLeft: '4px solid #04716c', paddingLeft: 12 }}><Text fz="xs" c="dimmed" fw={600}>Adendo de {dayTime(a.createdAt)}, por {a.author}</Text><Text fz="sm">Motivo: {a.reason}</Text><Text className="pre">{a.text}</Text></div>)}</Stack>;
}
