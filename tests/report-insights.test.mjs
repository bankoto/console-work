import test from 'node:test';
import assert from 'node:assert/strict';
import { augmentReport, canViewReportInsights, makeInsight } from '../server/report-insights.mjs';

const mttDirect = [{clientId:'mtt',moduleId:'accounting',direct:true}];
const mttInherited = [{clientId:'mtt',moduleId:'accounting',direct:false}];
test('insights require MTT accounting access and an authorised internal role', () => {
  assert.equal(canViewReportInsights({role:'admin'}, {}, [], 'mtt'), true);
  assert.equal(canViewReportInsights({role:'user'}, {kind:'employee',is_manager:true}, mttInherited, 'mtt'), true);
  assert.equal(canViewReportInsights({role:'user'}, {kind:'consultant',specialty:'Accountant'}, mttDirect, 'mtt'), true);
  assert.equal(canViewReportInsights({role:'client'}, {kind:'employee',specialty:'Accountant',is_manager:true}, mttDirect, 'mtt'), false);
  for (const [member, assignments, client] of [
    [{kind:'employee',specialty:'Accountant'},mttInherited,'mtt'], [{kind:'employee',specialty:'Accountant'},[],'mtt'], [{kind:'employee',specialty:'Accountant'},[{clientId:'mtt',moduleId:'tax',direct:true}],'mtt'],
    [{kind:'employee',specialty:'Legal Expert'},mttDirect,'mtt'], [{kind:'employee',is_manager:true},[],'mtt'],
    [{kind:'employee',is_manager:true},mttDirect,'other'], [{kind:'client',specialty:'Accountant',is_manager:true},mttDirect,'mtt'],
  ]) assert.equal(canViewReportInsights({role:'user'},member,assignments,client),false);
});

function fixture() {
  const rows = [
    ['JE1','2026-11-01','2110','PAYE',null,100,'Opening','Prior trial balance','Opening balance'],
    ['JE2','2026-11-05','1010','Bank',null,100,'PAYE','Bank statement','BANK-1'],
    ['JE2','2026-11-05','2110','PAYE',100,null,'PAYE','Bank statement','BANK-1'],
    ['JE3','2026-11-30','2130','Payroll payable',null,50,'Accrual','Payroll schedule','PAYROLL'],
  ];
  return {version:'v1',periods:{'2026-11':{sheets:{
    'Journal Entries':{rows},
    'Financial Position':{title:'Position', rows:[['LIABILITIES'],['PAYE tax payable',null,0],['Payroll payable',null,50],['Total liabilities',null,50]],drilldowns:{'Total liabilities':{statementAmount:50,transactionTotal:50,difference:0,formula:'Sum',bridge:[],transactions:[]}}},
    'Profit or Loss':{title:'Profit',rows:[['REVENUE'],['Staff Pension Cost'],['Income tax expense','13']],drilldowns:{}},
    'Cash Flows':{title:'Cash',rows:[['OPERATING ACTIVITIES'],['Unclassified payments',0]],drilldowns:{}},
  }}}};
}
test('zero and blank lines open separately; cleared balances retain both journal movements', () => {
  const metadata=fixture(); augmentReport(metadata.periods);
  const report=metadata.periods['2026-11'].sheets['Financial Position'];
  assert.equal(report.drilldowns['PAYE tax payable'].transactions.length,2);
  assert.equal(report.drilldowns['PAYE tax payable'].transactionTotal,0);
  assert.equal(report.drilldowns['Payroll payable'].transactionTotal,50);
  assert.equal(report.drilldowns['LIABILITIES'],undefined);
  const cleared=makeInsight(metadata,'2026-11','Financial Position','PAYE tax payable');
  assert.equal(cleared.opening,100); assert.equal(cleared.movements,-100);
  assert.match(cleared.status,/net to zero/);
  const blank=makeInsight(metadata,'2026-11','Profit or Loss','Income tax expense');
  assert.equal(blank.amount,null); assert.match(blank.status,/dash or blank/);
  assert.match(blank.notices.join(' '),/not confirmation/);
  const total=makeInsight(metadata,'2026-11','Financial Position','Total liabilities');
  assert.deepEqual(total.bridge,[{label:'Payroll payable',amount:50}]);
});
test('insight selection validates report, period and line', () => {
  const metadata=fixture(); augmentReport(metadata.periods);
  for (const args of [['2026-11','Financial Position','LIABILITIES'],['2026-11','Journal Entries','JE1'],['2026-01','Profit or Loss','Income tax expense'],['../../x','Profit or Loss','Income tax expense']]) assert.throws(()=>makeInsight(metadata,...args),{status:404});
});
