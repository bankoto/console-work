import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readFileSync, mkdir } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHandler } from '../server/handler.mjs';
import { sealKey } from '../server/reports.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.MTT_NODE_MODULES,'playwright'));
const key=Buffer.from(readFileSync(0,'utf8').trim(),'hex');
assert.equal(key.length,32);
process.env.BETTER_AUTH_SECRET='local-insight-ui-test-secret-with-sufficient-length';
process.env.BETTER_AUTH_URL='http://127.0.0.1:3189';
const sealed=sealKey(key);
const identities={
  admin:{user:{id:'admin',role:'admin'},member:{active:true,kind:'employee',is_manager:false,specialty:'Accountant'},assignments:[]},
  manager:{user:{id:'manager',role:'user'},member:{active:true,kind:'employee',is_manager:true,specialty:'Legal Expert'},assignments:[{clientId:'mtt',moduleId:'accounting',direct:false}]},
  accountant:{user:{id:'accountant',role:'user'},member:{active:true,kind:'consultant',is_manager:false,specialty:'Accountant'},assignments:[{clientId:'mtt',moduleId:'accounting',direct:true}]},
  staff:{user:{id:'staff',role:'user'},member:{active:true,kind:'employee',is_manager:false,specialty:'Legal Expert'},assignments:[{clientId:'mtt',moduleId:'accounting',direct:true}]},
  client:{user:{id:'client',role:'user'},member:{active:true,kind:'client',is_manager:false,specialty:'Accountant'},assignments:[{clientId:'mtt',moduleId:'accounting',direct:true}]},
  outsider:{user:{id:'outsider',role:'user'},member:{active:true,kind:'employee',is_manager:false,specialty:'Accountant'},assignments:[]},
};
const auth={api:{getSession:async({headers})=>{const id=/test_role=([^;]+)/.exec(headers.get('cookie')||'')?.[1];return identities[id]?{user:identities[id].user}:null;}}};
const pool={query:async(sql,params)=>{
  if(sql.includes('boss.name AS manager_name'))return {rows:[identities[params[0]]?.member].filter(Boolean)};
  if(sql.includes('WITH RECURSIVE scope'))return {rows:identities[params[0]]?.assignments||[]};
  if(sql.includes('SELECT report_key FROM console_clients'))return {rows:[{report_key:sealed}]};
  throw new Error(`Unexpected query: ${sql.slice(0,100)}`);
}};
const handler=createHandler({auth,pool});
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1:3189');
  if(url.pathname==='/api/console/report-comments'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({comments:[],counts:{total:0,open:0},next:null,canComment:false,canResolve:false}));return;}
  if(url.pathname.startsWith('/api/console/'))return handler(req,res);
  const files={'/console/report-insights.js':'web/report-insights.js','/console/report-notes.js':'dist/console/report-notes.js','/console/report-notes.css':'web/report-notes.css','/console/report-anchor.js':'dist/console/report-anchor.js'};
  try {const filename=files[url.pathname];if(!filename){res.writeHead(404);res.end();return;}const bytes=readFileSync(filename);res.setHeader('Content-Type',filename.endsWith('.css')?'text/css':'text/javascript');res.end(bytes);} catch {res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(3189,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const out=path.resolve(process.env.MTT_INSIGHT_QA_DIR || 'private-local/insight-qa'); await new Promise((resolve,reject)=>mkdir(out,{recursive:true},error=>error?reject(error):resolve()));
try {
  for(const role of ['admin','manager','accountant','staff','client','outsider']) {
    const context=await browser.newContext({viewport:{width:1440,height:950}});
    await context.addCookies([{name:'test_role',value:role,domain:'127.0.0.1',path:'/'}]);
    const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const target='http://127.0.0.1:3189/api/console/report?clientId=mtt';
    const response=await page.goto(target,{waitUntil:'domcontentloaded'});
    if(role==='outsider'){
      assert.equal(response.status(),403);
      const forbidden=await context.request.get('http://127.0.0.1:3189/api/console/report-insights?clientId=mtt&period=2026-11&sheet=Financial%20Position&line=Cash%20and%20bank%20balances');
      assert.equal(forbidden.status(),403);await context.close();console.log('PASS outsider: report and direct insight access denied');continue;
    }
    assert.equal(response.status(),200);assert.match(response.headers()['cache-control'],/no-store/);
    await page.waitForSelector('#period-select');
    const privileged=['admin','manager','accountant'].includes(role);
    const requested=await page.evaluate(async()=>{const u=new URLSearchParams({clientId:'mtt',period:'2026-11',sheet:'Financial Position',line:'Cash and bank balances'});const r=await fetch('/api/console/report-insights?'+u);return {status:r.status,cache:r.headers.get('cache-control')};});
    assert.equal(requested.status,privileged?200:403);assert.match(requested.cache,/no-store/);
    await page.locator('.nav-button[data-sheet="Financial Position"]').click();
    await page.locator(`tr[data-drill-key="${encodeURIComponent('Cash and bank balances')}"]`).click();
    if(privileged){
      await page.waitForSelector('[data-report-insights] .ri-grid');
      const text=await page.locator('[data-report-insights]').innerText();
      assert.ok(text.includes('528,913.86') && text.includes('100,000.00'));
      assert.ok(text.includes('savings-account statement'));
      await page.screenshot({path:path.join(out,`${role}-desktop.png`)});
      const area=await page.evaluate(async()=>{const mod=await import('/console/report-anchor.js'), host=document.querySelector('[data-report-insights]'), oldSection=host.parentElement; host.hidden=true;const saved=mod.captureAnchor(oldSection,window.bankotoReport);host.hidden=false;return {privateRoot:mod.reportRoot(host.querySelector('p')),anchor:mod.captureAnchor(host.querySelector('p'),window.bankotoReport),oldRoot:!!mod.reportRoot(document.getElementById('drill-formula')),oldAnchorRestored:mod.locateAnchor(saved)===oldSection};});
      assert.equal(area.privateRoot,null);assert.equal(area.anchor,null);assert.equal(area.oldRoot,true);assert.equal(area.oldAnchorRestored,true);
    } else assert.equal(await page.locator('[data-report-insights]').count(),0);
    await page.keyboard.press('Escape');
    await page.locator(`tr[data-drill-key="${encodeURIComponent('PAYE tax payable')}"]`).click();
    assert.equal(await page.locator('#drill-statement').innerText(),'₦0.00');
    assert.ok(await page.locator('#drill-tbody tr').count()>0);
    if(privileged){await page.waitForSelector('[data-report-insights] .ri-grid');assert.ok((await page.locator('[data-report-insights]').innerText()).includes('net to zero'));}
    await page.keyboard.press('Escape');
    await page.selectOption('#period-select','2026-10');
    await page.locator(`tr[data-drill-key="${encodeURIComponent('Payroll payable')}"]`).click();
    assert.equal(await page.locator('#drill-statement').innerText(),'₦713,500.00');
    if(privileged) await page.waitForSelector('[data-report-insights] .ri-grid');
    await page.keyboard.press('Escape');
    await page.selectOption('#period-select','2026-11');
    await page.locator('.nav-button[data-sheet="Profit or Loss"]').click();
    await page.locator(`tr[data-drill-key="${encodeURIComponent('Income tax expense')}"]`).click();
    assert.equal(await page.locator('#drill-statement').innerText(),'—');
    if(privileged){await page.waitForSelector('[data-report-insights] h3');await page.waitForFunction(()=>document.querySelector('[data-report-insights]')?.innerText.includes('not confirmation'));
      await page.keyboard.press('Escape');const revenueRow=page.locator(`tr[data-drill-key="${encodeURIComponent('Total revenue')}"]`);await revenueRow.focus();await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.querySelector('[data-report-insights]')?.innerText.includes('199,900'));
      await page.fill('#drill-search','JE-202611-0044');assert.ok((await page.locator('#drill-count').innerText()).includes('1 of'));
      await page.fill('#drill-search','');
      await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,`${role}-mobile.png`)});
      await page.keyboard.press('Escape');assert.equal(await revenueRow.evaluate(el=>el===document.activeElement),true);
      await page.setViewportSize({width:1440,height:950});await page.locator('.nav-button[data-sheet="Cash Flows"]').click();
      await page.locator(`tr[data-drill-key="${encodeURIComponent('Net cash from financing activities')}"]`).click();
      await page.waitForFunction(()=>document.querySelector('[data-report-insights]')?.innerText.includes('269,900'));
      await page.keyboard.press('Escape');await page.selectOption('#period-select','2026-08');
      await page.locator(`tr[data-drill-key="${encodeURIComponent('Net increase in cash and cash equivalents')}"]`).click();
      await page.waitForSelector('[data-report-insights]');assert.equal(await page.locator('#drill-difference').innerText(),'₦0.00');
    }
    await page.keyboard.press('Escape');assert.deepEqual(errors,[]);await context.close();
    console.log(`PASS ${role}: report access, protected insight API, zero/blank views and October payroll${privileged?', explanation and annotation isolation':''}`);
  }
  const anonymous=await fetch('http://127.0.0.1:3189/api/console/report-insights?clientId=mtt&period=2026-11&sheet=Profit%20or%20Loss&line=Total%20revenue');assert.equal(anonymous.status,401);
  console.log('PASS anonymous access denied.');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
