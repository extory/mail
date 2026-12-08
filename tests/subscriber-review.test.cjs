/* eslint-disable @typescript-eslint/no-require-imports */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript');
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'subscriber-review-')),cwd=process.cwd();
fs.mkdirSync(path.join(fixture,'data'));process.chdir(fixture);
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const db=require('../src/lib/db.ts'),review=require('../src/lib/subscriber-review.ts');
after(()=>{db.getDb().close();process.chdir(cwd);fs.rmSync(fixture,{recursive:true,force:true});});
const group=name=>Number(db.getDb().prepare('INSERT INTO groups(name) VALUES (?)').run(name).lastInsertRowid);
const groups=id=>db.getDb().prepare('SELECT group_id FROM subscriber_groups WHERE subscriber_id=? ORDER BY group_id').all(id).map(r=>r.group_id);
const apply=(rows,ids,options)=>review.applySubscriberReview(rows,ids,{fingerprint:review.previewSubscribers(rows,ids).fingerprint,...options});
test('preview is read-only; unchecked duplicates stay unchanged while new subscribers import',()=>{
 const a=group('A'),b=group('B'),sub=db.addSubscriber('existing@example.com','Before',[a]);
 const rows=[{email:'existing@example.com',name:'After'},{email:'new@example.com',name:'New'}];
 const p=review.previewSubscribers(rows,[b]);assert.equal(p.newCount,1);assert.equal(p.duplicateCount,1);assert.deepEqual(groups(sub.id),[a]);
 const result=apply(rows,[b],{action:'merge',selectedEmails:[]});assert.equal(result.imported,1);assert.equal(result.updated,0);assert.equal(result.skipped,1);
 assert.equal(db.getDb().prepare('SELECT name FROM subscribers WHERE id=?').get(sub.id).name,'Before');assert.deepEqual(groups(sub.id),[a]);
 apply(rows,[b],{action:'merge'});assert.deepEqual(groups(sub.id),[a,b]);
 apply(rows,[b],{action:'replace',selectedEmails:['existing@example.com']});assert.deepEqual(groups(sub.id),[b]);
});
test('repeated file rows combine groups and last non-empty name; newly created group preserves old membership',()=>{
 const sub=db.addSubscriber('repeat@example.com','Old');
 const rows=[{email:'Repeat@example.com',name:'First',groupNames:['X']},{email:'repeat@example.com',name:'Last',groupNames:['Y']}];
 assert.equal(review.previewSubscribers(rows,[]).repeatedCount,1);
 const result=apply(rows,[],{action:'merge'});assert.equal(result.updated,1);assert.equal(groups(sub.id).length,2);
 assert.equal(db.getDb().prepare('SELECT name FROM subscribers WHERE id=?').get(sub.id).name,'Last');
 apply(rows,[],{action:'new',newGroupName:'Batch'});assert.equal(groups(sub.id).length,3);
});
test('concurrent subscriber changes reject stale confirmation without writes',()=>{
 const rows=[{email:'existing@example.com',name:'Stale'}],fingerprint=review.previewSubscribers(rows,[]).fingerprint;
 db.addSubscriber('existing@example.com','Changed');
 assert.throws(()=>review.applySubscriberReview(rows,[],{fingerprint,action:'replace'}),/review_changed/);
 assert.equal(db.getDb().prepare('SELECT name FROM subscribers WHERE email=?').get(rows[0].email).name,'Changed');
});
test('bulk membership changes are atomic and validate missing IDs and new group conflicts',()=>{
 const a=group('BulkA'),b=group('BulkB'),s1=db.addSubscriber('bulk1@example.com','',[a]),s2=db.addSubscriber('bulk2@example.com','',[a]);
 review.bulkSubscriberGroups([s1.id,s2.id],[b],'merge');assert.deepEqual(groups(s1.id),[a,b]);
 review.bulkSubscriberGroups([s1.id,s2.id],[b],'replace');assert.deepEqual(groups(s1.id),[b]);assert.deepEqual(groups(s2.id),[b]);
 assert.throws(()=>review.bulkSubscriberGroups([s1.id,999999],[],'new','ShouldNotExist'),/review_changed/);
 assert.equal(db.getDb().prepare('SELECT id FROM groups WHERE name=?').get('ShouldNotExist'),undefined);
 assert.throws(()=>review.bulkSubscriberGroups([s1.id],[],'new','BulkA'),/group_exists/);
 assert.deepEqual(groups(s1.id),[b]);
});
test('preview pagination remains server-side; invalid and unsubscribed rows are excluded',()=>{
 const rows=Array.from({length:35},(_,i)=>({email:`page${i}@example.com`}));for(const r of rows)db.addSubscriber(r.email);
 const p=review.previewSubscribers(rows,[],2);assert.equal(p.items.length,5);assert.equal(p.duplicateCount,35);
 db.getDb().prepare('INSERT INTO email_suppressions(email) VALUES (?)').run('blocked@example.com');
 const result=apply([{email:'blocked@example.com'},{email:'bad'}],[],{action:'new',newGroupName:'BlockedOnly'});
 assert.equal(result.imported,0);assert.equal(result.skipped,2);assert.equal(result.created_groups,0);
});


test('preview shows new subscriber group assignments and requires explicit consent for groupless imports',()=>{
 const rows=[{email:'withgroup@example.com',groupNames:['showcase KR']},{email:'nogroup@example.com'}];
 const preview=review.previewSubscribers(rows,[]);
 assert.deepEqual(preview.groupSummary,[{name:'showcase KR',count:1}]);assert.equal(preview.newUngroupedCount,1);
 assert.throws(()=>review.applySubscriberReview(rows,[],{action:'merge',fingerprint:preview.fingerprint}),/ungrouped_confirmation_required/);
 assert.equal(db.getDb().prepare('SELECT id FROM subscribers WHERE email=?').get('withgroup@example.com'),undefined);
 assert.equal(review.applySubscriberReview(rows,[],{action:'merge',fingerprint:preview.fingerprint,allowUngrouped:true}).imported,2);
});
