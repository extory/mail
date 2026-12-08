import { getDb, getSendLogStats } from './db';
import { campaignWhere, type CampaignFilter } from './campaign-filter';
import { pageInfo, type PageRequest } from './server-pagination';

export function statisticsGroups() {
  return getDb().prepare(`SELECT id,name FROM groups UNION ALL
    SELECT target_group_id AS id, COALESCE(MAX(target_group_name),'#' || target_group_id) AS name FROM send_log
    WHERE target_group_id>0 AND NOT EXISTS(SELECT 1 FROM groups g WHERE g.id=target_group_id) GROUP BY target_group_id
    ORDER BY name`).all() as {id:number;name:string}[];
}
export function queryCampaignStatistics(filter:CampaignFilter, paging:PageRequest) {
  const db=getDb(), where=campaignWhere(filter);
  const {total}=db.prepare(`SELECT count(*) AS total FROM send_log sl ${where.sql}`).get(...where.params) as {total:number};
  const info=pageInfo(total,paging);
  // Aggregate the identical campaign query before paging, retaining legacy per-campaign fallbacks.
  const overall=getSendLogStats(undefined,filter).reduce((sum,row)=>({
    total_sent:sum.total_sent+row.sent,total_delivered:sum.total_delivered+row.delivered,
    total_opened:sum.total_opened+row.opened,total_clicked:sum.total_clicked+row.clicked,
    total_bounced:sum.total_bounced+row.bounced,total_failed:sum.total_failed+row.failed,total_suppressed:sum.total_suppressed+row.suppressed,
  }),{total_sent:0,total_delivered:0,total_opened:0,total_clicked:0,total_bounced:0,total_failed:0,total_suppressed:0});
  return {...info,campaigns:getSendLogStats(info,filter),overall,groups:statisticsGroups(),
    testGroupIds:(db.prepare('SELECT group_id FROM statistics_test_groups ORDER BY group_id').all() as {group_id:number}[]).map(r=>r.group_id),
    unknownCount:(db.prepare('SELECT count(*) AS n FROM send_log WHERE target_group_id IS NULL').get() as {n:number}).n};
}
export function setStatisticsTestGroups(ids:unknown) {
  if(!Array.isArray(ids)||ids.length>500||ids.some(id=>!Number.isSafeInteger(id)||id<=0))throw new Error('Invalid groups');
  const allowed=new Set(statisticsGroups().map(g=>g.id));
  if(ids.some(id=>!allowed.has(id)))throw new Error('Group no longer exists');
  getDb().transaction(()=>{
    getDb().prepare('DELETE FROM statistics_test_groups').run();
    const insert=getDb().prepare('INSERT INTO statistics_test_groups(group_id) VALUES (?)');
    for(const id of new Set(ids))insert.run(id);
  })();
}
export function setCampaignGroup(id:unknown, groupId:unknown) {
  if(!Number.isSafeInteger(id)||Number(id)<=0||!Number.isSafeInteger(groupId)||Number(groupId)<-1)throw new Error('Invalid campaign or group');
  const group=statisticsGroups().find(g=>g.id===groupId);
  if(Number(groupId)>0&&!group)throw new Error('Group no longer exists');
  const result=getDb().prepare('UPDATE send_log SET target_group_id=?,target_group_name=? WHERE id=?').run(groupId===-1?null:groupId,group?.name??null,id);
  if(!result.changes)throw new Error('Campaign not found');
}

export function setGroupTestTag(id:number, isTest:boolean) {
  if(!Number.isSafeInteger(id)||id<=0||typeof isTest!=='boolean'||!getDb().prepare('SELECT id FROM groups WHERE id=?').get(id))throw new Error('Invalid group');
  if(isTest)getDb().prepare('INSERT OR IGNORE INTO statistics_test_groups(group_id) VALUES (?)').run(id);
  else getDb().prepare('DELETE FROM statistics_test_groups WHERE group_id=?').run(id);
}
