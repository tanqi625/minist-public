import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PW_MODULE ? pathToFileURL(process.env.PW_MODULE).href : 'playwright-core');
const card = execFileSync('python', ['-c', `import sys,zipfile,base64
b=zipfile.ZipFile(sys.argv[1]).read('assets/image-1.png')
i=b.index(b'tEXtchara')
sys.stdout.buffer.write(base64.b64decode(b[i+10:i+4+int.from_bytes(b[i-4:i],'big')]))`, process.env.HELPER_ARCHIVE], {maxBuffer: 40e6});
const preset = fs.readFileSync(process.env.MEOW_PRESET);
const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, timeout:12000, headless:true, chromiumSandbox:true });
try {
 const page = await browser.newPage({viewport:{width:410,height:820},serviceWorkers:'block'});
 page.setDefaultTimeout(7000);
 page.on('pageerror',err=>console.log('pageerror',err.message.slice(0,160)));
 page.on('console',m=>{if(m.type()==='error' && !m.text().includes('Content Security Policy') && !m.text().includes('net::ERR_FAILED'))console.log('console',m.text().slice(0,135))});
 page.on('dialog',d=>d.accept());
 const root='https://minist.test';
 const requests=[];
 await page.route('**/*', r=>{
   const url=new URL(r.request().url());
   if(url.origin!==root) return r.abort();
   if(url.pathname==='/card' || url.pathname==='/preset') return r.fulfill({contentType:'application/json',body:url.pathname==='/card'?card:preset});
   if(url.pathname.endsWith('/chat/completions')) {
     requests.push(r.request().postDataJSON());
     return r.fulfill({json:{choices:[{message:{content:'<game>OK</game><状态更新>钱包：+100（测试）</状态更新>'},finish_reason:'stop'}]}});
   }
   if(url.pathname==='/' || /^\/assets\/[\w.-]+$/.test(url.pathname)) return r.fulfill({path:'dist'+(url.pathname==='/'?'/index.html':url.pathname)});
   return r.abort();
 });
 await page.goto(root);
 await page.waitForTimeout(400);
 await page.evaluate(async()=>{
   localStorage.setItem('minist_onboarded','1');
   const card=await (await fetch('/card')).json(),st=await (await fetch('/preset')).json();
   const db=await new Promise(resolve=>{const req=indexedDB.open('minist-tavern');req.onsuccess=()=>resolve(req.result)});
   const tx=db.transaction(['characters','presets','kv'],'readwrite');
   tx.objectStore('characters').put({id:'demo',card,name:card.data.name});
   tx.objectStore('presets').put({name:'demo',title:'Meowssiah',st});
   tx.objectStore('kv').put({activePresetId:'demo',backend:'local',stream:false,apiKey:'mock',apiBaseUrl:location.origin,model:'mock',providers:[{id:'test',baseUrl:location.origin,apiKey:'mock',defaultModel:'mock'}],activeProviderId:'test'},'config');
   await new Promise(resolve=>tx.oncomplete=resolve);
 });
 await page.reload();
 await page.waitForSelector('.assist-toggle');
 if (await page.locator('.assist-toggle').isVisible()) await page.locator('.assist-toggle').click();
 console.log(await page.locator('.assistant-tools').innerText());
 for(const kind of ['菜单','约会APP']) {
   await page.locator('.assistant-tools button').filter({hasText:kind}).first().click();
   await page.waitForTimeout(kind==='菜单'?900:2100);
   const frame=page.frames().at(-1);
   if (kind==='菜单') {
     assert.equal(await frame.evaluate(()=>window.CatGodOracle?.active),true);
     await frame.getByText('深度大思考',{exact:false}).first().click();
     await page.waitForTimeout(300);
     assert.ok((await page.locator('.launch').textContent()).includes('深度'));
     await frame.locator('button.tab').filter({hasText:'预设'}).click();
     await frame.locator('button').filter({hasText:'情绪别太激烈'}).last().click();
     await page.waitForTimeout(400);
     await frame.evaluate(()=>window.CatGodOracle.setNote('test-note'));
     await page.waitForFunction(()=>document.querySelector('.launch').textContent.includes('有纸条'));
   } else {
     await frame.locator('#view button').filter({hasText:'钱包'}).first().click();
     await frame.waitForFunction(()=>document.querySelector('#view')?.innerText.includes('钱包明细'));
     assert.ok(await frame.evaluate(()=>getVariables({type:'chat'}).状态文本.length>100));
   }
   await page.locator('.helper-sheet:visible header button').last().click();
 }
 for(const text of ['hello','second']) {
   await page.locator('.tavern-input__ta').fill(text);
   await page.locator('.tavern-input__send').click();
   await page.waitForTimeout(1200);
 }
 assert.equal(requests.length,2);
 const [first,second]=requests.map(r=>r.messages.map(m=>m.content).join('\n'));
 assert.ok(first.includes('test-note') && !second.includes('test-note'));
 assert.ok(!first.includes('角色的情绪不要太激烈'));
 assert.ok(first.includes('【当前状态】') && second.includes('【当前状态】'));
 const balance = text=>text.match(/钱包：([^｜\n]+)｜优惠券/)?.[1];
 console.log('wallet',balance(first),balance(second));
 assert.ok(balance(first) && balance(second) && balance(first)!==balance(second));
 assert.equal(await page.frames()[1].evaluate(()=>window.CatGodOracle.state.note.text),'');
 await page.locator('.assistant-tools button').filter({hasText:'停止'}).first().click();
 await page.locator('.assistant-tools button').filter({hasText:'停止'}).first().click();
 assert.equal(page.frames().length,1);
 console.log('PASS menu controls, prompt toggle, note reset, phone wallet, chat state replay and stop');
} finally {await browser.close()}
