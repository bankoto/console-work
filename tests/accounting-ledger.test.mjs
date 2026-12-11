import test from 'node:test';
import assert from 'node:assert/strict';
import { journalCandidates, validateCorrection, previewCorrection, checkBaseline } from '../server/accounting-domain.mjs';
import { recalculateLedger } from '../server/accounting-ledger.mjs';

const coa=[['1010','Bank','Asset','Debit','Current Assets','Cash and Bank Balances','Bank'],['1190','Suspense','Asset','Debit','Current Assets','Other Current Assets','Other Assets'],['3010','Share capital','Equity','Credit','Equity','Share Capital','Capital'],['3030','Retained earnings','Equity','Credit','Equity','Retained Earnings','Capital'],['4010','Revenue - NDT Testing Services','Income','Credit','Income','Revenue','Revenue'],['4020','Revenue - PIT and Other Services','Income','Credit','Income','Revenue','Revenue'],['5010','Direct Project and Regulatory Fees','Expense','Debit','Expenses','Cost of Services','Direct Costs'],['6050','Fuel and Diesel','Expense','Debit','Expenses','Administrative Expenses','Operating Expenses'],['7010','Finance Costs','Expense','Debit','Expenses','Finance Costs','Finance Costs']];
const financialRows=(cash,suspense,equity)=>[['ASSETS'],['Cash and bank balances',null,cash],['Suspense - unclassified cash movements',null,suspense],['Total assets',null,cash+suspense],['LIABILITIES'],['Total liabilities',null,0],['EQUITY'],['Issued ordinary share capital',null,1200],['Retained earnings / (accumulated deficit)',null,equity-1200],['Total equity',null,equity],['Total liabilities and equity',null,equity],['Statement of financial position difference',null,0]];
const plRows=[['REVENUE'],['NDT testing services',null,0],['PIT and other services',null,0],['Total revenue',null,0],['Direct project and regulatory fees',null,0],['Gross profit',null,0],['OPERATING EXPENSES'],['Fuel and diesel',null,0],['Salaries, wages and stipends',null,0],['Total operating expenses',null,0],['Operating profit / (loss)',null,0],['Finance costs',null,0],['Profit / (loss) before income tax',null,0],['Profit / (loss) for the month',null,0],['Total comprehensive income',null,0]];
function period(month,openingCash,cash,suspense,journal,cashMove){const cashTx=cashMove?[{journalEntry:'JE1',date:'2026-08-04',accountCode:'1190',accountName:'Suspense',narration:'Payment',source:'Bank',reference:'R1',debit:120,credit:null,statementEffect:-120}]:[];const detail={reportTitle:'Cash Flows',statementAmount:cashMove,transactionTotal:cashMove,difference:0,formula:'Cash movements',bridge:[],transactions:cashTx};return {meta:{monthName:month,revenue:0,profitBeforeTax:0,totalAssets:cash+suspense,closingCash:cash,grossProfit:0,directCosts:0},sheets:{
  'Chart of Accounts':{rows:coa},'Journal Entries':{rows:journal},'General Ledger':{rows:[]},'Trial Balance':{rows:[]},
  'Financial Position':{title:'Financial Position',rows:financialRows(cash,suspense,cash+suspense),drilldowns:{}},'Profit or Loss':{title:'Profit or Loss',rows:structuredClone(plRows),drilldowns:{}},
  'Cash Flows':{title:'Cash Flows',rows:[['OPERATING ACTIVITIES'],['Unclassified payments',cashMove],['Direct and operating payments',0],['Net cash from operating activities',cashMove],['INVESTING ACTIVITIES'],['Net cash used in investing activities',0],['Net decrease in cash and cash equivalents',cashMove],[`Cash and cash equivalents at 1 ${month} 2026`,openingCash],[`Cash and cash equivalents at 31 ${month} 2026`,cash],['Cash flow reconciliation difference',0]],drilldowns:{'Unclassified payments':detail,'Direct and operating payments':{...detail,statementAmount:0,transactionTotal:0,transactions:[]}}},
  'Value Added':{title:'Value Added',rows:[['Revenue',0],['Less: bought-in materials and services',0],['Value added',0],['DISTRIBUTED AS FOLLOWS'],['Employees',0],['Government',0],['Providers of capital',0],['Retained in the business',0],['Total distribution',0],['Distribution difference',0]],drilldowns:{}},
}};}
function baseline(){return {'2026-08':period('August',1120,1000,200,[['OPEN','2026-08-01','1010','Bank',1120,null,'Opening','Prior','Opening balance'],['OPEN','2026-08-01','1190','Suspense',80,null,'Opening','Prior','Opening balance'],['OPEN','2026-08-01','3010','Share capital',null,1200,'Opening','Prior','Opening balance'],['JE1','2026-08-04','1010','Bank',null,120,'Payment','Bank','R1'],['JE1','2026-08-04','1190','Suspense',120,null,'Payment','Bank','R1']],-120),'2026-09':period('September',1000,1000,200,[['OPEN2','2026-09-01','1010','Bank',1000,null,'Opening','Prior','Opening balance'],['OPEN2','2026-09-01','1190','Suspense',200,null,'Opening','Prior','Opening balance'],['OPEN2','2026-09-01','3010','Share capital',null,1200,'Opening','Prior','Opening balance']],0)};}
const amount=(period,sheet,label,index=2)=>period.sheets[sheet].rows.find(r=>r[0]===label)[index];

test('a historical suspense reclassification balances every affected month without changing cash',()=>{
  const before=baseline();assert.equal(checkBaseline(before).ok,true);
  const source=journalCandidates(before,'2026-08').find(x=>x.accountCode==='1190');
  const correction=validateCorrection(before,{sourcePeriod:'2026-08',effectivePeriod:'2026-08',sourceKey:source.key,reason:'Synthetic supported fuel cost',forecastTreatment:'one_off',splits:[{accountCode:'6050',amount:100}]});
  const preview=previewCorrection(before,correction),after=recalculateLedger(before,[{id:'fixture',details:correction}]);
  assert.equal(checkBaseline(after).ok,true);assert.equal(amount(after['2026-08'],'Financial Position','Cash and bank balances'),1000);
  assert.equal(amount(after['2026-08'],'Financial Position','Suspense - unclassified cash movements'),100);
  assert.equal(amount(after['2026-08'],'Profit or Loss','Profit / (loss) before income tax'),-100);
  assert.equal(amount(after['2026-09'],'Profit or Loss','Profit / (loss) before income tax'),0);
  assert.equal(amount(after['2026-09'],'Financial Position','Retained earnings / (accumulated deficit)'),-100);
  assert.equal(amount(after['2026-09'],'Financial Position','Total equity'),1100);
  assert.equal(amount(after['2026-08'],'Cash Flows','Unclassified payments',1),-20);
  assert.equal(amount(after['2026-08'],'Cash Flows','Direct and operating payments',1),-100);
  assert.equal(amount(after['2026-08'],'Value Added','Distribution difference',1),0);
  assert.equal(after['2026-08'].meta.totalAssets,preview.affected[0].assets.after);
  assert.equal(before['2026-08'].sheets['Journal Entries'].rows.length,5);
});

test('posting in a later month leaves earlier statements and cash-flow classification intact',()=>{
  const before=baseline(),source=journalCandidates(before,'2026-08').find(x=>x.accountCode==='1190');
  const correction=validateCorrection(before,{sourcePeriod:'2026-08',effectivePeriod:'2026-09',sourceKey:source.key,reason:'Synthetic later-month correction',forecastTreatment:'recurring',splits:[{accountCode:'6050',amount:100}]});
  const after=recalculateLedger(before,[{id:'fixture',details:correction}]);
  assert.equal(amount(after['2026-08'],'Financial Position','Suspense - unclassified cash movements'),200);
  assert.equal(amount(after['2026-08'],'Cash Flows','Unclassified payments',1),-120);
  assert.equal(amount(after['2026-09'],'Profit or Loss','Profit / (loss) before income tax'),-100);
  assert.equal(checkBaseline(after).ok,true);
});

test('regenerated commentary preserves evidence limitations and explains the revised balances',()=>{
  const before=baseline(),august=before['2026-08'];
  august.meta.grossPayroll=250;
  august.meta.treatments=[['Savings','Savings statement was not supplied.'],['Expense evidence','The supplied PDF had no populated expense schedule.']];
  august.sheets['Management Commentary']={rows:[['What happened?','Original commentary','Profit or Loss','High']]};
  const source=journalCandidates(before,'2026-08').find(x=>x.accountCode==='1190');
  const correction=validateCorrection(before,{sourcePeriod:'2026-08',effectivePeriod:'2026-08',sourceKey:source.key,reason:'Synthetic supported fuel cost',forecastTreatment:'one_off',splits:[{accountCode:'6050',amount:100}]});
  const revised=recalculateLedger(before,[{id:'fixture',details:correction}])['2026-08'];
  const treatments=revised.meta.treatments.map(r=>r.join(' ')).join(' ');
  assert.match(treatments,/Savings statement was not supplied/);
  assert.match(treatments,/no populated expense schedule/i);
  const commentary=revised.sheets['Management Commentary'].rows.map(r=>r.join(' ')).join(' ');
  assert.match(commentary,/loss before income tax was ₦100\.00/);
  assert.match(commentary,/approved gross payroll source shows ₦250\.00/);
  assert.match(commentary,/payroll settlement receivable/);
});

test('a description correction keeps original entries and amounts, and adds an auditable memo',()=>{
  const before=baseline(),source=journalCandidates(before,'2026-08').find(x=>x.accountCode==='1190');
  const correction=validateCorrection(before,{actionType:'description',sourcePeriod:'2026-08',effectivePeriod:'2026-08',sourceKey:source.key,reason:'The example payment description was incomplete.',narration:'Supported service payment'});
  const preview=previewCorrection(before,correction),after=recalculateLedger(before,[{id:'description-fixture',details:correction}]);
  assert.equal(preview.journal.length,0);assert.equal(preview.memo.corrected,'Supported service payment');assert.equal(checkBaseline(after).ok,true);
  assert.deepEqual(after['2026-08'].sheets['Journal Entries'].rows.slice(0,5),before['2026-08'].sheets['Journal Entries'].rows);
  const memo=after['2026-08'].sheets['Journal Entries'].rows.find(r=>r[7]==='Approved description correction');assert.match(memo[6],/Supported service payment/);assert.equal(memo[4],null);assert.equal(memo[5],null);
  assert.equal(amount(after['2026-08'],'Financial Position','Total assets'),1200);assert.equal(amount(after['2026-08'],'Profit or Loss','Profit / (loss) before income tax'),0);
  assert.deepEqual(after['2026-09'],before['2026-09']);
  assert.throws(()=>validateCorrection(before,{actionType:'description',sourcePeriod:'2026-08',effectivePeriod:'2026-09',sourceKey:source.key,reason:'The example description needs correction.',narration:'New description'}));
});
