import { SignJWT, jwtVerify } from 'jose';
import { getUserById } from './db';
import { signingSecret } from './security-secret';

export async function createSessionToken(id: number, expectedVersion?: number) {
  const user = getUserById(id);
  if (!user || (expectedVersion !== undefined && user.session_version !== expectedVersion)) throw new Error('Invalid session');
  return new SignJWT({id:user.id, version:user.session_version})
    .setProtectedHeader({alg:'HS256'}).setIssuedAt().setIssuer('mail').setAudience('mail')
    .setExpirationTime('7d').sign(new TextEncoder().encode(signingSecret()));
}
export async function verifySessionToken(token: string) {
  try {
    const {payload} = await jwtVerify(token, new TextEncoder().encode(signingSecret()), {
      algorithms:['HS256'], issuer:'mail', audience:'mail', requiredClaims:['exp','iat'],
    });
    if (!Number.isSafeInteger(payload.id) || !Number.isSafeInteger(payload.version)) return null;
    const user = getUserById(payload.id as number);
    if (!user || user.session_version !== payload.version) return null;
    return {id:user.id,email:user.email,role:user.role};
  } catch {return null;}
}
