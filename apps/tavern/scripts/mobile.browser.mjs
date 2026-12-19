import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PW_MODULE ? pathToFileURL(process.env.PW_MODULE).href : 'playwright-core');
// Exercise the EWG initialization pattern with a self-contained gallery.
function galleryFixture() {
  $(function () {
    const root = $('  <div id="ewg-root"><button type="button" class="ewg-fab" aria-label="打开人物图鉴" aria-expanded="false">图鉴</button><div class="ewg-panel" hidden><button class="close">关闭</button></div></div>  ');
    const panel = root.find('.ewg-panel');
    $('<img>', { alt: '样图', src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }).appendTo(panel);
    root.on('click.ewg', '.ewg-fab, .close', function () {
      const open = $(this).hasClass('ewg-fab');
      panel.prop('hidden', !open);
      root.find('.ewg-fab').attr('aria-expanded', String(open));
    }).appendTo(document.body);
  });
}
const realGallery = process.env.EWG_CARD && JSON.parse(fs.readFileSync(process.env.EWG_CARD,'utf8').replace(/^\uFEFF/,''));
const script = realGallery && (realGallery.data ?? realGallery).extensions.tavern_helper.scripts.find(s=>s.content.includes('ewg-root'));
if (realGallery) assert.ok(script);
const card=JSON.stringify({data:{name:'林间的旅人',description:'喜欢旅行的摄影师，常在山间寻找清晨的第一缕光。',first_mes:'清晨的风从河面吹过来，远处的山峰刚刚露出轮廓。\n\n“早啊，今天想去哪里走走？”',extensions:{tavern_helper:{scripts:[script ?? {name:'人物图鉴',content:'('+galleryFixture.toString()+')()'}]}}}});
const preset=process.env.DREAM_PRESET ? fs.readFileSync(process.env.DREAM_PRESET) : process.env.MEOW_PRESET ? fs.readFileSync(process.env.MEOW_PRESET) : JSON.stringify({prompts:[{identifier:'demo',content:'<<<|catgodml|enableMenu>>>'}],extensions:{tavern_helper:{scripts:[{name:'菜单',content:'void 0'}]}}});
const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, timeout:12000, headless:true, chromiumSandbox:true });
try {
 const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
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
     return r.fulfill({json:{choices:[{message:{content:'<game>我们沿着木栈道走吧。绕过前面那片树林，就能看到湖了。</game><options><option>去湖边拍照</option><option>在林中休息一会儿</option></options>'},finish_reason:'stop'}]}});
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
   tx.objectStore('characters').put({id:'demo',spec:'v2',card,name:card.data.name});
   tx.objectStore('presets').put({name:'demo',title:'Mobile test',st});
   tx.objectStore('kv').put({activePresetId:'demo',backend:'local',stream:false,apiKey:'mock',apiBaseUrl:location.origin,model:'mock',providers:[{id:'test',baseUrl:location.origin,apiKey:'mock',defaultModel:'mock'}],activeProviderId:'test'},'config');
   await new Promise(resolve=>tx.oncomplete=resolve);
 });
 await page.reload();

 await page.waitForSelector('.assist-toggle');
 await page.locator('.assist-toggle').click();
 if (process.env.DREAM_PRESET) {
   const launch=page.getByRole('button',{name:/开启 梦鲸思客预设助手/});
   await launch.click();
   const dialog=page.locator('dialog[open] .adapter');
   assert.equal(await dialog.locator('section').count(),13);
   const choose=async name=>{
     const btn=dialog.getByRole('button',{name,exact:true});
     await btn.click();
     await dialog.locator('button[aria-pressed=true]').filter({hasText:name}).first().waitFor();
   };
   await choose('用户是自定义角色');
   await dialog.locator('[name=sleep_var_juese_define]').fill('测试旅人');
   await choose('自定义字数');
   await dialog.locator('[name=sleep_var_zishu_define]').fill('1234字');
   await dialog.locator('[name=sleep_var_zishu_define]').blur();
   await page.waitForTimeout(400);
   await page.getByRole('button',{name:'完成',exact:true}).click();
   await page.reload();
   await page.locator('.assist-toggle').click();
   await launch.click();
   assert.equal(await dialog.locator('[name=sleep_var_juese_define]').inputValue(),'测试旅人');
   assert.equal(await dialog.locator('[name=sleep_var_zishu_define]').inputValue(),'1234字');
   await page.getByRole('button',{name:'完成',exact:true}).click();
   await page.locator('.tavern-input__ta').fill('测试输入');
   await page.locator('.tavern-input__send').click();
   await page.waitForTimeout(600);
   const sent=requests.at(-1)?.messages.map(m=>m.content).join('\\n') ?? '';
   console.log('dream request',requests.length, sent.length,sent.includes('测试旅人'),sent.includes('1234字'));
   assert.ok(sent.includes('测试旅人') && sent.includes('1234字'));
   console.log('PASS dream V4 native controls, reload, request');
 } else {
 await page.getByRole('button',{name:'开启 人物图鉴'}).click();
 const gallery = page.frameLocator('iframe[title="人物图鉴"]');
 if (realGallery) {
   await gallery.locator('#ewg-root.is-open').waitFor();
   const items=gallery.locator('.ewg-item');
   const portrait=gallery.locator('.ewg-portrait img');
   assert.equal(await items.count(),15);
   for(let i=0;i<15;i++){
     await items.nth(i).click();
     await portrait.evaluate(img=>img.decode());
     assert.ok(await portrait.evaluate(img=>img.naturalWidth>0));
     assert.equal(await items.nth(i).getAttribute('data-name'),await gallery.locator('.ewg-item.is-active').getAttribute('data-name'));
   }
   await gallery.locator('.ewg-filter').nth(1).click();
   assert.ok(await items.count()>0 && await items.count()<15);
   await gallery.locator('.ewg-arrow--next').click();
   await gallery.locator('.ewg-close').click();
   await page.locator('.helper-sheet').waitFor({state:'hidden'});
   await page.locator('.assistant-tools button').filter({hasText:'人物图鉴'}).click();
   await gallery.locator('#ewg-root.is-open').waitFor();
   if (process.env.MEOW_PRESET) {
     await page.locator('.helper-sheet:visible header button').last().click();
     await page.getByRole('button',{name:'开启 菜单'}).click();
     const menu=page.frameLocator('iframe[title="菜单"]');
     await menu.locator('button.tab').filter({hasText:'预设'}).click();
     await menu.locator('.ball.is-open').waitFor();
     assert.equal(await page.locator('.helper-sheet:visible small').count(),0);
     await page.locator('.helper-sheet:visible header button').first().click();
     await page.locator('.assistant-tools button').filter({hasText:'人物图鉴'}).click();
     await gallery.locator('#ewg-root.is-open').waitFor();
     console.log('PASS simultaneous EWG + Meowssiah');
   }
   console.log('PASS original EWG script: 15 portraits, filter, next, close, reopen');
 } else {
 await gallery.locator('#ewg-root .ewg-fab').tap({timeout:3000});
 await gallery.locator('.ewg-panel img').waitFor();
 assert.ok(await gallery.locator('img').evaluate(el=>el.complete && el.naturalWidth===1));
 await gallery.locator('.close').tap();
 await gallery.locator('.ewg-panel').waitFor({state:'hidden'});
 await page.locator('.helper-sheet').waitFor({state:'hidden'});
 await page.locator('.assistant-tools button').filter({hasText:'人物图鉴'}).click();
 }
 assert.equal(await page.locator('#ewg-root').count(),0);
 await page.getByRole('button',{name:'停止脚本'}).click();
 await page.locator('.assist-toggle').click();
 console.log('PASS gallery creation, image rendering, delegated events, close and sandbox isolation');
 await page.locator('.tavern-input__ta').fill('去山下的湖边吧。');
 await page.locator('.tavern-input__send').click();
 await page.waitForSelector('.tavern-options__item');
 const snap=async name=> {if(process.env.UI_SHOTS) await page.screenshot({path:process.env.UI_SHOTS+'/'+name+'.png'})};
 await snap('chat');
 await page.locator('.tavern-input__ta').fill('多行输入\n'.repeat(15));
 assert.ok((await page.locator('.tavern-input__ta').boundingBox()).height <= 141);
 await page.locator('.tavern-input__ta').fill('');
 await page.setViewportSize({width:320,height:500});
 await page.waitForTimeout(250);
 await page.locator('.tavern-chat__scroller').evaluate(e=>e.scrollTop=0);
 await page.locator('.jump-latest').click();
 await page.locator('.jump-latest').waitFor({state:'hidden'});
 const nav=page.locator('.tavern-side__item');
 for(const [width,height] of [[320,568],[390,844],[430,932],[844,390],[768,1024]]) {
   await page.setViewportSize({width,height});
   for(let i=0;i<7;i++) {
     await nav.nth(i).click();
     await page.waitForTimeout(65);
     const issues=await page.evaluate(()=>[...document.querySelectorAll('.tavern-side__panel,.tavern-side__nav,.tavern-chat__scroller,.tavern-shell,.tavern-input__row,.tavern-options,.tavern-bubble,.assistant-tools')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth,...[...el.querySelectorAll('*')].filter(n=>n.getBoundingClientRect().right>innerWidth+1).slice(0,4).map(n=>n.className)]));
     assert.deepEqual(issues, [], "Unexpected horizontal overflow at "+width+" panel "+i+" "+JSON.stringify(issues));
     if(width===320 && [1,3,6].includes(i)) await snap('panel'+i);
     if(i===0) {
       const send=await page.locator('.tavern-input__send').boundingBox();
       assert.ok(send.y+send.height<=height+1 && send.x+send.width<=width);
       await page.locator('.chatmenu__fab').click();
       if(width===320) await snap('manage');
       await page.locator('.chatmenu__item').last().click();
       await page.locator('[aria-label=关闭聊天管理]').click();
       await page.locator('.launch').click();
       if(width===320) await snap('oracle');
       await page.keyboard.press('Escape');
       await page.locator('.assist-toggle').click();
       await page.locator('.assistant-tools').waitFor();
     }
   }
   console.log('checked',width,height);
 }
 }
} finally {await browser.close()}
