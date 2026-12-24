import type { Dose, Medication } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { open, seal } from '../crypto';
import { nextDoseAt, respondToDose } from '../engine';
import { all, bit, fail, first, q, uid, type Env } from '../env';
import * as S from '../schemas';
import { photoId } from './photos';

export interface MedicationDetails { name: string; dose: string; unit: string; instructions: string }

export async function medicationDto(env: Env, m: any): Promise<Medication> {
  const times = await all(env, 'SELECT time FROM medication_times WHERE medication_id = ? ORDER BY time', m.id);
  return {
    id: m.id, ...(await open<MedicationDetails>(env, m.user_id, m.details_enc)), times: times.map((t) => t.time), days: m.days,
    timeZone: m.time_zone, startDate: m.start_date, endDate: m.end_date, allowSkip: !!m.allow_skip, active: !!m.active, photoId: await photoId(env, m.user_id, 'medication', m.id),
  };
}
export const doseDto = async (env: Env, d: any): Promise<Dose> => ({
  id: d.id, medicationId: d.medication_id, ...(await open<MedicationDetails>(env, d.user_id, d.details_enc)),
  scheduledFor: d.scheduled_for, status: d.status, resolvedAt: d.resolved_at, allowSkip: !!d.allow_skip, photoId: d.status === 'pending' ? await photoId(env, d.user_id, 'medication', d.medication_id) : null,
});

async function save(env: Env, userId: string, id: string, m: Awaited<ReturnType<typeof S.medication.parse>>, isNew: boolean) {
  const now = Date.now();
  const details = await seal(env, userId, { name: m.name, dose: m.dose, unit: m.unit, instructions: m.instructions } satisfies MedicationDetails);
  const timing = { days: m.days, time_zone: m.timeZone, start_date: m.startDate, end_date: m.endDate };
  await env.DB.batch([
    isNew
      ? q(env, `INSERT INTO medications (id, user_id, details_enc, days, time_zone, start_date, end_date, allow_skip, active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          id, userId, details, m.days, m.timeZone, m.startDate, m.endDate, bit(m.allowSkip), bit(m.active), now)
      : q(env, `UPDATE medications SET details_enc=?, days=?, time_zone=?, start_date=?, end_date=?, allow_skip=?, active=? WHERE id=?`,
          details, m.days, m.timeZone, m.startDate, m.endDate, bit(m.allowSkip), bit(m.active), id),
    q(env, 'DELETE FROM medication_times WHERE medication_id = ?', id),
    ...m.times.map((t) => q(env, 'INSERT INTO medication_times (medication_id, user_id, time, next_run_at) VALUES (?,?,?,?)',
      id, userId, t, m.active ? nextDoseAt(timing, t, now) : null)),
  ]);
  return medicationDto(env, await first(env, 'SELECT * FROM medications WHERE id = ?', id));
}

export const medications = router()
  .use(requireUser)
  .get('/', async (c) => c.json(await Promise.all(
    (await all(c.env, 'SELECT * FROM medications WHERE user_id = ? ORDER BY active DESC, created_at', c.get('user').id)).map((m) => medicationDto(c.env, m)))))
  .post('/', async (c) => {
    const m = await body(c, S.medication);
    if ((await first(c.env, 'SELECT COUNT(*) AS n FROM medications WHERE user_id = ?', c.get('user').id)).n >= 50) fail(400, 'too_many', 'You can have up to 50 medications.');
    return c.json(await save(c.env, c.get('user').id, uid(), m, true), 201);
  })
  .put('/:id', async (c) => {
    const m = await body(c, S.medication);
    const id = c.req.param('id');
    if (!await first(c.env, 'SELECT 1 FROM medications WHERE id = ? AND user_id = ?', id, c.get('user').id)) fail(404, 'not_found', 'That medication was not found.');
    return c.json(await save(c.env, c.get('user').id, id, m, false));
  })
  .delete('/:id', async (c) => {
    await c.env.DB.batch([
      q(c.env, 'DELETE FROM medications WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id),
      q(c.env, `DELETE FROM photos WHERE kind = 'medication' AND ref_id = ? AND user_id = ?`, c.req.param('id'), c.get('user').id),
    ]);
    return c.json({ ok: true });
  })
  .get('/history', async (c) => c.json(await Promise.all(
    (await all(c.env, 'SELECT * FROM doses WHERE user_id = ? ORDER BY scheduled_for DESC LIMIT 100', c.get('user').id)).map((d) => doseDto(c.env, d)))))
  .post('/respond', async (c) => {
    const r = await body(c, S.doseAnswer);
    const now = Date.now();
    const result = await respondToDose(c.env, c.get('user').id, c.get('deviceId'), { ...r, occurredAt: S.clampTime(r.occurredAt, now) }, now);
    return c.json({ accepted: result.accepted, dose: await doseDto(c.env, await first(c.env, 'SELECT * FROM doses WHERE id = ?', result.doseId)) });
  });
