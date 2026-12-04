"use client";
import { useEffect, useState } from 'react';
import { useLocale } from './locale-provider';
import { mfaErrorText } from '@/lib/mfa-labels';
type Status={enabled:boolean;method:'totp'|'email'|null;recoveryRemaining:number};
type Setup={token:string;method:'totp'|'email';secret?:string;qr?:string;maskedEmail:string;purpose:'setup'|'disable'};
export function MfaSettings(){
  const {locale}=useLocale(),ko=locale==='ko';
  const [status,setStatus]=useState<Status|null>(null),[method,setMethod]=useState<'totp'|'email'>('totp');
  const [password,setPassword]=useState(''),[code,setCode]=useState(''),[setup,setSetup]=useState<Setup|null>(null);
  const [recovery,setRecovery]=useState<string[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{let active=true;fetch('/api/settings/mfa',{cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error();return r.json();}).then(data=>{if(active)setStatus(data);}).catch(()=>{if(active)setError('load');});return()=>{active=false;};},[]);
  const action=async(kind:'start'|'confirm'|'resend')=>{
    if(busy)return;setBusy(true);setError('');setNotice('');
    try{
      const body=kind==='start'?{action:status?.enabled?'prepare_disable':'setup',method,password}:kind==='resend'?{action:'resend',token:setup?.token,purpose:setup?.purpose}:{action:setup?.purpose==='disable'?'disable':'confirm',token:setup?.token,code};
      const r=await fetch('/api/settings/mfa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),data=await r.json();
      if(!r.ok)throw new Error(r.status===429?'rate_limit':data.error);
      if(kind==='start'){setSetup({...data,purpose:status?.enabled?'disable':'setup'});setPassword('');setCode('');setRecovery(null);if(data.emailSent===false)setError('email_failed');}
      else if(kind==='resend')setNotice(ko?'인증 메일을 다시 보냈습니다.':'Verification email sent.');
      else {setStatus(data);setSetup(null);setCode('');setRecovery(data.recoveryCodes??null);setNotice(ko?'2단계 인증 설정을 저장했습니다.':'Two-factor authentication updated.');}
    }catch(e){setError(e instanceof Error?e.message:'failed');}finally{setBusy(false);}
  };
  const input='w-full border border-border rounded-lg px-3 py-2 text-sm';
  return <section className="mb-5 rounded-xl border border-border bg-white p-5 space-y-3">
    <h2 className="font-semibold">{ko?'2단계 인증':'Two-factor authentication'}</h2>
    <p className="text-sm text-text-secondary">{ko?'비밀번호 확인 후 인증 앱 또는 이메일의 코드를 한 번 더 확인합니다. 앱 방식을 권장합니다.':'After your password, verify a code from your authenticator app or email. An authenticator app is recommended.'}</p>
    {!status&&!error&&<p>{ko?'불러오는 중…':'Loading…'}</p>}
    {status&&<p className="text-sm">{status.enabled?(ko?`사용 중: ${status.method==='totp'?'인증 앱':'이메일'} · 남은 복구 코드 ${status.recoveryRemaining}개`:`Enabled: ${status.method==='totp'?'Authenticator app':'Email'} · ${status.recoveryRemaining} recovery codes remaining`):(ko?'현재 사용하지 않음':'Currently disabled')}</p>}
    {recovery&&<div className="rounded-lg border border-brand p-3 space-y-2">
      <strong>{ko?'복구 코드를 지금 보관하세요':'Save your recovery codes now'}</strong>
      <p className="text-sm">{ko?'각 코드는 한 번만 사용할 수 있으며, 이 화면을 닫으면 다시 표시되지 않습니다. 비밀번호와 따로 안전한 곳에 보관하세요.':'Each code works once and will not be shown again after closing this screen. Store them securely, separate from your password.'}</p>
      <textarea aria-label={ko?'복구 코드':'Recovery codes'} readOnly rows={10} value={recovery.join('\n')} className={input+' font-mono'} />
      <button type="button" onClick={()=>{const blob=new Blob([recovery.join('\n')],{type:'text/plain'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='mail-recovery-codes.txt';a.click();URL.revokeObjectURL(url);}} className="text-brand">{ko?'복구 코드 다운로드':'Download recovery codes'}</button>
      <button type="button" onClick={()=>setRecovery(null)} className="block text-sm">{ko?'안전하게 보관했습니다':'I have saved these securely'}</button>
    </div>}
    {status&&!setup&&!recovery&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void action('start');}}>
      {!status.enabled&&<label className="block text-sm">{ko?'인증 방식':'Verification method'}<select className={input} value={method} onChange={e=>setMethod(e.target.value as 'totp'|'email')}><option value="totp">Authy / Google Authenticator</option><option value="email">{ko?'이메일 코드':'Email code'}</option></select></label>}
      {status.enabled&&<p className="text-xs text-text-secondary">{ko?'방식을 바꾸려면 현재 인증 또는 복구 코드로 해제한 뒤 다시 등록하세요.':'To change methods, disable with your current factor or recovery code, then enroll again.'}</p>}
      <label className="block text-sm">{ko?'현재 비밀번호':'Current password'}<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} className={input}/></label>
      <button disabled={busy} className="bg-brand text-white rounded-lg px-4 py-2 disabled:opacity-50">{busy?'…':status.enabled?(ko?'해제 인증 시작':'Verify to disable'):(ko?'설정 시작':'Set up')}</button>
    </form>}
    {setup&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void action('confirm');}}>
      {setup.qr&&<div><p className="text-sm">{ko?'인증 앱에서 QR을 스캔하거나 아래 키를 직접 입력하세요.':'Scan with your authenticator app or enter the key below.'}</p>
      {/* QR is generated locally; never send the enrollment secret to an image service. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={setup.qr} alt={ko?'인증 앱 등록 QR':'Authenticator enrollment QR'} width={240} height={240}/><code className="block break-all select-all">{setup.secret}</code></div>}
      <p className="text-sm">{setup.method==='email'?(ko?`${setup.maskedEmail}로 보낸 코드를 5분 이내에 입력하세요.`:`Enter the code sent to ${setup.maskedEmail} within 5 minutes.`):(ko?'인증 앱의 6자리 코드를 입력하세요.':'Enter the six-digit code from your app.')}{setup.purpose==='disable'&&(ko?' 복구 코드도 사용할 수 있습니다.':' You can also use a recovery code.')}</p>
      <label className="block text-sm">{ko?'인증 코드':'Verification code'}<input autoComplete="one-time-code" required maxLength={64} value={code} onChange={e=>setCode(e.target.value)} className={input}/></label>
      <button disabled={busy} className="bg-brand text-white rounded-lg px-4 py-2 disabled:opacity-50">{busy?'…':setup.purpose==='disable'?(ko?'2단계 인증 해제':'Disable two-factor authentication'):(ko?'확인하고 활성화':'Verify and enable')}</button>
      {setup.method==='email'&&<button type="button" disabled={busy} onClick={()=>void action('resend')} className="ml-3 text-brand">{ko?'코드 재발송':'Resend code'}</button>}
      <button type="button" disabled={busy} onClick={()=>{setSetup(null);setCode('');setError('');}} className="block text-sm">{ko?'취소':'Cancel'}</button>
    </form>}
    {notice&&<p role="status" className="text-sm text-brand">{notice}</p>}
    {error&&<p role="alert" className="text-sm text-danger">{mfaErrorText(error,ko)}</p>}
  </section>;
}
