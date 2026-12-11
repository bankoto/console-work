import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {clientPeriods,clientWorkbook} from '../server/report-client.mjs';
import {reportNotesRoute} from '../server/report-notes.mjs';

const periods={'2026-11':{label:'November 2026',prepared:'Test',meta:{monthName:'November'},sheets:{'Profit or Loss':{title:'Profit or Loss',headers:['Line','Amount'],rows:[['Revenue',100],['=literal user text',3]]},'Forecast Scenarios':{headers:['Private'],rows:[['PRIVATE-FORECAST']]},'Bank Nov 2026':{headers:['Private'],rows:[['PRIVATE-BANK-EXTRACT']]}}}};
test('client report data excludes unauthorised sheets rather than only hiding navigation',()=>{const filtered=clientPeriods(periods);assert.deepEqual(Object.keys(filtered['2026-11'].sheets),['Profit or Loss']);assert.equal(JSON.stringify(filtered).includes('PRIVATE-'),false);assert.equal(Object.hasOwn(periods['2026-11'].sheets,'Forecast Scenarios'),true);});
test('client workbook contains only authorised sheets and treats text as text',async()=>{const bytes=await clientWorkbook(periods['2026-11']),zip=await JSZip.loadAsync(bytes),files=Object.keys(zip.files);assert.equal(files.filter(f=>/^xl\/worksheets\/sheet\d+\.xml$/.test(f)).length,1);const content=await zip.file('xl/worksheets/sheet1.xml').async('string');assert.match(content,/=literal user text/);assert.doesNotMatch(content,/<f>/);for(const f of files.filter(x=>!zip.files[x].dir)){const s=await zip.file(f).async('string');assert.doesNotMatch(s,/PRIVATE-FORECAST|PRIVATE-BANK-EXTRACT/);}});
test('clients cannot request internal report comments directly',async()=>{await assert.rejects(()=>reportNotesRoute({path:'/api/console/report-comments',req:{method:'GET'},user:{role:'client'}}),e=>e.status===403);});
