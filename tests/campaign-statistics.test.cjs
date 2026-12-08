/* eslint-disable @typescript-eslint/no-require-imports */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript');
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'mail-campaign-stats-')),cwd=process.cwd();fs.mkdirSync(path.join(fixture,'data'));process.chdir(fixture);
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const db=require('../src/lib/db.ts'),stats=require('../src/lib/campaign-statistics.ts');
after(()=>{db.getDb().close();process.chdir(cwd);fs.rmSync(fixture,{recursive:true,force:true});});
const main=db.addGroup('showcase KR'),tester=db.addGroup('Testers');
const prod=db.addSendLog('Product launch','<p>Launch</p>',10,'sent',undefined,main.id);
const testSend=db.addSendLog('Product test','<p>Test</p>',3,'sent',undefined,tester.id);
const legacy=db.addSendLog('Legacy','<p>Legacy</p>',5,'sent');
const all=db.addSendLog('100% audience','<p>All</p>',7,'sent',undefined,0);
const query=(filter={},page=1,pageSize=30)=>stats.queryCampaignStatistics(filter,{page,pageSize});
test('group and subject search combine with server pagination and matching overall totals',()=>{
 let result=query({search:'Product',field:'subject'},1,1);assert.equal(result.total,2);assert.equal(result.campaigns.length,1);assert.equal(result.overall.total_sent,13);
 result=query({search:'showcase',field:'group'});assert.equal(result.total,1);assert.equal(result.campaigns[0].send_log_id,prod.id);
 result=query({groupId:main.id,search:'test'});assert.equal(result.total,0);assert.equal(result.overall.total_sent,0);assert.equal(result.page,1);
 result=query({search:'%'});assert.deepEqual(result.campaigns.map(c=>c.send_log_id),[all.id]);
});
test('test group registration excludes only targeted campaigns and persists independently of filters',()=>{
 stats.setStatisticsTestGroups([tester.id]);
 const result=query({excludeTests:true});assert.equal(result.total,3);assert.equal(result.overall.total_sent,22);assert.deepEqual(result.testGroupIds,[tester.id]);
 assert.equal(query({groupId:tester.id,excludeTests:true}).total,0);
 assert.equal(query({groupId:tester.id}).total,1);
 assert.throws(()=>stats.setStatisticsTestGroups([999999]));assert.deepEqual(query().testGroupIds,[tester.id]);
 stats.setStatisticsTestGroups([]);assert.equal(query({excludeTests:true}).total,4);
});
test('unknown historical campaigns stay visible until explicitly classified',()=>{
 assert.deepEqual(query({groupId:-1}).campaigns.map(c=>c.send_log_id),[legacy.id]);
 stats.setCampaignGroup(legacy.id,tester.id);stats.setStatisticsTestGroups([tester.id]);
 assert.equal(query({excludeTests:true}).total,2);assert.equal(query().unknownCount,0);
 stats.setCampaignGroup(legacy.id,-1);assert.equal(query().unknownCount,1);
 assert.throws(()=>stats.setCampaignGroup(999999,main.id));
});
test('group snapshots survive rename and deletion; recipients are never edited by statistics settings',()=>{
 db.getDb().prepare('UPDATE groups SET name=? WHERE id=?').run('Production KR',main.id);
 assert.equal(query({search:'Production',field:'group'}).total,1);
 db.getDb().prepare('DELETE FROM groups WHERE id=?').run(main.id);
 const result=query({groupId:main.id});assert.equal(result.campaigns[0].group_name,'showcase KR');assert.ok(result.groups.some(g=>g.id===main.id));
 assert.equal(db.getSendLog(testSend.id).recipient_count,3);
});
test('event metrics and headline numbers use the same filtered campaigns',()=>{
 db.getDb().prepare('INSERT INTO sent_emails(send_log_id,resend_id,recipient_email,last_event) VALUES (?,?,?,?)').run(prod.id,'metric-1','user@example.com','clicked');
 const result=query({groupId:main.id});assert.equal(result.overall.total_clicked,1);assert.equal(result.overall.total_opened,1);assert.equal(result.overall.total_delivered,1);assert.equal(result.campaigns[0].clicked,1);
 assert.equal(query({groupId:0}).campaigns[0].send_log_id,all.id);
});

test('historical group recovery skips overlapping requests instead of guessing',()=>{
 const {campaignTargets}=require('../scripts/backfill-campaign-groups.cjs');
 const start=(group)=>`[send] subject="Same subject" groupId=${group} recipients=3 embedImages=false`;
 const end=id=>`[send] sendLog=${id} success=3 failed=0`;
 const found=campaignTargets([start(1),start(2),end(1),start(3),end(2),end(3),start(4),end(4)]);
 assert.deepEqual([...found.keys()],[4]);assert.equal(found.get(4).groupId,4);
});

test('group Test tag and statistics configuration share one persisted classification',()=>{
 stats.setGroupTestTag(tester.id,true);
 assert.equal(db.getGroups().find(g=>g.id===tester.id).is_test,1);
 assert.equal(query({excludeTests:true,groupId:tester.id}).total,0);
 stats.setGroupTestTag(tester.id,false);
 assert.equal(db.getGroups().find(g=>g.id===tester.id).is_test,0);
 assert.equal(query({excludeTests:true,groupId:tester.id}).total,1);
});
