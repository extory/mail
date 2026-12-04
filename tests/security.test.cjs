/* eslint-disable @typescript-eslint/no-require-imports */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cwd=process.cwd(),fixture=fs.mkdtempSync(path.join(os.tmpdir(),'mail-security-'));
fs.mkdirSync(path.join(fixture,'data'));process.chdir(fixture);
process.env.JWT_SECRET='synthetic-only-32-character-secret';process.env.BASE_URL='https://mail.test';
const cookieJar=new Map();
require.extensions['.ts']=(m,f)=>{
 const original=m.require.bind(m);
 m.require=id=>id==='next/headers'?{cookies:async()=>({get:key=>cookieJar.has(key)?{value:cookieJar.get(key)}:undefined,set:(key,value)=>cookieJar.set(key,value),delete:key=>cookieJar.delete(key)})}:original(id.startsWith('@/')?path.join(root,'src',id.slice(2)):id);
 m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
};
const db=require('../src/lib/db.ts'),session=require('../src/lib/session.ts'),auth=require('../src/lib/auth.ts'),{hashSync}=require('bcryptjs');
const user=db.createUser('audit@company.co',hashSync('test-password',10),'admin');
const req=(method='GET',origin)=>new Request('https://mail.test/api/subscribers',{method,headers:origin?{origin}:{}});
after(()=>{db.getDb().close();process.chdir(cwd);fs.rmSync(fixture,{recursive:true,force:true});});

test('sessions fail closed, require a real user, and revoke on password change and logout',async()=>{
 const token=await session.createSessionToken(user.id);
 assert.equal((await session.verifySessionToken(token)).id,user.id);
 const secret=process.env.JWT_SECRET;delete process.env.JWT_SECRET;
 assert.equal(await session.verifySessionToken(token),null);
 await assert.rejects(()=>session.createSessionToken(user.id));process.env.JWT_SECRET=secret;
 const {SignJWT}=require('jose');
 const old=await new SignJWT({id:user.id,role:'admin'}).setProtectedHeader({alg:'HS256'}).setExpirationTime('7d').sign(new TextEncoder().encode(secret));
 assert.equal(await session.verifySessionToken(old),null);
 await auth.changePassword(user.id,'test-password','new-password');
 assert.equal(await session.verifySessionToken(token),null);
 const newToken=await session.createSessionToken(user.id);cookieJar.set('mail_session',newToken);
 await auth.signOut();assert.equal(await session.verifySessionToken(newToken),null);assert.equal(cookieJar.has('mail_session'),false);
});
test('route-level authorization blocks reads and writes even without proxy; exact origin enforced',async()=>{
 const route=require('../src/app/api/subscribers/route.ts');
 cookieJar.clear();assert.equal((await route.GET(req())).status,401);assert.equal((await route.POST(req('POST'))).status,401);
 cookieJar.set('mail_session',await session.createSessionToken(user.id));
 assert.equal((await route.POST(req('POST','https://mail.test.attacker.invalid'))).status,403);
 const {validRequestOrigin}=require('../src/lib/request-security.ts');
 assert.equal(validRequestOrigin(req('POST','https://mail.test')),true);
 assert.equal(validRequestOrigin(req('POST','null')),false);
 assert.equal(validRequestOrigin(req('POST','https://sibling.test')),false);
 const {NextRequest}=require('next/server');
 const response=await route.GET(new NextRequest('https://mail.test/api/subscribers?page=1'));
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');cookieJar.clear();
});
test('proxy checks auth routes for CSRF and rejects forged or revoked sessions',async()=>{
 const {proxy}=require('../src/proxy.ts'),{NextRequest}=require('next/server');
 assert.equal((await proxy(new NextRequest('https://mail.test/api/auth/login',{method:'POST',headers:{origin:'https://mail.test.attacker.invalid'}}))).status,403);
 assert.equal((await proxy(new NextRequest('https://mail.test/api/subscribers'))).status,401);
 const token=await session.createSessionToken(user.id);
 const request=new NextRequest('https://mail.test/api/subscribers',{headers:{cookie:'mail_session='+token}});
 assert.equal((await proxy(request)).headers.get('x-middleware-next'),'1');
 db.revokeUserSessions(user.id);assert.equal((await proxy(request)).status,401);
});
test('credential attempts are persisted and bounded; oversized and malformed auth input rejected',async()=>{
 const {authInput}=require('../src/lib/auth-input.ts');
 const input=(body,ip='test-ip')=>new Request('https://mail.test/api/auth/login',{method:'POST',headers:{origin:'https://mail.test','x-real-ip':ip},body});
 assert.equal((await authInput(input('{'))).status,400);
 assert.equal((await authInput(input('x'.repeat(8193)))).status,413);
 for(let i=0;i<10;i++)assert.equal((await authInput(input(JSON.stringify({email:'limited@company.co',password:'12345678'}),'different-'+i))).email,'limited@company.co');
 assert.equal((await authInput(input(JSON.stringify({email:'limited@company.co',password:'12345678'}),'new-ip'))).status,429);
 assert.ok(db.getDb().prepare('SELECT COUNT(*) as c FROM auth_attempts').get().c>0);
});
test('all private route handlers have independent authentication; public endpoints are explicitly listed',()=>{
 const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
 const publicRoutes=['auth/login','auth/signup','auth/status','auth/mfa','unsubscribe','webhooks/resend'];
 for(const f of walk(path.join(root,'src/app/api')).filter(f=>f.endsWith('/route.ts'))){
  const name=path.relative(path.join(root,'src/app/api'),f).replace('/route.ts','');
  if(publicRoutes.includes(name))continue;
  const source=fs.readFileSync(f,'utf8');
  assert.match(source,/withAuth/,name);assert.doesNotMatch(source,/export async function (GET|POST|PATCH|DELETE|PUT)/,name);
 }
 assert.equal(fs.statSync(path.join(fixture,'data/mail.db')).mode&511,0o600);
});
test('existing unsubscribe token signatures survive the security update',()=>{
 const {createHmac}=require('node:crypto'),links=require('../src/lib/unsubscribe.ts');const email='legacy@company.co';
 const token=Buffer.from(JSON.stringify({email,sig:createHmac('sha256',process.env.JWT_SECRET).update(email).digest('hex')})).toString('base64url');
 assert.equal(links.verifyUnsubscribeToken(token),email);
 const saved=process.env.JWT_SECRET;delete process.env.JWT_SECRET;assert.equal(links.verifyUnsubscribeToken(token),null);process.env.JWT_SECRET=saved;
});
