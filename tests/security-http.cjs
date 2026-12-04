/* eslint-disable @typescript-eslint/no-require-imports */
// Exercise a built app against a synthetic database, never the production database.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),cp=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),fixture=fs.mkdtempSync(path.join(os.tmpdir(),'mail-security-http-'));
(async()=>{
 let child;
 try {
  fs.mkdirSync(path.join(fixture,'data'));for(const name of ['.next','node_modules'])fs.symlinkSync(path.join(root,name),path.join(fixture,name));
  fs.copyFileSync(path.join(root,'package.json'),path.join(fixture,'package.json'));
  const Database=require('better-sqlite3'),{hashSync}=require('bcryptjs');const db=new Database(path.join(fixture,'data/mail.db'));
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, role TEXT, created_at TEXT)');
  db.prepare('INSERT INTO users VALUES (1,?,?,?,?)').run('http-audit@company.co',hashSync('synthetic-test-password',10),'admin',new Date().toISOString());db.close();
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));
  const base=`http://127.0.0.1:${port}`;let logs='';
  child=cp.spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(port)],{cwd:fixture,env:{...process.env,NODE_ENV:'production',BASE_URL:base,JWT_SECRET:'isolated-http-test-secret-32-characters',RESEND_API_KEY:'',OPENAI_API_KEY:'',GEMINI_API_KEY:''},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',b=>logs+=b);child.stderr.on('data',b=>logs+=b);
  let ready=false;for(let i=0;i<40;i++){try{if((await fetch(base+'/login')).status===200){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,250));}
  assert.ok(ready,'Test server did not start: '+logs);
  assert.equal((await fetch(base+'/api/subscribers?page=1')).status,401);
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:'http-audit@company.co',password:'synthetic-test-password'})});
  assert.equal(login.status,200,'Login failed: '+logs);
  let cookie=login.headers.get('set-cookie').split(';')[0];
  const allowed=await fetch(base+'/api/subscribers?page=1',{headers:{cookie}});assert.equal(allowed.status,200);assert.equal((await allowed.json()).total,0);
  assert.equal((await fetch(base+'/api/auth/password',{method:'POST',headers:{cookie,origin:'https://attacker.invalid','content-type':'application/json'},body:'{}'})).status,403);
  // Enroll an authenticator against the real HTTP API, then enforce the second factor.
  const ts=require('typescript'),Module=require('node:module');
  const totpModule=new Module(path.join(root,'src/lib/totp.ts'),module);
  totpModule._compile(ts.transpileModule(fs.readFileSync(path.join(root,'src/lib/totp.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path.join(root,'src/lib/totp.ts'));
  const {totpCode}=totpModule.exports;
  const post=(url,body,sessionCookie=cookie)=>fetch(base+url,{method:'POST',headers:{cookie:sessionCookie,origin:base,'content-type':'application/json'},body:JSON.stringify(body)});
  const enrollment=await post('/api/settings/mfa',{action:'setup',method:'totp',password:'synthetic-test-password'});assert.equal(enrollment.status,200);
  const setup=await enrollment.json();assert.match(setup.qr,/^data:image\/png/);
  const confirmation=await post('/api/settings/mfa',{action:'confirm',token:setup.token,code:totpCode(setup.secret,Math.floor(Date.now()/30000))});assert.equal(confirmation.status,200);
  const enabled=await confirmation.json();assert.equal(enabled.recoveryCodes.length,10);
  assert.equal((await fetch(base+'/api/subscribers?page=1',{headers:{cookie}})).status,401);
  const secondLogin=await post('/api/auth/login',{email:'http-audit@company.co',password:'synthetic-test-password'},'');
  assert.equal((await secondLogin.json()).mfaRequired,true);
  const challengeCookie=secondLogin.headers.getSetCookie().find(c=>c.startsWith('mail_mfa=')).split(';')[0];
  assert.equal((await fetch(base+'/api/subscribers?page=1',{headers:{cookie:challengeCookie}})).status,401);
  const verified=await post('/api/auth/mfa',{action:'verify',code:enabled.recoveryCodes[0]},challengeCookie);assert.equal(verified.status,200);
  cookie=verified.headers.getSetCookie().find(c=>c.startsWith('mail_session=')).split(';')[0];
  assert.equal((await fetch(base+'/api/subscribers?page=1',{headers:{cookie}})).status,200);
  assert.equal((await post('/api/auth/mfa',{action:'verify',code:enabled.recoveryCodes[0]},challengeCookie)).status,401);
  const password=await fetch(base+'/api/auth/password',{method:'POST',headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify({currentPassword:'synthetic-test-password',newPassword:'new-synthetic-password'})});assert.equal(password.status,200);
  assert.equal((await fetch(base+'/api/subscribers?page=1',{headers:{cookie}})).status,401);
  assert.equal((await fetch(base+'/_next/image?url=%2Fmissing.png&w=640&q=75')).status,404);
  console.log('PASS: built app login, MFA enrollment, password-only access denied, recovery login, CSRF rejection, session revocation and disabled image transformer.');
 }finally{if(child){child.kill('SIGTERM');await new Promise(resolve=>child.once('exit',resolve));}fs.rmSync(fixture,{recursive:true,force:true});}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
