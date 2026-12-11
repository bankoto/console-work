import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustmentLines, canApproveCorrection, canProposeCorrection, correctionAccounts, journalCandidates, validateCorrection } from '../server/accounting-domain.mjs';

const periods = { '2026-11': { sheets: {
  'Chart of Accounts': { rows: [['1010','Bank','Asset'],['1190','Suspense','Asset'],['5010','Project costs','Expense'],['6040','Phone and internet','Expense'],['6150','Phone (inactive; use 6040)','Expense']] },
  'Journal Entries': { rows: [
    ['JE1','2026-11-01','1010','Bank',null,1000,'Payment','Bank','ref-1'],
    ['JE1','2026-11-01','1190','Suspense',1000,null,'Payment','Bank','ref-1'],
    ['OPEN','2026-11-01','1190','Suspense',500,null,'Opening','Prior trial balance','Opening balance'],
  ] },
} } };
const assignment = [{clientId:'mtt',moduleId:'accounting',direct:true}];
const staff = {role:'user'}, accountant = {kind:'employee',specialty:'Accountant',is_manager:false}, manager = {kind:'employee',specialty:'Tax consultant',is_manager:true};

test('role checks require MTT access and distinguish proposers from approvers', () => {
  assert.equal(canProposeCorrection(staff, accountant, assignment, 'mtt'), true);
  assert.equal(canApproveCorrection(staff, accountant, assignment, 'mtt'), false);
  assert.equal(canApproveCorrection(staff, manager, [{...assignment[0],direct:false}], 'mtt'), true);
  assert.equal(canApproveCorrection(staff, manager, [], 'mtt'), false);
  assert.equal(canProposeCorrection({role:'client'}, accountant, assignment, 'mtt'), false);
  assert.equal(canProposeCorrection({role:'admin'}, null, [], 'other'), false);
});

test('the source is a real non-bank movement and destinations must be active', () => {
  const rows = journalCandidates(periods, '2026-11');
  assert.equal(rows.length, 1); assert.equal(rows[0].accountCode, '1190');
  assert.deepEqual(correctionAccounts(periods['2026-11']).map(x=>x.code), ['1190','5010','6040']);
  assert.equal(journalCandidates(periods, '2026-11', 'ref-1').length, 1);
});

test('partial split generates a balanced journal without a second bank posting', () => {
  const [source] = journalCandidates(periods, '2026-11');
  const data = {sourcePeriod:'2026-11',effectivePeriod:'2026-11',sourceKey:source.key,reason:'Client confirmed correct classification',forecastTreatment:'one_off',splits:[{accountCode:'5010',amount:300.25},{accountCode:'6040',amount:199.75}]};
  const action = validateCorrection(periods, data), lines = adjustmentLines(action, 'ACTION-1');
  assert.deepEqual(lines.map(x=>[x.accountCode,x.debit,x.credit]), [['1190',0,500],['5010',300.25,0],['6040',199.75,0]]);
  assert.equal(lines.reduce((n,x)=>n+x.debit-x.credit,0),0);
  assert.throws(()=>validateCorrection(periods, {...data,splits:[{accountCode:'1010',amount:1}]}),{status:400});
  assert.throws(()=>validateCorrection(periods, {...data,splits:[{accountCode:'5010',amount:1000.01}]}),{status:409});
  assert.throws(()=>validateCorrection(periods, data,[{sourceKey:source.key,status:'published',splits:[{amount:501}]}]),{status:409});
});

test('credit entries reverse the correct side and invalid dates or amounts fail', () => {
  const copy=structuredClone(periods); copy['2026-11'].sheets['Journal Entries'].rows[1][4]=null; copy['2026-11'].sheets['Journal Entries'].rows[1][5]=1000;
  const [source]=journalCandidates(copy,'2026-11');
  const data={sourcePeriod:'2026-11',effectivePeriod:'2026-11',sourceKey:source.key,reason:'Approved change in classification',forecastTreatment:'recurring',splits:[{accountCode:'6040',amount:100}]};
  assert.deepEqual(adjustmentLines(validateCorrection(copy,data),'1').map(x=>[x.debit,x.credit]),[[100,0],[0,100]]);
  assert.throws(()=>validateCorrection(copy,{...data,effectiveDate:'2026-11-31'}),{status:400});
  assert.throws(()=>validateCorrection(copy,{...data,splits:[{accountCode:'6040',amount:1.001}]}),{status:400});
});
