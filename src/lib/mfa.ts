import { createHash, createHmac, createCipheriv, createDecipheriv, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import { getDb, getUserById, revokeUserSessions } from './db';
import { signingSecret } from './security-secret';
import { matchTotp, newTotpSecret } from './totp';
export type MfaMethod='totp'|'email';
type Purpose='login'|'setup'|'disable';
interface Factor {user_id:number;method:MfaMethod;secret:string|null;last_counter:number}
interface Challenge {id_hash:string;user_id:number;method:MfaMethod;purpose:Purpose;version:number;secret:string|null;code_hash:string|null;expires_at:number;attempts:number;last_sent:number;sends:number}
const TTL=5*60*1000;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const mac=(value:string)=>createHmac('sha256',signingSecret()).update(value).digest('hex');
const encryptionKey=()=>createHash('sha256').update('mail-mfa-encryption-v1\0'+signingSecret()).digest();
function seal(secret:string,userId:number) {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);cipher.setAAD(Buffer.from(String(userId)));
  return [iv,Buffer.concat([cipher.update(secret,'utf8'),cipher.final()]),cipher.getAuthTag()].map(b=>b.toString('base64url')).join('.');
}
function unseal(value:string,userId:number) {
  const [iv,body,tag]=value.split('.').map(v=>Buffer.from(v,'base64url'));const decipher=createDecipheriv('aes-256-gcm',encryptionKey(),iv);
  decipher.setAAD(Buffer.from(String(userId)));decipher.setAuthTag(tag);return Buffer.concat([decipher.update(body),decipher.final()]).toString('utf8');
}
export function mfaFactor(id:number) {return getDb().prepare('SELECT * FROM mfa_factors WHERE user_id=?').get(id) as Factor|undefined;}
export function mfaStatus(id:number) {
  return {enabled:!!mfaFactor(id),method:mfaFactor(id)?.method??null,recoveryRemaining:(getDb().prepare('SELECT COUNT(*) as n FROM mfa_recovery WHERE user_id=?').get(id) as {n:number}).n};
}
function challenge(token:string,purpose:Purpose,userId?:number) {
  if(!/^[a-f0-9]{64}$/.test(token))return null;
  const row=getDb().prepare('SELECT * FROM mfa_challenges WHERE id_hash=?').get(hash(token)) as Challenge|undefined;
  if(!row||row.purpose!==purpose||row.expires_at<=Date.now()||row.attempts>=5||(userId!==undefined&&row.user_id!==userId)||getUserById(row.user_id)?.session_version!==row.version)return null;
  return row;
}
export async function deliverMfaCode(token:string,purpose:Purpose,userId?:number) {
  const db=getDb(),row=challenge(token,purpose,userId);if(!row||row.method!=='email')throw new Error('invalid_challenge');
  const code=String(randomInt(1000000)).padStart(6,'0'),now=Date.now(),codeHash=mac(row.id_hash+':'+code);
  db.transaction(()=>{
    const latest=challenge(token,purpose,userId);if(!latest||latest.sends>=3)throw new Error('email_limit');
    const previous=db.prepare('SELECT last_sent FROM mfa_delivery WHERE user_id=?').get(row.user_id) as {last_sent:number}|undefined;
    if(previous&&now-previous.last_sent<30000)throw new Error('email_cooldown');
    db.prepare('INSERT INTO mfa_delivery VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET last_sent=excluded.last_sent').run(row.user_id,now);
    db.prepare('UPDATE mfa_challenges SET code_hash=?,last_sent=?,sends=sends+1 WHERE id_hash=?').run(codeHash,now,row.id_hash);
  })();
  try {
    const user=getUserById(row.user_id)!;
    const result=await new Resend(process.env.RESEND_API_KEY).emails.send({
      from:`${process.env.SENDER_NAME||'Mail Service'} <${process.env.SENDER_EMAIL||'onboarding@resend.dev'}>`,to:[user.email],
      subject:'[Mail Service] 2단계 인증 코드 / Verification code',
      text:`인증 코드 / Verification code: ${code}\n\n5분 이내에 입력하세요. 코드를 다른 사람에게 알려주지 마세요.\nEnter within 5 minutes. Never share this code. If you did not request it, ignore this email.`,
    });
    if(result.error)throw new Error('email_failed');
  } catch {
    db.prepare('UPDATE mfa_challenges SET code_hash=NULL WHERE id_hash=? AND code_hash=?').run(row.id_hash,codeHash);
    throw new Error('email_failed');
  }
}
export async function beginMfa(id:number,purpose:Purpose,method?:MfaMethod) {
  const db=getDb(),user=getUserById(id),factor=mfaFactor(id);if(!user)throw new Error('invalid_challenge');
  if(purpose==='setup'&&factor)throw new Error('already_enabled');
  if(purpose!=='setup'&&!factor)throw new Error('not_enabled');
  const chosen=purpose==='setup'?method:factor!.method;if(chosen!=='totp'&&chosen!=='email')throw new Error('invalid_method');
  const token=randomBytes(32).toString('hex'),secret=purpose==='setup'&&chosen==='totp'?newTotpSecret():null;
  db.transaction(()=>{
    db.prepare('DELETE FROM mfa_challenges WHERE expires_at<=? OR (user_id=? AND purpose=?)').run(Date.now(),id,purpose);
    db.prepare('INSERT INTO mfa_challenges(id_hash,user_id,method,purpose,version,secret,expires_at) VALUES (?,?,?,?,?,?,?)').run(hash(token),id,chosen,purpose,user.session_version,secret?seal(secret,id):null,Date.now()+TTL);
  })();
  let emailSent=chosen!=='email';
  try {if(chosen==='email'){await deliverMfaCode(token,purpose,id);emailSent=true;}}catch(e){if(purpose==='setup'){db.prepare('DELETE FROM mfa_challenges WHERE id_hash=?').run(hash(token));throw e;}}
  const maskedEmail=user.email.replace(/^(.).+(@.*)$/, '$1***$2');
  return {token,method:chosen,maskedEmail,emailSent,...(secret?{secret,uri:`otpauth://totp/${encodeURIComponent('Mail Service:'+user.email)}?secret=${secret}&issuer=Mail%20Service&algorithm=SHA1&digits=6&period=30`}:{})};
}
export function completeMfa(token:string,purpose:Purpose,code:string,userId?:number) {
  const db=getDb();
  return db.transaction(()=>{
    const row=challenge(token,purpose,userId);if(!row)return null;
    db.prepare('UPDATE mfa_challenges SET attempts=attempts+1 WHERE id_hash=?').run(row.id_hash);
    const factor=mfaFactor(row.user_id);let valid=false,counter:number|null=null;
    const recovery=code.replace(/[-\s]/g,'').toLowerCase();
    if(purpose!=='setup'&&/^[a-f0-9]{20}$/.test(recovery)) {
      valid=db.prepare('DELETE FROM mfa_recovery WHERE user_id=? AND code_hash=?').run(row.user_id,mac('recovery:'+row.user_id+':'+recovery)).changes===1;
    } else if(row.method==='totp') {
      const encrypted=purpose==='setup'?row.secret:factor?.secret;
      if(encrypted){counter=matchTotp(unseal(encrypted,row.user_id),code,purpose==='setup'?-1:factor!.last_counter);valid=counter!==null;}
    } else if(row.code_hash&&/^\d{6}$/.test(code))valid=timingSafeEqual(Buffer.from(row.code_hash),Buffer.from(mac(row.id_hash+':'+code)));
    if(!valid)return null;
    db.prepare('DELETE FROM mfa_challenges WHERE id_hash=?').run(row.id_hash);
    let recoveryCodes:string[]|undefined;
    if(purpose==='setup') {
      if(factor)return null;
      db.prepare('INSERT INTO mfa_factors(user_id,method,secret,last_counter) VALUES (?,?,?,?)').run(row.user_id,row.method,row.secret,counter??-1);
      recoveryCodes=Array.from({length:10},()=>randomBytes(10).toString('hex'));
      const insert=db.prepare('INSERT INTO mfa_recovery(user_id,code_hash) VALUES (?,?)');
      for(const value of recoveryCodes)insert.run(row.user_id,mac('recovery:'+row.user_id+':'+value));
      recoveryCodes=recoveryCodes.map(value=>value.match(/.{5}/g)!.join('-'));
      revokeUserSessions(row.user_id);
    } else if(purpose==='disable') {
      db.prepare('DELETE FROM mfa_factors WHERE user_id=?').run(row.user_id);
      db.prepare('DELETE FROM mfa_recovery WHERE user_id=?').run(row.user_id);
      revokeUserSessions(row.user_id);
    } else if(counter!==null) db.prepare('UPDATE mfa_factors SET last_counter=? WHERE user_id=?').run(counter,row.user_id);
    if(purpose!=='login')db.prepare('DELETE FROM mfa_challenges WHERE user_id=?').run(row.user_id);
    return {userId:row.user_id,version:getUserById(row.user_id)!.session_version,recoveryCodes};
  })();
}
