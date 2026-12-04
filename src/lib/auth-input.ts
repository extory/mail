import { validRequestOrigin } from './request-security';
import { authRateLimit } from './auth-rate-limit';
import { isValidEmail } from './validation';

export async function authInput(request: Request): Promise<{email:string;password:string;inviteCode?:string}|Response> {
  if (!validRequestOrigin(request)) return Response.json({error:'Forbidden'},{status:403});
  // Limit IP attempts before reading/parsing attacker-provided input.
  const limited = authRateLimit(request);
  if (limited) return limited;
  const reader = request.body?.getReader();
  if (!reader) return Response.json({error:'Invalid input'},{status:400});
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const {done,value}=await reader.read(); if(done) break;
      size+=value.byteLength;
      if(size>8192) {await reader.cancel();return Response.json({error:'Request too large'},{status:413});}
      chunks.push(value);
    }
    const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(typeof body?.email!=='string'||!isValidEmail(body.email)||body.email.length>254||
      typeof body.password!=='string'||!body.password.length||Buffer.byteLength(body.password)>72||
      (body.inviteCode!==undefined&&(typeof body.inviteCode!=='string'||body.inviteCode.length>128))) {
      return Response.json({error:'Invalid credentials'},{status:400});
    }
    const accountLimited = authRateLimit(request,body.email);
    return accountLimited || {email:body.email,password:body.password,inviteCode:body.inviteCode};
  } catch {return Response.json({error:'Invalid input'},{status:400});}
  finally {reader.releaseLock();}
}
