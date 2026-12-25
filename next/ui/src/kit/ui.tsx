import { Alert, Badge, Button, Center, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { Ban, Check, CircleAlert, CircleCheck, Clock, DoorOpen, Megaphone, Stethoscope, UserX } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ApiError, errorText } from '../api';
import type { Boot, Session, Status, User } from '../types';

export const Ctx = createContext<{ session: Session; user: User; boot: Boot; reloadBoot: () => Promise<void>; can: (p: string) => boolean }>(null!);
export const useApp = () => useContext(Ctx);

export const money = (c: number | null | undefined) => ((c ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const day = (d: string | null | undefined) => d ? d.slice(0, 10).split('-').reverse().join('/') : '';
export const dayTime = (d: string) => `${day(d)} às ${d.slice(11, 16)}`;
export const longDay = (d: string) => { const t = new Date(`${d}T12:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
export const cpf = (v: string) => /^\d{11}$/.test(v) ? v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : v;
export const cents = (v: string | number | null | undefined) => v === '' || v === null || v === undefined ? null : Math.round(Number(v) * 100);
export const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const go = (path: string) => { location.hash = `#/${path}`; };
export const ok = (message: string) => notifications.show({ message, color: 'green', icon: <Check size={18} /> });
export const fail = (e: unknown) => notifications.show({ title: 'Não foi feito', message: errorText(e), color: 'red', autoClose: 7000, icon: <CircleAlert size={18} /> });

/** Minutos desde um horário gravado pelo servidor, e o texto deles. */
export const since = (t: string | null) => t ? Math.max(0, Math.floor((Date.now() - new Date(t.replace(' ', 'T')).getTime()) / 60_000)) : 0;
export const span = (m: number) => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;

/** Situação sempre com ícone e palavra. A cor é só reforço, e é a mesma na agenda, na recepção e na ficha. */
export const STATUS: Record<Status, { bg: string; fg: string; line: string; icon: typeof Clock }> = {
  scheduled: { bg: '#fff', fg: '#04524e', line: '#8db5b1', icon: Clock }, confirmed: { bg: '#cfeedf', fg: '#0b3f3b', line: '#a3d6c0', icon: Check },
  arrived: { bg: '#ffe29a', fg: '#4a3500', line: '#e5c05c', icon: DoorOpen }, called: { bg: '#ffd3a8', fg: '#5a2c00', line: '#eba869', icon: Megaphone },
  in_service: { bg: '#04716c', fg: '#fff', line: '#04716c', icon: Stethoscope }, done: { bg: '#e9eeec', fg: '#47524f', line: '#cfd9d6', icon: CircleCheck },
  no_show: { bg: '#fbddd5', fg: '#8a2612', line: '#efb9ab', icon: UserX }, cancelled: { bg: '#fbddd5', fg: '#8a2612', line: '#efb9ab', icon: Ban } };
export function StatusTag({ status }: { status: Status }) { const { boot } = useApp(), s = STATUS[status], I = s.icon; return <Badge tt="none" fw={600} fz={12} leftSection={<I size={13} aria-hidden />} style={{ flexShrink: 0, background: s.bg, color: s.fg, border: `1px solid ${s.line}` }}>{boot.statuses[status]}</Badge>; }
export const Initials = ({ name, size = 40 }: { name: string; size?: number }) => { const w = name.replace(/^(dr|dra|sr|sra)\.?\s+/i, '').trim().split(/\s+/), t = (w[0]?.[0] ?? '') + (w.length > 1 ? w[w.length - 1][0] : ''); return <span className="initials" aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * .36) }}>{t.toUpperCase()}</span>; };

export const Page = ({ title, sub, actions, lead, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; lead?: ReactNode; children: ReactNode }) => (
  <Stack gap="md"><Group justify="space-between" align="flex-end" gap="sm"><Group gap="md" wrap="nowrap" style={{ minWidth: 0 }}>{lead}<div style={{ minWidth: 0 }}><Title order={1} fz={{ base: 24, sm: 30 }} lts="-0.02em" lh={1.2}>{title}</Title>{sub && <Text c="dimmed" fz="sm" mt={2}>{sub}</Text>}</div></Group>{actions && <Group gap="xs">{actions}</Group>}</Group>{children}</Stack>);
export function Loaded<T>({ q, children }: { q: { data?: T; error?: string; reload: () => void }; children: (d: T) => ReactNode }) {
  if (q.data === undefined) return q.error ? <Alert color="red" title="Não foi possível carregar" icon={<CircleAlert />}>{q.error}<Button mt="sm" size="xs" variant="white" onClick={q.reload}>Tentar de novo</Button></Alert> : <Center p="xl"><Loader aria-label="Carregando" /></Center>;
  return <>{q.error && <Alert color="orange" mb="sm" icon={<CircleAlert />}>{q.error}</Alert>}{children(q.data)}</>;
}
export const Empty = ({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) => <Stack align="center" gap={6} py="xl" ta="center" c="dimmed">{icon}<Text fw={600} c="dark.6">{title}</Text>{children && <Text fz="sm" component="div" maw={420}>{children}</Text>}</Stack>;
/** Botão que trava enquanto grava e mostra o erro. Evita clique duplo em qualquer tela. */
export function useBusy() {
  const [busy, set] = useState(false), [error, setError] = useState<string | null>(null);
  return { busy, error, setError, run: async (fn: () => Promise<unknown>, onError?: (e: ApiError) => boolean | void) => { if (busy) return; set(true); setError(null); try { await fn(); } catch (e) { if (!(e instanceof ApiError && onError?.(e))) setError(errorText(e)); } finally { set(false); } } };
}
export const ErrorBox = ({ children }: { children: ReactNode }) => children ? <Alert color="red" icon={<CircleAlert size={18} />} role="alert">{children}</Alert> : null;
export const Dialog = ({ open, onClose, title, size = 'md', children }: { open: boolean; onClose: () => void; title: string; size?: string; children: ReactNode }) => <Modal opened={open} onClose={onClose} title={<Text fw={700} fz="lg">{title}</Text>} size={size} centered closeButtonProps={{ 'aria-label': 'Fechar' }}>{children}</Modal>;
export const Chips = ({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) => <div className="chips" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
