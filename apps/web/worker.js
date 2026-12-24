/**
 * Serves the Android file. Cloudflare takes files of up to 25 MB, so scripts/deploy.mjs
 * uploads it in parts and this joins them. Every other address is a plain page.
 */
export default {
  async fetch(request, env, ctx) {
    const get = (path) => env.ASSETS.fetch(new URL(path, request.url));
    const list = await get('/android/parts.json');
    if (!list.ok) return new Response('The Android file is not available right now.', { status: 404 });
    const { size, parts } = await list.json();
    const headers = {
      'content-type': 'application/vnd.android.package-archive',
      'content-disposition': 'attachment; filename="med-alert.apk"',
      'content-length': String(size),
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    };
    if (request.method === 'HEAD') return new Response(null, { headers });
    const { readable, writable } = new FixedLengthStream(size);
    ctx.waitUntil((async () => {
      for (const part of parts) {
        const res = await get(`/android/${part}`);
        if (!res.ok) return writable.abort(`${part} is missing`);
        await res.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    })().catch(() => {})); // the phone stopped the download
    return new Response(readable, { headers });
  },
};
