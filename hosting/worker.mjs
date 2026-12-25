import { channels, lists, macFiles, themeFiles, validHash } from './paths.mjs';

const parts = new Set([...Object.values(macFiles), ...Object.keys(themeFiles)]);
const error = (status, headers = {}) => new Response(null, {
  status,
  headers: { 'cache-control': 'no-store', ...headers },
});

export default {
  async fetch(request, env) {
    if (request.method !== 'GET') return error(405, { allow: 'GET' });
    const url = new URL(request.url);
    const [, channel, folder, nameOrHash, part, ...rest] = url.pathname.split('/');
    if (url.search || !channels.includes(channel) || rest.length) return error(404);

    const list = folder === 'dist' && part === undefined && lists.includes(nameOrHash);
    const file = folder === 'parts' && validHash(nameOrHash) && parts.has(part);
    if (!list && !file) return error(404);

    // Publish files without forwarding cookies, IP headers, or client-supplied cache directives.
    const asset = await env.ASSETS.fetch(new Request(url));
    if (asset.status !== 200) return error(asset.status === 404 ? 404 : 503);
    const response = new Response(asset.body, asset);
    response.headers.set('cache-control', file ? 'public, max-age=31536000, immutable' : 'public, max-age=30');
    response.headers.set('access-control-allow-origin', '*');
    response.headers.set('x-content-type-options', 'nosniff');
    return response;
  },
};
