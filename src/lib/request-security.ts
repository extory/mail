export function validRequestOrigin(request: Request): boolean {
  if (['GET','HEAD','OPTIONS'].includes(request.method)) return true;
  // Server-to-server clients do not send Origin. Browser cross-site requests do.
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const expected = new URL(process.env.BASE_URL || request.url).origin;
    return new URL(origin).origin === expected && origin !== 'null';
  } catch {return false;}
}
