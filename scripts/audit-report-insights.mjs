import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decryptAsset, getReport, getReportMetadata, sealKey } from '../server/reports.mjs';
import { makeInsight } from '../server/report-insights.mjs';

const key = Buffer.from(readFileSync(0, 'utf8').trim(), 'hex');
assert.equal(key.length,32);
process.env.BETTER_AUTH_SECRET ||= 'local-insight-audit-secret-32-bytes';
const sealed = sealKey(key);
const original = (await decryptAsset('report-admin-v13-20261204.enc','MTT-Aug-Nov-2026-report-admin-v13',key)).toString('utf8');
const originalPeriods = JSON.parse(original.match(/<script id="period-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
const metadata = await getReportMetadata(sealed);
const issues = [], coverage = {};
for (const [period, data] of Object.entries(metadata.periods)) {
  coverage[period] = {};
  for (const sheet of ['Financial Position','Profit or Loss','Cash Flows']) {
    const rows = data.sheets[sheet].rows, before = originalPeriods[period].sheets[sheet].rows;
    assert.deepEqual(rows,before,`${period} ${sheet} statement rows changed`);
    let count=0;
    for (const row of rows) {
      const label=String(row[0] || '');
      if (!label || /^[A-Z][A-Z /&-]+$/.test(label)) continue;
      const detail=data.sheets[sheet].drilldowns[label];
      assert.ok(detail, `${period} ${sheet} ${label} has no view`);
      const insight=makeInsight(metadata,period,sheet,label); count++;
      const txTotal=Math.round(detail.transactions.reduce((s,t)=>s+Number(t.statementEffect||0),0)*100)/100;
      assert.equal(insight.transactionTotal,txTotal);
      if (insight.amount !== null && Math.abs(insight.amount-insight.transactionTotal) >= .005) issues.push(`${period} | ${sheet} | ${label} | journal difference ${insight.difference}`);
      if (insight.bridge.length && insight.amount !== null && Math.abs(insight.bridge.reduce((s,b)=>s+b.amount,0)-insight.amount) >= .005) issues.push(`${period} | ${sheet} | ${label} | bridge difference`);
      if (sheet==='Financial Position' && insight.opening!==null) assert.ok(Math.abs(insight.opening+insight.movements-insight.transactionTotal)<.005);
    }
    coverage[period][sheet]=count;
  }
}
const cash=makeInsight(metadata,'2026-11','Financial Position','Cash and bank balances');
assert.deepEqual(cash.accounts.map(a=>[a.code,a.amount]).sort(),[['1010',528913.86],['1020',100000]]);
const payroll=makeInsight(metadata,'2026-11','Financial Position','Payroll settlement receivable');
assert.equal(payroll.opening,248600); assert.equal(payroll.movements,163000); assert.equal(payroll.amount,411600);
assert.equal(makeInsight(metadata,'2026-10','Financial Position','Payroll payable').amount,713500);
const tax=makeInsight(metadata,'2026-11','Financial Position','PAYE tax payable');
assert.equal(tax.amount,0); assert.ok(tax.journalLines>0); assert.equal(tax.difference,0);assert.equal(tax.opening,176500);assert.equal(tax.movements,-176500);
const payable=makeInsight(metadata,'2026-11','Financial Position','Payroll payable');
assert.equal(payable.amount,0);assert.equal(payable.opening,713500);assert.equal(payable.movements,-713500);
const suspense=makeInsight(metadata,'2026-11','Financial Position','Suspense - unclassified cash movements');
assert.equal(suspense.opening,50000);assert.equal(suspense.movements,569650);assert.equal(suspense.amount,619650);
assert.ok(makeInsight(metadata,'2026-11','Profit or Loss','Total revenue').notices.some(n=>n.includes('199,900')));
const priv=await getReport(sealed,{canSeeInsights:true}), restricted=await getReport(sealed);
assert.ok(priv.includes('/console/report-insights.js'));
assert.ok(!restricted.includes('/console/report-insights.js'));
assert.ok(!priv.includes('The existing November allocation links'));
assert.ok(!restricted.includes('The existing November allocation links'));
console.log('Coverage:',JSON.stringify(coverage));
if (issues.length) { console.log('RECONCILIATION ISSUES:',JSON.stringify(issues)); process.exitCode=1; }
else console.log('PASS: all statement line views and bridges reconcile; blank and zero lines included; source amounts unchanged; November examples verified; insights excluded from report HTML.');
