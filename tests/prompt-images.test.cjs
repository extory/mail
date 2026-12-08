/* eslint-disable @typescript-eslint/no-require-imports */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {parsePromptImages,prepareImageTags,insertTaggedImages,imageTag}=require('../src/lib/prompt-images.ts');
const images=parsePromptImages([{tag:'img01',url:'/uploads/abc.png',description:'Screen <one>',layout:{width:320,link:'https://hr.aline.team',afterText:'Caption'}},{tag:'img03',url:'/uploads/def.png',description:'Three'}]);
test('tags map by stable identifier, preserve repeats and leave untagged images available',()=>{
 const p=prepareImageTags('Explain first (img03) then first (img01) repeat (img03)',images);
 assert.deepEqual(p.slots.map(s=>s.image.tag),['img03','img01','img03']);assert.equal(p.untagged.length,0);
 assert.equal(prepareImageTags('(img03)',images).untagged[0].tag,'img01');
 assert.equal(imageTag(3),'img03');assert.throws(()=>prepareImageTags('(img02)',images),/img02/);
});
test('generated descriptions retain order while markers become exact images and links',()=>{
 const p=prepareImageTags('Explain (img01) then more (img03)',images);
 const output=insertTaggedImages('Subject: Hello\n<body><div><p>Explanation</p><!--mail-image:0--><p>More explanation</p><!--mail-image:1--></div></body>',p.slots,'https://mail.extory.co');
 assert.ok(output.indexOf('Explanation')<output.indexOf('https://mail.extory.co/uploads/abc.png'));
 assert.ok(output.indexOf('More explanation')<output.indexOf('https://mail.extory.co/uploads/def.png'));
 assert.match(output,/width="320"/);assert.match(output,/href="https:\/\/hr.aline.team\/"/);assert.match(output,/Screen &lt;one&gt;/);assert.match(output,/Caption/);assert.doesNotMatch(output,/mail-image:/);
});
test('missing, reordered, duplicated and attribute markers fail instead of silently misplacing images',()=>{
 const p=prepareImageTags('(img01)(img03)',images);
 for(const html of ['Subject: X\n<body></body>','Subject: X\n<body><!--mail-image:1--><!--mail-image:0--></body>','Subject: X\n<body><!--mail-image:0--><!--mail-image:0--></body>','Subject: X\n<body><div title="<!--mail-image:0-->"><!--mail-image:1--></div></body>']) assert.throws(()=>insertTaggedImages(html,p.slots,'https://mail.extory.co'));
});
test('tagged images reject invalid URLs, duplicate identifiers and unsafe links',()=>{
 assert.throws(()=>parsePromptImages([{tag:'img01',url:'https://other.example/a.png'}]));
 assert.throws(()=>parsePromptImages([images[0],images[0]]));
 assert.throws(()=>parsePromptImages([{...images[0],layout:{link:'javascript:alert(1)'}}]));
 assert.equal(prepareImageTags('ordinary prompt',images).slots.length,0);
});
