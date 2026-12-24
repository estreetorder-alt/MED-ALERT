const API = import.meta.env.VITE_API_URL ?? 'http://localhost:8787';
// Kept for this tab only, so closing it signs staff out.
export const token = { get: () => sessionStorage.getItem('t'), set: (t: string | null) => (t ? sessionStorage.setItem('t', t) : sessionStorage.removeItem('t')) };

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const t = token.get();
  const r = await fetch(`${API}/v1${path}`, {
    method, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error('Cannot reach the server.'); });
  const data = await r.json().catch(() => null);
  if (r.status === 401 && t) { token.set(null); location.reload(); }
  if (!r.ok) throw new Error(data?.error?.message ?? 'Something went wrong.');
  return data;
}
