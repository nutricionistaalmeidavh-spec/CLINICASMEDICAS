import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, ageOn, brToIso } from '../../domain/time.mjs';
import { MAX_OCCURRENCES, blockApplies, chargesAbsence, insideHours, occurrences, seriesTargets } from '../../domain/schedule.mjs';
import { validCpf } from '../../domain/people.mjs';
import { canReadRecord } from '../../domain/access.mjs';
import { fakeCpf } from '../../demo/seed.mjs';
test('datas', () => { assert.equal(addMonths('2026-01-31', 1), '2026-02-28'); assert.equal(brToIso('31/02/2026'), null); assert.equal(brToIso('05/03/2026'), '2026-03-05'); assert.equal(ageOn('2008-06-11', '2026-06-10'), 17); });
test('séries', () => {
  assert.deepEqual(occurrences({ start: '2026-01-31', freq: 'month', count: 3 }), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.equal(occurrences({ start: '2026-01-01', until: '2036-01-01' }).length, MAX_OCCURRENCES);
  assert.throws(() => occurrences({ start: '2026-01-01' })); assert.throws(() => occurrences({ start: '2026-01-01', count: 2, until: '2026-02-01' }));
  const it = [['a', '2026-06-01', 'done'], ['b', '2026-06-08', 'scheduled'], ['c', '2026-06-15', 'scheduled'], ['d', '2026-06-22', 'cancelled']].map(([id, date, status], seriesIndex) => ({ id, date, status, seriesIndex }));
  assert.deepEqual(seriesTargets(it, it[2], 'all', '2026-06-10').map(x => x.id), ['c']); assert.deepEqual(seriesTargets(it, it[2], 'one', '2026-06-10').map(x => x.id), ['c']);
});
test('jornada, bloqueio e cobrança', () => {
  assert.equal(insideHours({ 3: [{ start: 480, end: 720 }] }, '2026-06-10', 700, 730), false); assert.equal(insideHours({}, '2026-06-10', 0, 30), true);
  const b = { professionalId: null, dateFrom: '2026-06-01', dateTo: '2026-06-30', weekday: 3, start: 720, end: 780 };
  assert.equal(blockApplies(b, { professionalId: 'x', date: '2026-06-10', start: 770, end: 800 }), true); assert.equal(blockApplies(b, { professionalId: 'x', date: '2026-06-11', start: 770, end: 800 }), false);
  assert.equal(chargesAbsence({ status: 'cancelled', noShowCharges: true, hoursAhead: 23, noticeHours: 24 }), true); assert.equal(chargesAbsence({ status: 'cancelled', noShowCharges: true, hoursAhead: 24, noticeHours: 24 }), false);
});
test('CPF e leitura do prontuário', () => {
  assert.equal(validCpf('529.982.247-25'), true); assert.equal(validCpf('52998224724'), false); assert.equal(validCpf(fakeCpf(123)), true);
  const x = { viewerProfessionalId: 'a', authorProfessionalId: 'b', authorProfession: 'medicina', linked: true, shareRecords: true };
  assert.equal(canReadRecord(x), true); assert.equal(canReadRecord({ ...x, authorProfession: 'psicologia' }), false); assert.equal(canReadRecord({ ...x, linked: false }), false); assert.equal(canReadRecord({ ...x, viewerProfessionalId: null }), false);
});
