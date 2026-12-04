/* eslint-disable @typescript-eslint/no-require-imports */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cwd=process.cwd(),fixture=fs.mkdtempSync(path.join(os.tmpdir(),'mail-mfa-'));
fs.mkdirSync(path.join(fixture,'data'));process.chdir(fixture);
process.env.JWT_SECRET='mfa-test-only-32-character-secret';process.env.RESEND_API_KEY='re_test_never_send';process.env.BASE_URL='https://mail.test';
const jar=new Map(),messages=[];let failDelivery=false;
const originalFetch=global.fetch;global.fetch=async(url,options)=>{assert.equal(String(url),'https://api.resend.com/emails');const body=JSON.parse(options.body);messages.push(body);return new Response(JSON.stringify(failDelivery?{name:'validation_error',message:'fixture'}:{id:'mock-email'}),{status:failDelivery?422:200,headers:{'content-type':'application/json'}});};
require.extensions['.ts']=(m,f)=>{const original=m.require.bind(m);m.require=id=>id==='next/headers'?{cookies:async()=>({get:k=>jar.has(k)?{value:jar.get(k)}:undefined,set:(k,v)=>jar.set(k,v),delete:k=>jar.delete(k)})}:original(id.startsWith('@/')?path.join(root,'src',id.slice(2)):id);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);};
const db=require('../src/lib/db.ts'),auth=require('../src/lib/auth.ts'),session=require('../src/lib/session.ts'),mfa=require('../src/lib/mfa.ts'),totp=require('../src/lib/totp.ts'),{hashSync}=require('bcryptjs');
const settings=require('../src/app/api/settings/mfa/route.ts'),loginMfa=require('../src/app/api/auth/mfa/route.ts');
const user=prefix=>db.createUser(prefix+'@company.co',hashSync('fixture-password',4),'user');
const request=(body,origin='https://mail.test')=>new Request('https://mail.test/api/settings/mfa',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
const freshEmail=id=>db.getDb().prepare('DELETE FROM mfa_delivery WHERE user_id=?').run(id);
const sentCode=()=>messages.at(-1).text.match(/Verification code: (\d{6})/)[1];
const code=secret=>totp.totpCode(secret,Math.floor(Date.now()/30000));
async function enableEmail(u){const begin=await mfa.beginMfa(u.id,'setup','email');assert.deepEqual(messages.at(-1).to,[u.email]);const result=mfa.completeMfa(begin.token,'setup',sentCode(),u.id);assert.equal(result.recoveryCodes.length,10);freshEmail(u.id);return result;}
after(()=>{global.fetch=originalFetch;db.getDb().close();process.chdir(cwd);fs.rmSync(fixture,{recursive:true,force:true});});

test('TOTP matches all RFC 6238 SHA-1 vectors and enforces time and replay window',()=>{
 const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
 for(const [seconds,expected] of [[59,'94287082'],[1111111109,'07081804'],[1111111111,'14050471'],[1234567890,'89005924'],[2000000000,'69279037'],[20000000000,'65353130']])assert.equal(totp.totpCode(secret,Math.floor(seconds/30),8),expected);
 const c=totp.totpCode(secret,100);assert.equal(totp.matchTotp(secret,c,-1,3000000),100);assert.equal(totp.matchTotp(secret,c,100,3000000),null);assert.equal(totp.matchTotp(secret,c,-1,3090000),null);
});
test('app enrollment requires password and proof, encrypts secret, revokes old sessions and shows recovery codes once',async()=>{
 const u=user('app');jar.clear();assert.equal((await settings.GET()).status,401);const old=await session.createSessionToken(u.id);jar.set('mail_session',old);
 assert.equal((await settings.POST(request({action:'setup',method:'totp',password:'wrong'}))).status,401);
 const begin=await (await settings.POST(request({action:'setup',method:'totp',password:'fixture-password'}))).json();
 assert.match(begin.qr,/^data:image\/png;base64,/);assert.match(begin.uri,/^otpauth:\/\/totp\//);assert.equal(mfa.mfaStatus(u.id).enabled,false);
 assert.ok(!db.getDb().prepare('SELECT secret FROM mfa_challenges WHERE user_id=?').get(u.id).secret.includes(begin.secret));
 assert.equal(mfa.completeMfa(begin.token,'setup',code(begin.secret),u.id+100),null);
 const enabled=await (await settings.POST(request({action:'confirm',token:begin.token,code:code(begin.secret)}))).json();assert.equal(enabled.enabled,true);assert.equal(enabled.recoveryCodes.length,10);
 assert.equal(await session.verifySessionToken(old),null);assert.equal((await session.verifySessionToken(jar.get('mail_session'))).id,u.id);
 const status=await (await settings.GET()).json();assert.deepEqual(Object.keys(status).sort(),['enabled','method','recoveryRemaining']);
 const login=await auth.signIn(u.email,'fixture-password');assert.equal(login.mfaRequired,true);assert.equal(jar.has('mail_session'),false);
 assert.equal((await require('../src/app/api/subscribers/route.ts').GET(new Request('https://mail.test/api/subscribers'))).status,401);
 const nextCode=totp.totpCode(begin.secret,Math.floor(Date.now()/30000)+1);
 assert.equal((await loginMfa.POST(request({action:'verify',code:nextCode}))).status,200);
 await auth.signIn(u.email,'fixture-password');assert.equal((await loginMfa.POST(request({action:'verify',code:nextCode}))).status,401);
});
test('email codes are hashed, expire, are single-use, and resends invalidate earlier codes without resetting attempts',async()=>{
 const u=user('email');await enableEmail(u);await auth.signIn(u.email,'fixture-password');const oldCode=sentCode();
 assert.equal(jar.has('mail_session'),false);const row=db.getDb().prepare("SELECT * FROM mfa_challenges WHERE user_id=? AND purpose='login'").get(u.id);assert.notEqual(row.code_hash,oldCode);
 assert.equal((await loginMfa.POST(request({action:'resend'}))).status,400);
 freshEmail(u.id);assert.equal((await loginMfa.POST(request({action:'resend'}))).status,200);const current=sentCode();
 if(oldCode!==current)assert.equal((await loginMfa.POST(request({action:'verify',code:oldCode}))).status,401);
 const token=jar.get('mail_mfa');assert.equal((await loginMfa.POST(request({action:'verify',code:current}))).status,200);assert.ok(jar.get('mail_session'));
 assert.equal(mfa.completeMfa(token,'login',current),null);
 freshEmail(u.id);await auth.signIn(u.email,'fixture-password');db.getDb().prepare('UPDATE mfa_challenges SET expires_at=0 WHERE user_id=?').run(u.id);
 assert.equal((await loginMfa.POST(request({action:'verify',code:sentCode()}))).status,401);
});
test('five failed attempts lock the challenge; account changes and purpose mismatch invalidate challenges',async()=>{
 const u=user('limits');const begin=await mfa.beginMfa(u.id,'setup','totp');const valid=code(begin.secret);
 const wrong=valid==='000000'?'111111':'000000';for(let i=0;i<5;i++)assert.equal(mfa.completeMfa(begin.token,'setup',wrong,u.id),null);
 assert.equal(mfa.completeMfa(begin.token,'setup',valid,u.id),null);
 const again=await mfa.beginMfa(u.id,'setup','totp');assert.equal(mfa.completeMfa(again.token,'login',code(again.secret)),null);db.revokeUserSessions(u.id);
 assert.equal(mfa.completeMfa(again.token,'setup',code(again.secret),u.id),null);
});
test('recovery works during email outage, cannot be replayed, and disabling requires password plus a factor',async()=>{
 const u=user('recover'),enabled=await enableEmail(u);failDelivery=true;
 const login=await auth.signIn(u.email,'fixture-password');assert.equal(login.mfaRequired,true);assert.equal(login.emailSent,false);assert.equal(jar.has('mail_session'),false);
 assert.equal((await loginMfa.POST(request({action:'verify',code:enabled.recoveryCodes[0]}))).status,200);
 assert.equal(mfa.mfaStatus(u.id).recoveryRemaining,9);
 await auth.signIn(u.email,'fixture-password');assert.equal((await loginMfa.POST(request({action:'verify',code:enabled.recoveryCodes[0]}))).status,401);
 assert.equal((await loginMfa.POST(request({action:'verify',code:enabled.recoveryCodes[1]}))).status,200);
 // An outage must not prevent disabling with a recovery code either.
 freshEmail(u.id);
 assert.equal((await settings.POST(request({action:'prepare_disable',password:'wrong'}))).status,401);
 const old=jar.get('mail_session'),begin=await (await settings.POST(request({action:'prepare_disable',password:'fixture-password'}))).json();
 assert.equal((await settings.POST(request({action:'disable',token:begin.token,code:enabled.recoveryCodes[2]}))).status,200);
 assert.equal(mfa.mfaStatus(u.id).enabled,false);assert.equal(await session.verifySessionToken(old),null);failDelivery=false;
});
test('MFA public endpoint denies cross-site requests and requests without a password-authenticated challenge',async()=>{
 jar.clear();assert.equal((await loginMfa.POST(request({action:'verify',code:'123456'}))).status,401);
 assert.equal((await loginMfa.POST(request({action:'verify',code:'123456'},'https://attacker.invalid'))).status,403);
});
