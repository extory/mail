"use client";
import { useState, useEffect } from 'react';
import type { GroupAction, previewSubscribers } from '@/lib/subscriber-review';
import { useLocale } from './locale-provider';
import { GroupActionFields } from './subscriber-group-actions';
type Preview = ReturnType<typeof previewSubscribers>;
type Result = {imported:number;updated:number;skipped:number;created_groups:number;skipped_rows:{email:string;reason:string}[]};
export function SubscriberImportReview({file,groupIds,onDone,onCancel}:{file:File;groupIds:number[];onDone:(result:Result)=>void;onCancel:()=>void}) {
  const {locale}=useLocale(); const ko=locale==='ko';
  const [preview,setPreview]=useState<Preview|null>(null),[page,setPage]=useState(1),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [action,setAction]=useState<GroupAction>('merge'),[name,setName]=useState(''),[all,setAll]=useState(false),[selected,setSelected]=useState<Set<string>>(new Set());
  const [allowUngrouped,setAllowUngrouped]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    let active=true;
    // Loading state follows the requested server page; cleanup ignores stale responses.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBusy(true);setError('');
    const form=new FormData();form.append('file',file);form.append('groupIds',groupIds.join(','));form.append('page',String(page));
    fetch('/api/subscribers/import',{method:'POST',body:form}).then(async r=>{if(!r.ok)throw new Error();return r.json();}).then(data=>{if(active)setPreview(data);}).catch(()=>{if(active)setError(ko?'파일을 확인할 수 없습니다. CSV/엑셀 형식과 이메일 열을 확인해 주세요.':'Unable to read file. Check the CSV/XLSX format and email column.');}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[file,groupIds,page,ko,reload]);
  async function apply() {
    if(!preview||busy)return;
    if(!confirm(ko?`신규 ${preview.newCount}명 등록, 선택한 중복 ${all?preview.duplicateCount:selected.size}명 업데이트를 적용할까요?`:`Create ${preview.newCount} and update ${all?preview.duplicateCount:selected.size} selected duplicates?`))return;
    setBusy(true);setError('');
    const form=new FormData();form.append('file',file);form.append('groupIds',groupIds.join(','));form.append('mode','apply');form.append('options',JSON.stringify({action,newGroupName:name,selectedEmails:all?undefined:[...selected],fingerprint:preview.fingerprint,allowUngrouped}));
    try {
      const r=await fetch('/api/subscribers/import',{method:'POST',body:form});const data=await r.json();
      if(!r.ok){
        if(data.error==='review_changed'){setPreview(null);setAll(false);setSelected(new Set());throw new Error(ko?'구독자 정보가 변경됐습니다. 다시 불러온 뒤 선택해 주세요.':'Subscribers changed. Reload and review again.');}
        throw new Error(data.error==='group_exists'?(ko?'이미 존재하는 그룹 이름입니다.':'Group already exists.'):(ko?'처리에 실패했습니다. 입력 내용을 확인해 주세요.':'Unable to apply. Check your input.'));
      }
      onDone(data);
    }catch(e){setError(e instanceof Error?e.message:'Error');}finally{setBusy(false);}
  }
  return <section className="bg-white border rounded-xl p-5 space-y-4" aria-label={ko?'중복 구독자 확인':'Review duplicate subscribers'}>
    <h2 className="font-semibold">{ko?'등록 전 중복 확인':'Review before importing'} — {file.name}</h2>
    {error&&<p role="alert" className="text-danger">{error} <button disabled={busy} onClick={()=>setReload(v=>v+1)}>{ko?'다시 불러오기':'Reload'}</button></p>}
    {preview&&<>
      <p>{ko?`신규 ${preview.newCount}명 · 기존 중복 ${preview.duplicateCount}명 · 등록 불가 ${preview.blockedCount}명`:`New ${preview.newCount} · Existing ${preview.duplicateCount} · Blocked ${preview.blockedCount}`}</p>
      <p className="text-xs">{ko?'체크하지 않은 중복은 변경하지 않습니다. 신규 구독자는 등록하며, 수신거부·잘못된 주소는 제외합니다. 이름은 입력값이 있을 때 업데이트합니다.':'Unchecked duplicates stay unchanged. New subscribers are added; unsubscribed and invalid addresses are excluded. Non-empty names are updated.'}</p>
      {preview.repeatedCount>0&&<p className="text-xs">{ko?`파일 내 반복 ${preview.repeatedCount}행: 그룹은 합치고 이름은 마지막으로 입력된 값을 사용합니다.`:`${preview.repeatedCount} repeated rows: groups are combined and the last non-empty name is used.`}</p>}
      <div className="rounded-lg border p-3 space-y-2">
        <p className="font-medium">{ko?'파일 및 선택 그룹에서 인식한 그룹':'Groups detected in the file and selection'}</p>
        {preview.groupSummary.length ? preview.groupSummary.map(group=><p key={group.name} className="text-sm">{group.name}: {group.count}{ko?'명 (신규·중복 포함)':' subscribers (including duplicates)'}</p>) : <p className="text-warning">{ko?'인식된 그룹이 없습니다. 그룹 열 제목과 값을 확인해 주세요.':'No groups detected. Check the group column header and values.'}</p>}
        {action!=='new' && preview.newUngroupedCount>0 && <label className="block text-sm text-warning"><input type="checkbox" disabled={busy} checked={allowUngrouped} onChange={e=>setAllowUngrouped(e.target.checked)}/> {ko?`신규 ${preview.newUngroupedCount}명을 그룹 없이 등록하는 것을 확인했습니다.`:`I confirm importing ${preview.newUngroupedCount} new subscribers without a group.`}</label>}
      </div>
      <fieldset disabled={busy} className="space-y-4">
        <label><input type="checkbox" checked={all} onChange={e=>{setAll(e.target.checked);setSelected(new Set());}}/> {ko?`중복 전체 ${preview.duplicateCount}명 선택 (모든 페이지)`:`Select all ${preview.duplicateCount} duplicates (all pages)`}</label>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>{ko?'선택':'Select'}</th><th>Email</th><th>{ko?'이름 (기존 → 입력)':'Name (current → incoming)'}</th><th>{ko?'기존 그룹':'Current groups'}</th><th>{ko?'입력 그룹':'Incoming groups'}</th></tr></thead><tbody>{preview.items.map(row=><tr key={row.email} className="border-t"><td><input aria-label={row.email} type="checkbox" checked={all||selected.has(row.email)} disabled={all} onChange={e=>setSelected(prev=>{const next=new Set(prev);if(e.target.checked)next.add(row.email);else next.delete(row.email);return next;})}/></td><td>{row.email}</td><td>{row.current?.name||'—'} → {row.name||row.current?.name||'—'}</td><td>{row.current?.groups.join(', ')||'—'}</td><td>{action==='new'?name||'—':row.incomingGroups.join(', ')||'—'}</td></tr>)}</tbody></table></div>
        <div className="flex gap-3"><button disabled={page<=1} onClick={()=>setPage(p=>p-1)}>{ko?'이전':'Previous'}</button><span>{preview.page} / {Math.max(1,Math.ceil(preview.duplicateCount/30))}</span><button disabled={page*30>=preview.duplicateCount} onClick={()=>setPage(p=>p+1)}>{ko?'다음':'Next'}</button></div>
        <GroupActionFields action={action} setAction={setAction} name={name} setName={setName} groupIds={groupIds} setGroupIds={()=>{}} groups={[]} importMode/>
        <p className="text-xs">{ko?'처리 방식은 신규 구독자와 선택한 중복 구독자에 적용됩니다.':'The action applies to new subscribers and selected duplicates.'}</p>
      </fieldset>
    </>}
    <button disabled={busy||!preview||(action==='new'&&!name.trim())||(action!=='new'&&preview.newUngroupedCount>0&&!allowUngrouped)} onClick={apply} className="bg-brand text-white px-4 py-2 rounded disabled:opacity-40">{busy?'…':ko?'확인 후 일괄 적용':'Confirm and apply'}</button> <button disabled={busy} onClick={onCancel}>{ko?'취소':'Cancel'}</button>
  </section>;
}
