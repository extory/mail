import { cookies } from 'next/headers';
import { validRequestOrigin } from '@/lib/request-security';
import { authRateLimit } from '@/lib/auth-rate-limit';
import { completeMfa, deliverMfaCode } from '@/lib/mfa';
import { finishSignIn } from '@/lib/auth';
import { mfaBody, mfaError } from '@/lib/mfa-http';

// Password-authenticated challenge only; this cookie never grants API access.
export async function POST(request:Request) {
  if(!validRequestOrigin(request))return Response.json({error:'Forbidden'},{status:403});
  const limited=authRateLimit(request);if(limited)return limited;
  const jar=await cookies(),token=jar.get('mail_mfa')?.value;
  if(!token)return Response.json({error:'invalid_challenge'},{status:401});
  const accountLimited=authRateLimit(request,'mfa:'+token);if(accountLimited)return accountLimited;
  const body=await mfaBody(request);
  try {
    if(body?.action==='resend'){await deliverMfaCode(token,'login');return Response.json({sent:true},{headers:{'Cache-Control':'no-store'}});}
    if(body?.action!=='verify'||typeof body.code!=='string'||body.code.length>64)return Response.json({error:'invalid_code'},{status:400});
    const result=completeMfa(token,'login',body.code.trim());
    if(!result)return Response.json({error:'invalid_code'},{status:401});
    const response=await finishSignIn(result.userId,result.version);
    jar.set('mail_mfa','',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/api/auth/mfa',maxAge:0});
    return Response.json(response,{headers:{'Cache-Control':'no-store'}});
  }catch(error){return mfaError(error);}
}
