export interface CampaignFilter { search?: string; field?: 'all'|'subject'|'group'; groupId?: number; excludeTests?: boolean }
export function campaignWhere(filter: CampaignFilter = {}) {
  const clauses:string[]=[], params:(string|number)[]=[];
  if(filter.groupId!==undefined){clauses.push(filter.groupId===-1?'sl.target_group_id IS NULL':'sl.target_group_id = ?');if(filter.groupId!==-1)params.push(filter.groupId);}
  if(filter.excludeTests) clauses.push('NOT EXISTS (SELECT 1 FROM statistics_test_groups tg WHERE tg.group_id=sl.target_group_id)');
  if(filter.search?.trim()) {
    const pattern='%'+filter.search.trim().replace(/[\\%_]/g,'\\$&')+'%';
    const subject="sl.subject LIKE ? ESCAPE '\\'", group="COALESCE((SELECT name FROM groups WHERE id=sl.target_group_id),sl.target_group_name,'') LIKE ? ESCAPE '\\'";
    clauses.push(filter.field==='subject'?subject:filter.field==='group'?group:`(${subject} OR ${group})`);
    params.push(pattern);if(!filter.field||filter.field==='all')params.push(pattern);
  }
  return {sql:clauses.length?'WHERE '+clauses.join(' AND '):'',params};
}
