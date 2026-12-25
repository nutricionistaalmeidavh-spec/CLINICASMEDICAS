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

/** Situação sempre com ícone e palavra. A cor é só reforço. */
export const STATUS: Record<Status, { color: string; icon: typeof Clock }> = {
  scheduled: { color: 'gray', icon: Clock }, confirmed: { color: 'blue', icon: Check }, arrived: { color: 'yellow', icon: DoorOpen }, called: { color: 'orange', icon: Megaphone },
  in_service: { color: 'teal', icon: Stethoscope }, done: { color: 'green', icon: CircleCheck }, no_show: { color: 'red', icon: UserX }, cancelled: { color: 'gray', icon: Ban } };
export function StatusTag({ status }: { status: Status }) { const { boot } = useApp(), s = STATUS[status], I = s.icon; return <Badge color={s.color} variant="light" autoContrast tt="none" fw={600} leftSection={<I size={13} aria-hidden />} style={{ flexShrink: 0 }}>{boot.statuses[status]}</Badge>; }

export const Page = ({ title, sub, actions, children }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) => (
  <Stack gap="md"><Group justify="space-between" align="flex-end" gap="sm"><div style={{ minWidth: 0 }}><Title order={1} fz={{ base: 22, sm: 26 }}>{title}</Title>{sub && <Text c="dimmed" fz="sm">{sub}</Text>}</div>{actions && <Group gap="xs">{actions}</Group>}</Group>{children}</Stack>);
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
