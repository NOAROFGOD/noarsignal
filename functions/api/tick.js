import { tick } from '../_lib/engine.js';
export async function onRequestPost({ request, env }) {
  if (!env.TICK_SECRET || request.headers.get('x-tick-secret') !== env.TICK_SECRET) return new Response('unauthorized', { status: 401 });
  if (!env.DB) return new Response('DB not configured', { status: 500 });
  return Response.json(await tick(env));
}
