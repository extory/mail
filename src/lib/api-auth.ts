import { getSession } from './auth';
import { validRequestOrigin } from './request-security';

// Each API verifies the session again, even if a framework route bypasses Proxy.
export function withAuth<A extends unknown[]>(handler: (...args:A) => Promise<Response>) {
  return async (...args:A): Promise<Response> => {
    if (args[0] instanceof Request && !validRequestOrigin(args[0])) {
      return Response.json({error:'Forbidden'},{status:403});
    }
    if (!await getSession()) return Response.json({error:'Unauthorized'},{status:401});
    const response = await handler(...args);
    response.headers.set('Cache-Control','private, no-store');
    return response;
  };
}
