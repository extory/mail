import { createHash } from 'node:crypto';
import { getDb } from './db';

// Persistent, atomic counters shared across restarts and workers. The reverse proxy
// overwrites X-Real-IP, and the application port is bound to localhost only.
export function authRateLimit(request: Request, account = ''): Response | null {
  const connection = getDb();
  const now = Date.now(), windowMs = 15 * 60 * 1000;
  const ip = request.headers.get('x-real-ip') || 'local';
  const keys = (account ? [[`account:${account.toLowerCase()}`,10]] : [[`ip:${ip}`,60]]) as [string,number][];
  const allowed = connection.transaction(() => {
    connection.prepare('DELETE FROM auth_attempts WHERE expires_at <= ?').run(now);
    let ok = true;
    for (const [raw,limit] of keys) {
      const key = createHash('sha256').update(raw).digest('hex');
      const row = connection.prepare(`INSERT INTO auth_attempts(key,attempts,expires_at) VALUES (?,1,?)
        ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).get(key,now+windowMs) as {attempts:number};
      if (row.attempts > limit) ok = false;
    }
    return ok;
  })();
  return allowed ? null : Response.json({error:'Too many attempts. Please try again later.'},{status:429,headers:{'Retry-After':'900'}});
}
