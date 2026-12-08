/* eslint-disable @typescript-eslint/no-require-imports */
// Only recover explicitly logged targets. Overlapping requests are ambiguous and skipped.
function campaignTargets(lines) {
  const found=new Map(); let pending=null, outstanding=0;
  for(const line of lines) {
    const start=line.match(/\[send\] subject="(.*)" groupId=(all|\d+) recipients=(\d+) embedImages=/);
    if(start) {
      outstanding++;
      pending=outstanding===1?{subject:start[1],groupId:start[2]==='all'?0:Number(start[2]),count:Number(start[3])}:null;
      continue;
    }
    const end=line.match(/\[send\] sendLog=(\d+) success=/);
    if(end) {
      if(outstanding===1&&pending) {
        const id=Number(end[1]), prior=found.get(id);
        found.set(id,prior && JSON.stringify(prior)!==JSON.stringify(pending)?null:pending);
      }
      outstanding=Math.max(0,outstanding-1);pending=null;
    }
  }
  return found;
}
module.exports={campaignTargets};
if(require.main===module) {
  const fs=require('node:fs'),Database=require('better-sqlite3'),apply=process.argv.includes('--apply');
  const db=new Database('data/mail.db',{readonly:!apply});
  const found=campaignTargets(fs.readFileSync('logs/out.log','utf8').split('\n'));
  const valid=[];
  for(const [id,candidate] of found) {
    if(!candidate)continue;
    const row=db.prepare('SELECT subject,recipient_count,target_group_id FROM send_log WHERE id=?').get(id);
    if(row&&row.target_group_id===null&&row.subject===candidate.subject&&row.recipient_count===candidate.count)valid.push({id,...candidate});
  }
  (async()=>{
    if(apply&&valid.length) {
      const backup=`data/statistics-group-backup-${Date.now()}.db`;
      await db.backup(backup);fs.chmodSync(backup,0o600);
      db.transaction(()=>{
        const update=db.prepare('UPDATE send_log SET target_group_id=?,target_group_name=(SELECT name FROM groups WHERE id=?) WHERE id=? AND target_group_id IS NULL');
        for(const row of valid)update.run(row.groupId,row.groupId,row.id);
      })();
    }
    console.log(JSON.stringify({applied:apply,verified:valid.length,unknown:db.prepare('SELECT count(*) AS n FROM send_log WHERE target_group_id IS NULL').get().n}));db.close();
  })().catch(e=>{console.error(e.message);process.exitCode=1;});
}
