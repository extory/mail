/* eslint-disable @typescript-eslint/no-require-imports */
const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),cwd=process.cwd(),fixture=fs.mkdtempSync(path.join(os.tmpdir(),'mail-prompt-image-'));
fs.mkdirSync(path.join(fixture,'data'));process.chdir(fixture);
let lastOptions, lastPrompt, generated='Subject: Demo\n<body><p>Generated explanation</p><!--mail-image:0--><p>Next</p></body>';
require.extensions['.ts']=(m,f)=>{
 const original=m.require.bind(m);
 m.require=id=>id==='@/lib/api-auth'?{withAuth:fn=>fn}:id==='@/lib/ai'?{generateEmailStream:async(prompt,options)=>{lastPrompt=prompt;lastOptions=options;return new Response(generated).body;}}:original(id.startsWith('@/')?path.join(root,'src',id.slice(2)):id);
 m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
};
const compose=require('../src/app/api/compose/route.ts'),drafts=require('../src/app/api/drafts/route.ts'),db=require('../src/lib/db.ts');
after(()=>{db.getDb().close();process.chdir(cwd);fs.rmSync(fixture,{recursive:true,force:true});});
const images=[{tag:'img01',url:'/uploads/screen.png',description:'Screenshot'}];
const request=body=>new Request('https://mail.extory.co/api/compose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('compose expands prompt into marker contract then inserts exact uploaded URL',async()=>{
 const response=await compose.POST(request({prompt:'Explain the feature (img01) then next section',images}));
 assert.equal(response.status,200);assert.match(lastPrompt,/<!--mail-image:0-->/);assert.equal(lastOptions.images.length,0);assert.match(lastOptions.imagePlacementInstructions,/Screenshot/);
 const html=await response.text();assert.match(html,/Generated explanation/);assert.match(html,/src="https:\/\/mail.extory.co\/uploads\/screen.png"/);assert.doesNotMatch(html,/mail-image:/);
});
test('missing tags fail before generation; missing output markers return an actionable failure',async()=>{
 let response=await compose.POST(request({prompt:'Explain (img02)',images}));assert.equal(response.status,400);
 generated='Subject: Demo\n<body>Missing position</body>';
 response=await compose.POST(request({prompt:'Explain (img01)',images}));assert.equal(response.status,400);assert.match((await response.json()).error,/다시 생성/);
});
test('draft save restores image identifiers and older updates preserve attachment metadata',async()=>{
 let response=await drafts.POST(request({subject:'Draft',htmlContent:'<p>Saved</p>',prompt:'Explain (img01)',images}));
 assert.equal(response.status,200);const draft=await response.json();assert.equal(JSON.parse(db.getDraft(draft.id).images_json)[0].tag,'img01');
 db.saveDraft('Updated','<p>Updated</p>','Explain (img01)',draft.id);
 assert.equal(JSON.parse(db.getDraft(draft.id).images_json)[0].url,'/uploads/screen.png');
 response=await drafts.POST(request({id:draft.id,images:[]}));assert.equal((await response.json()).images_json,'[]');
});
