import { useCallback, useEffect, useRef, useState } from 'react';
export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: any) { super(message); } }
const listeners = new Set<(code: string) => void>();
/** Sessão vencida, aparelho revogado ou senha provisória: a tela inteira muda. */
export const onAccessChange = (fn: (code: string) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const init: RequestInit = { method, credentials: 'same-origin', headers: { ...(body === undefined ? {} : { 'content-type': body instanceof Blob ? 'application/octet-stream' : 'application/json' }), ...headers }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body) };
  let res: Response;
  try { res = await fetch(`/api${path}`, init); }
  catch {
    // Mesmo commandId: se a primeira tentativa chegou, o servidor só devolve a resposta dela.
    await new Promise(r => setTimeout(r, 700));
    try { if (body instanceof Blob) throw 0; res = await fetch(`/api${path}`, init); } catch { throw new ApiError(0, 'OFFLINE', 'Sem conexão com o computador da clínica. O que você digitou continua aqui.'); }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { if (['AUTH_REQUIRED', 'NOT_PAIRED', 'PASSWORD_CHANGE'].includes(data.code)) listeners.forEach(f => f(data.code)); throw new ApiError(res.status, data.code ?? 'ERROR', data.message ?? 'Algo deu errado', data.details); }
  return data as T;
}
const id = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
export const api = {
  get: <T = any>(p: string) => call<T>('GET', p),
  read: <T = any>(p: string, b: object) => call<T>('POST', p, b),
  post: <T = any>(p: string, b: object = {}) => call<T>('POST', p, { commandId: id(), ...b }),
  put: <T = any>(p: string, b: object) => call<T>('PUT', p, { commandId: id(), ...b }),
  patch: <T = any>(p: string, b: object) => call<T>('PATCH', p, { commandId: id(), ...b }),
  del: <T = any>(p: string) => call<T>('DELETE', p, { commandId: id() }),
  upload: <T = any>(p: string, file: Blob, headers: Record<string, string> = {}) => call<T>('POST', p, new Blob([file]), headers),
};
export const errorText = (e: unknown) => e instanceof Error ? e.message : 'Algo deu errado';
/** Busca com recarga, sem piscar a tela e sem deixar resposta velha passar na frente da nova. */
export function useData<T>(load: () => Promise<T>, deps: unknown[], every = 0) {
  const [state, set] = useState<{ data?: T; error?: string }>({}), turn = useRef(0), fn = useRef(load); fn.current = load;
  const reload = useCallback(async () => { const n = ++turn.current; try { const data = await fn.current(); if (n === turn.current) set({ data }); } catch (e) { if (n === turn.current) set(s => ({ data: s.data, error: errorText(e) })); } }, []);
  useEffect(() => { void reload(); if (!every) return; const t = setInterval(() => { if (!document.hidden) void reload(); }, every); return () => clearInterval(t); // eslint-disable-next-line
  }, [...deps, every]);
  return { ...state, reload };
}
