import { body, requireUser, router } from '../app';
import { openBytes, sealBytes } from '../crypto';
import { all, fail, first, q, uid, type Env } from '../env';
import * as S from '../schemas';

/** An SOS can carry a few pictures of what happened. */
const MAX_SOS_PHOTOS = 6;

const binary = (base64: string) => {
  try {
    const s = atob(base64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return fail(400, 'invalid', 'That photo could not be read.');
  }
};

/** The newest photo, or null. */
export const photoId = async (env: Env, userId: string, kind: 'profile' | 'medication', refId = ''): Promise<string | null> =>
  (await first(env, 'SELECT id FROM photos WHERE user_id = ? AND kind = ? AND ref_id = ? ORDER BY created_at DESC LIMIT 1', userId, kind, refId))?.id ?? null;

export async function readPhoto(env: Env, id: string, where: string, ...params: string[]): Promise<Uint8Array | null> {
  const row = await first(env, `SELECT user_id, data_enc FROM photos WHERE id = ? AND ${where}`, id, ...params);
  return row ? openBytes(env, row.user_id, row.data_enc) : null;
}

export const photos = router()
  .use(requireUser)
  .post('/', async (c) => {
    const p = await body(c, S.photo);
    const user = c.get('user').id;
    const data = binary(p.jpeg);
    if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) fail(400, 'invalid', 'Please use a JPEG photo.');
    if (p.kind === 'medication' && !await first(c.env, 'SELECT 1 FROM medications WHERE id = ? AND user_id = ?', p.refId, user)) fail(404, 'not_found', 'That medication was not found.');
    if (p.kind === 'sos') {
      if (!await first(c.env, 'SELECT 1 FROM sos_events WHERE id = ? AND user_id = ? AND ended_at IS NULL', p.refId, user)) fail(404, 'not_found', 'That SOS is closed.');
      if ((await all(c.env, `SELECT id FROM photos WHERE user_id = ? AND kind = 'sos' AND ref_id = ?`, user, p.refId)).length >= MAX_SOS_PHOTOS) fail(400, 'too_many', `You can add up to ${MAX_SOS_PHOTOS} photos to an SOS.`);
    }
    const id = uid();
    await c.env.DB.batch([
      // One picture of you and one of each medicine. A new one replaces the old one.
      ...(p.kind === 'sos' ? [] : [q(c.env, 'DELETE FROM photos WHERE user_id = ? AND kind = ? AND ref_id = ?', user, p.kind, p.refId)]),
      q(c.env, 'INSERT INTO photos (id, user_id, kind, ref_id, data_enc, created_at) VALUES (?,?,?,?,?,?)', id, user, p.kind, p.refId, await sealBytes(c.env, user, data), Date.now()),
    ]);
    return c.json({ id }, 201);
  })
  /** Your own photos, and the profile photo of someone who chose you as their contact. */
  .get('/:id', async (c) => {
    const me = c.get('user').id;
    const data = await readPhoto(c.env, c.req.param('id'),
      `(user_id = ? OR (kind = 'profile' AND user_id IN (SELECT user_id FROM contacts WHERE linked_user_id = ?)))`, me, me);
    if (!data) fail(404, 'not_found', 'That photo was not found.');
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff' });
  })
  .delete('/:id', async (c) => {
    await q(c.env, 'DELETE FROM photos WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  });
