"use client";

import { useState, useEffect } from "react";
import { useLocale } from "@/components/locale-provider";
import { Pagination, type PageSize } from "@/components/pagination";

interface Overall {
  total_sent: number;
  total_delivered: number;
  total_opened: number;
  total_clicked: number;
  total_bounced: number;
  total_failed: number;
  total_suppressed: number;
}

interface Campaign {
  send_log_id: number;
  target_group_id: number | null;
  group_name: string | null;
  subject: string;
  sent_at: string;
  recipient_count: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  complained: number;
  failed: number;
  suppressed: number;
}

function pct(n: number, total: number): string {
  if (total === 0) return "0%";
  return (n / total * 100).toFixed(1) + "%";
}

export default function StatisticsPage() {
  const { t, locale } = useLocale();
  const ko=locale === "ko";
  const [overall, setOverall] = useState<Overall | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(30);

  const [searchInput,setSearchInput]=useState("");
  const [search,setSearch]=useState("");
  const [field,setField]=useState("all");
  const [groupId,setGroupId]=useState("");
  const [excludeTests,setExcludeTests]=useState(false);
  const [groups,setGroups]=useState<{id:number;name:string}[]>([]);
  const [testGroups,setTestGroups]=useState<number[]>([]);
  const [draftTests,setDraftTests]=useState<number[]>([]);
  const [showTests,setShowTests]=useState(false);
  const [saving,setSaving]=useState(false);
  const [actionError,setActionError]=useState("");
  const [unknownCount,setUnknownCount]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const params=new URLSearchParams({page:String(page),pageSize:String(pageSize),search,field,excludeTests:String(excludeTests)});
    if(groupId)params.set("groupId",groupId);
    fetch(`/api/statistics?${params}`, {signal:controller.signal})
      .then(r => {if (!r.ok) throw new Error(); return r.json();})
      .then(d => {if(controller.signal.aborted)return;setGroups(d.groups);setTestGroups(d.testGroupIds);setUnknownCount(d.unknownCount);setError(false); setOverall(d.overall); setCampaigns(d.campaigns); setTotal(d.total); setPage(d.page); setLoading(false);})
      .catch(() => {if (!controller.signal.aborted) {setError(true); setLoading(false);}});
    return () => controller.abort();
  }, [page, pageSize, search, field, groupId, excludeTests, refresh]);
  async function saveSettings(method:"PUT"|"PATCH", body:object) {
    if(saving)return;
    setSaving(true);setActionError("");
    try {
      const response=await fetch("/api/statistics",{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!response.ok)throw new Error();
      setShowTests(false);setLoading(true);setRefresh(v=>v+1);
    } catch {setActionError(ko?"저장하지 못했습니다. 다시 시도해 주세요.":"Unable to save. Please try again.");}
    finally{setSaving(false);}
  }
  const changeFilter=()=>{setPage(1);setLoading(true);};

  return (
    <div className="max-w-6xl mx-auto">
      <h1 className="text-[22px] font-semibold text-text-primary tracking-tight">
        {t("stats.title")}
      </h1>
      <p className="text-[14px] text-text-secondary mt-1 mb-6">
        {t("stats.description")}
      </p>

      {/* Webhook setup note */}
      <div className="bg-[#155DFC]/[0.04] border border-[#155DFC]/10 rounded-xl px-4 py-3 mb-6">
        <p className="text-[12px] text-text-secondary">
          {t("stats.webhook_note", { url: "/api/webhooks/resend" })}
        </p>
      </div>

      <section className="rounded-xl border border-border bg-white p-4 mb-6 space-y-3">
        <form onSubmit={e=>{e.preventDefault();changeFilter();setSearch(searchInput);setRefresh(v=>v+1);}} className="flex flex-wrap gap-2">
          <select aria-label={ko?"검색 범위":"Search field"} value={field} onChange={e=>{changeFilter();setField(e.target.value);}} className="border rounded-lg p-2 text-sm"><option value="all">{ko?"제목 + 그룹":"Subject + group"}</option><option value="subject">{ko?"제목":"Subject"}</option><option value="group">{ko?"그룹명":"Group name"}</option></select>
          <input aria-label={ko?"캠페인 검색":"Search campaigns"} placeholder={ko?"제목 또는 그룹명 검색":"Search subject or group name"} value={searchInput} maxLength={200} onChange={e=>setSearchInput(e.target.value)} className="border rounded-lg p-2 text-sm flex-1 min-w-40"/>
          <button className="bg-brand text-white px-4 rounded-lg">{ko?"검색":"Search"}</button>
          <select aria-label={ko?"그룹 필터":"Group filter"} value={groupId} onChange={e=>{changeFilter();setGroupId(e.target.value);}} className="border rounded-lg p-2 text-sm"><option value="">{ko?"모든 그룹":"All groups"}</option><option value="0">{ko?"전체 구독자 발송":"Sent to all subscribers"}</option><option value="-1">{ko?"그룹 미확인":"Unknown group"}</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}{testGroups.includes(g.id)?(ko?" [테스트]":" [Test]"):""}</option>)}</select>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={excludeTests} onChange={e=>{changeFilter();setExcludeTests(e.target.checked);}}/>{ko?"테스트 제외":"Exclude tests"}</label>
          <button type="button" onClick={()=>{setDraftTests([...testGroups]);setShowTests(v=>!v);}} className="text-brand text-sm">{ko?"테스트 태그 관리":"Manage test tags"} ({testGroups.length})</button>
          <button type="button" onClick={()=>{changeFilter();setSearchInput("");setSearch("");setField("all");setGroupId("");setExcludeTests(false);setRefresh(v=>v+1);}} className="text-sm">{ko?"초기화":"Reset"}</button>
        </form>
        <p className="text-xs text-text-secondary">{ko?"검색·필터는 아래 합계와 캠페인 목록 전체에 적용됩니다. 테스트 제외는 등록된 그룹을 대상으로 발송한 캠페인만 제외하며 수신자나 발송 설정을 변경하지 않습니다.":"Filters apply to totals and campaigns. Excluding tests removes campaigns sent to configured test groups without changing recipients or send settings."}</p>
        {unknownCount>0&&<p className="text-xs text-warning">{ko?`과거 ${unknownCount}건의 발송 그룹이 기록되지 않았습니다. 표에서 그룹을 지정하면 필터와 테스트 제외에 반영됩니다. 미확인 기록은 자동 제외되지 않습니다.`:`${unknownCount} campaigns have no recorded group. Assign a group in the table to include them in group filters and test exclusions. Unknown campaigns are not automatically excluded.`}</p>}
        {showTests&&<div className="border-t pt-3 space-y-3"><p className="text-sm">{ko?"테스트 태그를 붙일 그룹을 선택해 저장하세요. 그룹 관리의 태그와 연동되며 모든 사용자에게 공통 적용됩니다.":"Select groups to tag as Test. Tags are shared with group management and all users."}</p><fieldset disabled={saving} className="flex flex-wrap gap-4">{groups.map(g=><label key={g.id} className="text-sm"><input type="checkbox" checked={draftTests.includes(g.id)} onChange={e=>setDraftTests(prev=>e.target.checked?[...prev,g.id]:prev.filter(id=>id!==g.id))}/> {g.name}</label>)}</fieldset><button disabled={saving} onClick={()=>void saveSettings("PUT",{groupIds:draftTests})} className="bg-brand text-white px-4 py-2 rounded-lg text-sm">{saving?"…":ko?"테스트 태그 저장":"Save test tags"}</button></div>}
        {actionError&&<p role="alert" className="text-danger text-sm">{actionError}</p>}
      </section>
      {error&&<p role="alert" className="text-danger">{t("send_report.error")} <button onClick={()=>{setLoading(true);setRefresh(v=>v+1);}}>{ko?"다시 시도":"Retry"}</button></p>}
      {loading ? <p role="status">{t("loading")}</p> : !error && overall && (
        <>
          {/* Overall stats cards */}
          <h2 className="text-[15px] font-semibold text-text-primary mb-4">{t("stats.overall")}</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-7 gap-3 mb-8">
            <StatCard
              label={t("stats.total_sent")}
              value={overall.total_sent}
              color="text-text-primary"
            />
            <StatCard
              label={t("stats.delivered")}
              value={overall.total_delivered}
              sub={pct(overall.total_delivered, overall.total_sent)}
              color="text-[#00C950]"
            />
            <StatCard
              label={t("stats.opened")}
              value={overall.total_opened}
              sub={pct(overall.total_opened, overall.total_delivered)}
              color="text-[#2B7FFF]"
            />
            <StatCard
              label={t("stats.clicked")}
              value={overall.total_clicked}
              sub={pct(overall.total_clicked, overall.total_delivered)}
              color="text-[#7c3aed]"
            />
            <StatCard
              label={t("stats.bounced")}
              value={overall.total_bounced}
              sub={pct(overall.total_bounced, overall.total_sent)}
              color="text-[#f59e0b]"
            />
            <StatCard label={t("stats.suppressed")} value={overall.total_suppressed} sub={pct(overall.total_suppressed, overall.total_sent)} color="text-[#64748b]" />
            <StatCard
              label={t("stats.failed")}
              value={overall.total_failed}
              sub={pct(overall.total_failed, overall.total_sent)}
              color="text-[#ef4444]"
            />
          </div>

          {/* Rate bars */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-10">
            <RateBar label={t("stats.delivery_rate")} value={overall.total_delivered} total={overall.total_sent} color="#00C950" />
            <RateBar label={t("stats.open_rate")} value={overall.total_opened} total={overall.total_delivered} color="#2B7FFF" />
            <RateBar label={t("stats.click_rate")} value={overall.total_clicked} total={overall.total_delivered} color="#7c3aed" />
            <RateBar label={t("stats.bounce_rate")} value={overall.total_bounced} total={overall.total_sent} color="#f59e0b" />
          </div>

          {/* Per-campaign table */}
          <h2 className="text-[15px] font-semibold text-text-primary mb-4">{t("stats.campaigns")} ({total})</h2>
          <div className="bg-surface-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border-light bg-surface">
                    <th className="text-left px-4 py-3 font-medium text-text-secondary text-[12px]">{t("history.subject")}</th>
                    <th className="text-left px-4 py-3 font-medium text-text-secondary text-[12px]">{ko?"발송 그룹":"Send group"}</th>
                    <th className="text-left px-4 py-3 font-medium text-text-secondary text-[12px]">{t("history.date")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.total_sent")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.delivered")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.opened")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.clicked")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.bounced")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.suppressed")}</th>
                    <th className="text-right px-4 py-3 font-medium text-text-secondary text-[12px]">{t("stats.failed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.length===0&&<tr><td colSpan={10} className="text-center p-8 text-text-muted">{ko?"조건에 맞는 캠페인이 없습니다.":"No matching campaigns."}</td></tr>}
                  {campaigns.map((c) => (
                    <tr key={c.send_log_id} className="border-b border-border-light last:border-0 hover:bg-surface/50 transition-colors">
                      <td className="px-4 py-3 text-text-primary max-w-[200px] truncate">{c.subject}</td>
                      <td className="px-4 py-3"><select disabled={saving} aria-label={`${c.subject} ${ko?"발송 그룹":"send group"}`} value={c.target_group_id??-1} onChange={e=>{const id=Number(e.target.value);if(confirm(ko?"이 캠페인의 통계 분류 그룹을 변경할까요? 실제 발송 내역은 변경되지 않습니다.":"Change this campaign's statistical group? Sent emails are unchanged."))void saveSettings("PATCH",{id:c.send_log_id,groupId:id});}} className="border rounded p-1 max-w-44"><option value={-1}>{ko?"그룹 미확인":"Unknown group"}</option><option value={0}>{ko?"전체 구독자":"All subscribers"}</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}{testGroups.includes(g.id)?(ko?" [테스트]":" [Test]"):""}</option>)}</select>{c.target_group_id!==null&&testGroups.includes(c.target_group_id)&&<span className="block text-xs text-warning">{ko?"테스트":"Test"}</span>}</td>
                      <td className="px-4 py-3 text-text-muted whitespace-nowrap">{new Date(c.sent_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3 text-right text-text-primary">{c.sent}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-[#00C950]">{c.delivered}</span>
                        <span className="text-text-muted text-[11px] ml-1">{pct(c.delivered, c.sent)}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-[#2B7FFF]">{c.opened}</span>
                        <span className="text-text-muted text-[11px] ml-1">{pct(c.opened, c.delivered || c.sent)}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-[#7c3aed]">{c.clicked}</span>
                        <span className="text-text-muted text-[11px] ml-1">{pct(c.clicked, c.delivered || c.sent)}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-[#f59e0b]">{c.bounced}</span>
                      </td>
                      <td className="px-4 py-3 text-right text-text-secondary">{c.suppressed}</td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-[#ef4444]">{c.failed}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination
            total={total}
            page={page}
            pageSize={pageSize}
            onPageChange={value => {if (value !== page) {setLoading(true); setPage(value);}}}
            onPageSizeChange={(s) => { setLoading(true); setPageSize(s); setPage(1); }}
          />
        </>
      )}
    </div>
  );
}

function StatCard({ label, value, sub, color }: { label: string; value: number; sub?: string; color: string }) {
  return (
    <div className="bg-surface-card border border-border rounded-xl p-4">
      <p className="text-[11px] text-text-muted font-medium mb-1">{label}</p>
      <p className={`text-[22px] font-bold ${color}`}>{value.toLocaleString()}</p>
      {sub && <p className="text-[11px] text-text-muted mt-0.5">{sub}</p>}
    </div>
  );
}

function RateBar({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  const rate = total > 0 ? (value / total) * 100 : 0;
  return (
    <div className="bg-surface-card border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[11px] text-text-muted font-medium">{label}</p>
        <p className="text-[13px] font-semibold" style={{ color }}>{rate.toFixed(1)}%</p>
      </div>
      <div className="h-2 bg-[#f3f4f6] rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${Math.min(rate, 100)}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
