import { withAuth } from '@/lib/api-auth';
import { getSession, finishSignIn } from '@/lib/auth';
import { getUserById } from '@/lib/db';
import { compareSync } from 'bcryptjs';
import QRCode from 'qrcode';
import { authRateLimit } from '@/lib/auth-rate-limit';
import { beginMfa, completeMfa, deliverMfaCode, mfaStatus } from '@/lib/mfa';
import { mfaBody, mfaError } from '@/lib/mfa-http';
export const GET=withAuth(async function GET(){return Response.json(mfaStatus((await getSession())!.id));});
export const POST=withAuth(async function POST(request:Request){
  const session=(await getSession())!,body=await mfaBody(request);
  const limited=authRateLimit(request,'mfa-settings:'+session.id);if(limited)return limited;
  try {
    if(body?.action==='setup'||body?.action==='prepare_disable'){
      const user=getUserById(session.id)!;
      if(typeof body.password!=='string'||Buffer.byteLength(body.password)>72||!compareSync(body.password,user.password_hash))return Response.json({error:'invalid_password'},{status:401});
      if(body.action==='setup'&&body.method!=='totp'&&body.method!=='email')return Response.json({error:'invalid_method'},{status:400});
      const result=await beginMfa(session.id,body.action==='setup'?'setup':'disable',body.method as 'totp'|'email');
      return Response.json({...result,...(result.uri?{qr:await QRCode.toDataURL(result.uri,{width:240,margin:2})}:{})});
    }
    if(typeof body?.token!=='string'||body.token.length!==64)return Response.json({error:'invalid_challenge'},{status:400});
    if(body.action==='resend'&&(body.purpose==='setup'||body.purpose==='disable')){await deliverMfaCode(body.token,body.purpose,session.id);return Response.json({sent:true});}
    if(!['confirm','disable'].includes(String(body.action))||typeof body.code!=='string'||body.code.length>64)return Response.json({error:'invalid_code'},{status:400});
    const result=completeMfa(body.token,body.action==='confirm'?'setup':'disable',body.code.trim(),session.id);
    if(!result)return Response.json({error:'invalid_code'},{status:400});
    await finishSignIn(result.userId,result.version);
    return Response.json({success:true,recoveryCodes:result.recoveryCodes,...mfaStatus(session.id)});
  }catch(error){return mfaError(error);}
});
