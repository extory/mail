"use client";
import { useState } from 'react';
import type { Group } from '@/lib/types';
import type { GroupAction } from '@/lib/subscriber-review';
import { useLocale } from './locale-provider';

export function GroupActionFields({action,setAction,groupIds,setGroupIds,name,setName,groups,importMode=false}:{action:GroupAction;setAction:(v:GroupAction)=>void;groupIds:number[];setGroupIds:(v:number[])=>void;name:string;setName:(v:string)=>void;groups:Group[];importMode?:boolean}) {
  const {locale}=useLocale(); const ko=locale==='ko';
  return <div className="space-y-3">
    <label className="block">{ko?'처리 방식':'Action'} <select aria-label={ko?'처리 방식':'Action'} className="border rounded p-2" value={action} onChange={e=>setAction(e.target.value as GroupAction)}>
      <option value="merge">{ko?'기존 그룹 유지 + 그룹 추가':'Keep existing groups + add groups'}</option>
      <option value="replace">{ko?'그룹 일괄 교체':'Replace groups'}</option>
      <option value="new">{ko?'신규 그룹 생성 후 추가':'Create a new group and add'}</option>
    </select></label>
    {action==='new' ? <input aria-label={ko?'신규 그룹 이름':'New group name'} placeholder={ko?'신규 그룹 이름':'New group name'} value={name} maxLength={100} onChange={e=>setName(e.target.value)} className="border rounded p-2"/> : !importMode && <div className="flex flex-wrap gap-3">{groups.map(g=><label key={g.id}><input type="checkbox" checked={groupIds.includes(g.id)} onChange={e=>setGroupIds(e.target.checked?[...groupIds,g.id]:groupIds.filter(id=>id!==g.id))}/> {g.name}</label>)}</div>}
    <p className="text-xs text-text-secondary">{action==='replace' ? (ko?'기존 그룹을 제거하고 지정한 그룹으로 교체합니다. 지정 그룹이 없으면 모든 그룹에서 제외됩니다.':'Existing memberships will be replaced. No target groups means removing all memberships.') : action==='new' ? (ko?'기존 그룹은 유지하며 새 그룹에 추가합니다.':'Existing memberships are kept when adding the new group.') : (ko?'기존 그룹은 그대로 유지됩니다.':'Existing memberships are kept.')}</p>
  </div>;
}
export function BulkGroupActions({ids,groups,onDone}:{ids:number[];groups:Group[];onDone:()=>void}) {
  const {locale}=useLocale(); const ko=locale==='ko';
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [action,setAction]=useState<GroupAction>('merge'),[groupIds,setGroupIds]=useState<number[]>([]),[name,setName]=useState('');
  async function apply() {
    if(busy || !confirm(ko?`선택한 ${ids.length}명의 그룹을 변경할까요?`:`Update groups for ${ids.length} subscribers?`))return;
    setBusy(true);setError('');
    try {
      const r=await fetch('/api/subscribers/bulk-groups',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids,groupIds,action,newGroupName:name})});
      if(!r.ok) {const d=await r.json();throw new Error(d.error==='group_exists'?(ko?'이미 존재하는 그룹 이름입니다.':'Group name already exists.'):(ko?'처리하지 못했습니다. 선택 항목을 확인해 주세요.':'Unable to apply. Check your selection.'));}
      setOpen(false);onDone();
    }catch(e){setError(e instanceof Error?e.message:'Error');}finally{setBusy(false);}
  }
  return <><button type="button" className="text-brand text-sm" onClick={()=>setOpen(true)}>{ko?'선택 그룹 일괄 처리':'Update selected groups'}</button>{open&&<div role="dialog" aria-modal="true" aria-label={ko?'그룹 일괄 처리':'Bulk group update'} className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4"><div className="bg-white rounded-xl p-6 max-w-xl w-full space-y-4"><h2>{ko?`${ids.length}명 그룹 일괄 처리`:`Update ${ids.length} subscribers`}</h2><fieldset disabled={busy}><GroupActionFields {...{action,setAction,groupIds,setGroupIds,name,setName,groups}}/></fieldset>{error&&<p role="alert">{error}</p>}<button disabled={busy||!ids.length||(action==='new'?!name.trim():action==='merge'&&!groupIds.length)} onClick={apply} className="bg-brand text-white rounded px-4 py-2 disabled:opacity-40">{busy?'…':ko?'적용':'Apply'}</button> <button disabled={busy} onClick={()=>setOpen(false)}>{ko?'취소':'Cancel'}</button></div></div>}</>;
}
