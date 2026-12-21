// The method and path table (Worker and newsletter tab, Routing). An unknown path under /api/ or
// /oauth/ returns 404 with the text Not found, and a known path with the wrong method returns 405
// with an Allow header.
import type { Env, WorkerHandler } from './env.js';
import { text } from './http.js';

export type Routes = Record<string, Partial<Record<'GET' | 'POST', WorkerHandler>>>;

export async function route(
  routes: Routes,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const methods = routes[path];
  if (methods === undefined) return text('Not found', 404);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const handler = methods[method as 'GET' | 'POST'];
  if (handler === undefined) {
    return text('Method not allowed', 405, { Allow: Object.keys(methods).join(', ') });
  }
  return handler(request, env, ctx);
}

/** A fork's or module's route key matches ^[a-z0-9-]+(/[a-z0-9-]+)*$ (Interfaces tab). */
export const ROUTE_KEY = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/;
