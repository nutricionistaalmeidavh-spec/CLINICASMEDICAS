import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Appointment, Block } from '../types';
import { STATUS, minutes, useApp } from './ui';

export interface Column { id: string; title: string; sub?: string; date: string; professionalId?: string; accept: boolean; off: [number, number][]; blocks: { block: Block; start: number; end: number }[]; items: Appointment[]; today: boolean }
const PX = 1.55; // pixels por minuto: 30 minutos ficam com 46 px, bom para o dedo
export const time = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Divide a largura entre os atendimentos que se cruzam (encaixes). */
function lanes(items: Appointment[]) {
  const out = new Map<string, [number, number]>(); let group: { a: Appointment; lane: number }[] = [], end = -1;
  const close = () => { const n = Math.max(0, ...group.map(g => g.lane)) + 1; group.forEach(g => out.set(g.a.id, [g.lane, n])); group = []; };
  for (const a of [...items].sort((x, y) => minutes(x.start) - minutes(y.start) || y.durationMin - x.durationMin)) {
    const s = minutes(a.start); if (s >= end) { close(); end = -1; }
    const used = new Set(group.filter(g => minutes(g.a.start) + g.a.durationMin > s).map(g => g.lane)); let lane = 0; while (used.has(lane)) lane += 1;
    group.push({ a, lane }); end = Math.max(end, s + a.durationMin);
  }
  close(); return out;
}
export function TimeGrid({ selected, columns, from, to, step, onSlot, onOpen, onMove, onBlock }: { selected?: string; columns: Column[]; from: number; to: number; step: number; onSlot: (c: Column, start: number) => void; onOpen: (a: Appointment) => void; onMove: (a: Appointment, c: Column, start: number) => void; onBlock: (b: Block) => void }) {
  const { boot, can } = useApp(), wrap = useRef<HTMLDivElement>(null), cols = useRef(new Map<string, HTMLDivElement>()), press = useRef<{ a: Appointment; col: string; x: number; y: number; dy: number; on: boolean } | null>(null), moved = useRef(false);
  const [drag, setDrag] = useState<{ id: string; col: string; start: number } | null>(null), [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);
  const nowMin = now.getHours() * 60 + now.getMinutes(), y = (m: number) => (m - from) * PX, slots = Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);
  useEffect(() => { const el = wrap.current; if (el && columns.some(c => c.today) && nowMin > from && nowMin < to) el.scrollTop = Math.max(0, y(nowMin) - 140); // só na abertura
    // eslint-disable-next-line
  }, []);
  const free = (a: Appointment) => can('agenda:write') && ['scheduled', 'confirmed', 'arrived'].includes(a.status);
  const place = (e: PointerEvent, p: NonNullable<typeof press.current>) => {
    const hit = [...cols.current].find(([, el]) => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; }), id = hit && columns.find(c => c.id === hit[0])?.accept ? hit[0] : p.col;
    const top = cols.current.get(id)!.getBoundingClientRect().top, raw = from + (e.clientY - top - p.dy) / PX, grain = Math.min(step, 15);
    return { col: id, start: Math.min(Math.max(Math.round(raw / grain) * grain, from), to - p.a.durationMin) };
  };
  const down = (e: PointerEvent<HTMLButtonElement>, a: Appointment, col: string) => {
    moved.current = false;
    // No celular o dedo rola a tela; lá a remarcação é pelo painel do atendimento.
    if (e.pointerType !== 'mouse' || e.button || !free(a)) return;
    press.current = { a, col, x: e.clientX, y: e.clientY, dy: e.clientY - e.currentTarget.getBoundingClientRect().top, on: false }; e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => { const p = press.current; if (!p) return; if (!p.on && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return; p.on = true; moved.current = true; setDrag({ id: p.a.id, ...place(e, p) }); };
  const up = (e: PointerEvent) => { const p = press.current; press.current = null; setDrag(null); if (!p?.on) return; const t = place(e, p); if (t.col !== p.col || t.start !== minutes(p.a.start)) onMove(p.a, columns.find(c => c.id === t.col)!, t.start); };
  const cancel = () => { press.current = null; setDrag(null); };
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && press.current) { moved.current = true; cancel(); } }; addEventListener('keydown', esc); return () => removeEventListener('keydown', esc); }, []);
  const event = (a: Appointment, col: string, start: number, lane: [number, number], ghost = false) => {
    const color = boot.professionals.find(p => p.id === a.professionalId)?.color ?? 'teal', st = STATUS[a.status], S = st.icon, w = 100 / lane[1], dim = a.status === 'cancelled' || a.status === 'no_show';
    return <button key={ghost ? 'ghost' : a.id} type="button" className={`ev ${free(a) ? 'can' : ''} ${ghost ? 'drag' : ''} ${dim ? 'off' : ''} ${!ghost && a.id === selected ? 'on' : ''}`} onPointerDown={e => down(e, a, col)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onClick={() => { if (moved.current) { moved.current = false; return; } onOpen(a); }} data-appointment={ghost ? undefined : a.id} aria-hidden={ghost || undefined} tabIndex={ghost ? -1 : 0}
      aria-label={`${a.start}, ${a.patientName}, ${boot.statuses[a.status]}, ${a.professionalName}${a.overbooked ? ', encaixe' : ''}`} title={`${a.start} a ${a.end} · ${a.patientName}`}
      style={{ ...(ghost ? { pointerEvents: 'none' as const } : drag?.id === a.id ? { opacity: .3 } : {}), top: y(start) + 1, height: Math.max(a.durationMin * PX - 2, 20), left: `calc(${lane[0] * w}% + 3px)`, width: `calc(${w}% - 6px)`, ['--ev' as any]: `var(--mantine-color-${color}-6)`, ['--ev-bg' as any]: st.bg, ['--ev-fg' as any]: st.fg, ['--ev-line' as any]: st.line }}>
      <b>{a.patientName}</b>{a.durationMin >= 25 && <span><S size={12} aria-hidden />{time(start)} · {boot.statuses[a.status]}{a.overbooked ? ' · Encaixe' : ''}{a.seriesId ? ' ↻' : ''}</span>}{a.durationMin >= 40 && <span>{[a.procedureName ?? (a.kind === 'return' ? 'Retorno' : ''), a.roomName].filter(Boolean).join(' · ')}</span>}</button>;
  };
  const dragged = drag ? columns.flatMap(c => c.items).find(a => a.id === drag.id) : null;
  return <div className="gridwrap" ref={wrap}><div className="tg" style={{ gridTemplateColumns: `54px repeat(${columns.length}, minmax(${columns.length === 7 ? 128 : 168}px, 1fr))` }}>
    <div className="tg-head tg-corner" />{columns.map(c => <div key={c.id} className="tg-head" style={c.today && c.sub ? { color: 'var(--brand)' } : undefined}><div className="cut">{c.title}</div>{c.sub && <div className="cut" style={{ fontWeight: 400, fontSize: 12, color: '#4a5754' }}>{c.sub}</div>}</div>)}
    <div className="tg-hours" style={{ height: y(to) }}>{slots.filter(m => m % 60 === 0 && m !== from).map(m => <span key={m} className="tg-hour" style={{ top: y(m) }}>{time(m)}</span>)}</div>
    {columns.map(c => { const l = lanes(c.items); return <div key={c.id} className="tg-col" style={{ height: y(to) }} ref={el => { if (el) cols.current.set(c.id, el); else cols.current.delete(c.id); }}>
      {c.off.map(([a, b]) => <div key={a} className="tg-off" style={{ top: y(Math.max(a, from)), height: Math.max(0, y(Math.min(b, to)) - y(Math.max(a, from))) }} />)}
      {c.accept && can('agenda:write') && slots.map(m => <button key={m} type="button" tabIndex={-1} className={`tg-slot ${m % 60 ? '' : 'h'}`} style={{ top: y(m), height: step * PX }} aria-label={`Marcar às ${time(m)} em ${c.title}`} onClick={() => onSlot(c, m)} />)}
      {c.blocks.map(({ block, start, end }) => <button key={block.id} type="button" className="tg-block" style={{ top: y(Math.max(start, from)), height: Math.max(18, y(Math.min(end, to)) - y(Math.max(start, from))) }} onClick={() => onBlock(block)}>Bloqueado · {block.reason}</button>)}
      {c.items.map(a => event(a, c.id, minutes(a.start), l.get(a.id)!))}
      {dragged && drag!.col === c.id && event(dragged, c.id, drag!.start, [0, 1], true)}
      {c.today && nowMin >= from && nowMin <= to && <div className="tg-now" style={{ top: y(nowMin) }} />}
    </div>; })}
  </div></div>;
}
