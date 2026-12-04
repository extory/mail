"use client";

import { useState } from "react";
import Link from "next/link";
import { LocaleProvider, useLocale } from "@/components/locale-provider";
import { mfaErrorText } from "@/lib/mfa-labels";
import { useRouter } from "next/navigation";

export default function LoginPage() {return <LocaleProvider><LoginForm /></LocaleProvider>;}

function LoginForm() {
  const {locale}=useLocale(),ko=locale==="ko";
  const [challenge,setChallenge]=useState<{method:string;maskedEmail:string}|null>(null);
  const [code,setCode]=useState("");
  const [notice,setNotice]=useState("");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(challenge?"/api/auth/mfa":"/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(challenge?{action:"verify",code}:{ email, password }),
      });
      const data = await res.json();
      if (data.error) {
        setError(res.status===429?mfaErrorText("rate_limit",ko):challenge||data.error==="mfa_start_failed"?mfaErrorText(data.error,ko):data.error);
      } else if(data.mfaRequired) {
        setChallenge(data);setPassword("");setCode("");
        if(data.emailSent===false)setError(mfaErrorText("email_failed",ko));
      } else {
        router.push("/dashboard");
      }
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#2B7FFF] to-[#00C950] flex items-center justify-center">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" />
                <polyline points="22,6 12,13 2,6" />
              </svg>
            </div>
            <span className="text-[16px] font-semibold tracking-tight text-[#111827]">Mail Service</span>
          </Link>
        </div>

        <div className="bg-white rounded-xl border border-[#e5e7eb] p-6">
          <h1 className="text-[18px] font-semibold text-center mb-6">Log in</h1>

          <form onSubmit={handleSubmit} className="space-y-4">
            {!challenge&&<>
            <div>
              <label className="block text-[12px] font-medium text-[#6b7280] mb-1.5">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full border border-[#e5e7eb] rounded-lg px-3 h-[38px] text-[13px] focus:outline-none focus:ring-2 focus:ring-[#155DFC]/20 focus:border-[#155DFC] transition-all placeholder:text-[#9ca3af]"
                required
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#6b7280] mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full border border-[#e5e7eb] rounded-lg px-3 h-[38px] text-[13px] focus:outline-none focus:ring-2 focus:ring-[#155DFC]/20 focus:border-[#155DFC] transition-all placeholder:text-[#9ca3af]"
                required
              />
            </div>

            </>}
            {challenge&&<div className="space-y-3">
              <h2 className="font-semibold">{ko?"2단계 인증":"Two-factor authentication"}</h2>
              <p className="text-sm">{challenge.method==="email"?(ko?`${challenge.maskedEmail}로 전송된 코드를 입력하세요.`:`Enter the code sent to ${challenge.maskedEmail}.`):(ko?"인증 앱의 6자리 코드를 입력하세요.":"Enter the six-digit code from your authenticator app.")}</p>
              <label className="block text-sm">{ko?"인증 코드 또는 복구 코드":"Verification or recovery code"}<input autoFocus autoComplete="one-time-code" required maxLength={64} className="w-full rounded-lg border p-2" value={code} onChange={e=>setCode(e.target.value)}/></label>
              <p className="text-xs text-gray-500">{ko?"요청은 5분 후 만료됩니다. 기기나 이메일을 사용할 수 없다면 저장한 복구 코드를 입력하세요.":"This request expires in 5 minutes. If your device or email is unavailable, enter a saved recovery code."}</p>
              {challenge.method==="email"&&<button type="button" disabled={loading} className="text-sm text-blue-600" onClick={async()=>{setLoading(true);setError("");setNotice("");try{const r=await fetch("/api/auth/mfa",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"resend"})}),d=await r.json();if(!r.ok)throw new Error(r.status===429?"rate_limit":d.error);setNotice(ko?"코드를 다시 보냈습니다.":"Code resent.");}catch(e){setError(mfaErrorText(e instanceof Error?e.message:"failed",ko));}finally{setLoading(false);}}}>{ko?"코드 재발송":"Resend code"}</button>}
              <button type="button" disabled={loading} onClick={()=>{setChallenge(null);setCode("");setError("");setNotice("");}} className="block text-sm">{ko?"처음부터 다시 로그인":"Start sign-in again"}</button>
            </div>}
            {notice&&<p role="status" className="text-sm text-blue-600">{notice}</p>}
            {error && (
              <p className="text-[12px] text-[#ef4444] font-medium">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#155DFC] text-white h-[38px] rounded-lg text-[13px] font-medium hover:bg-[#0f4ad4] disabled:opacity-50 transition-colors"
            >
              {loading ? "..." : challenge?(ko?"인증하고 로그인":"Verify and sign in"):"Log in"}
            </button>
          </form>
        </div>

        <p className="text-center text-[12px] text-[#9ca3af] mt-4">
          Don&apos;t have an account?{" "}
          <Link href="/signup" className="text-[#155DFC] hover:underline font-medium">
            Sign up
          </Link>
        </p>
      </div>
    </div>
  );
}
