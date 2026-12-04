/* eslint-disable @typescript-eslint/no-require-imports */
const {chromium}=require('@playwright/test'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),assert=require('node:assert/strict');
(async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../src/components/email-composer.tsx'),'utf8');
 const tree=ts.createSourceFile('editor.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let initializer;
 const visit=n=>{if(ts.isVariableDeclaration(n)&&n.name.getText(tree)==='iframeScript')initializer=n.initializer.getText(tree);ts.forEachChild(n,visit);};visit(tree);
 assert.ok(initializer);assert.match(source,/sandbox="allow-same-origin"/);assert.doesNotMatch(source,/sandbox="[^"]*allow-scripts/);
 const compiled=ts.transpileModule('const initialize = '+initializer+';', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
 try{
  const page=await browser.newPage();
  await page.setContent('<iframe id="preview" sandbox="allow-same-origin"></iframe>');
  await page.evaluate(()=>{window.securityMessages=[];window.addEventListener('message',e=>window.securityMessages.push(e.data));document.querySelector('iframe').srcdoc='<html><body><p id="editable">Original newsletter</p><script>parent.securityCompromised=true</script><img src="missing.png" onerror="parent.securityCompromised=true"></body></html>';});
  await page.frameLocator('iframe').locator('#editable').waitFor();
  await page.evaluate(code=>{const frame=document.querySelector('iframe');new Function('d','w',code+'; initialize(d,w);')(frame.contentDocument,frame.contentWindow);frame.contentWindow.postMessage({type:'preview-set-editable',value:true},'*');},compiled);
  const body=page.frameLocator('iframe').locator('body');
  await body.waitFor();await page.waitForFunction(()=>document.querySelector('iframe').contentDocument.body.isContentEditable);
  await page.frameLocator('iframe').locator('#editable').fill('Edited newsletter');
  await page.waitForFunction(()=>window.securityMessages.some(m=>m.type==='preview-edited'&&m.html.includes('Edited newsletter')));
  assert.equal(await page.evaluate(()=>!!window.securityCompromised),false);
  await page.evaluate(()=>document.querySelector('iframe').contentWindow.postMessage({type:'preview-set-editable',value:false},'*'));
  await page.waitForFunction(()=>!document.querySelector('iframe').contentDocument.body.isContentEditable);
  await page.evaluate(()=>{const d=document.querySelector('iframe').contentDocument;const range=d.createRange();range.selectNodeContents(d.querySelector('#editable'));const selection=d.getSelection();selection.removeAllRanges();selection.addRange(range);d.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});
  console.log('PASS: untrusted scripts/event handlers blocked; trusted inline editor handlers and update messages still work.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
