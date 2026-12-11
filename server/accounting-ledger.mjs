import { adjustmentLines, checkBaseline } from './accounting-domain.mjs';
import { reclassifyCashFlows } from './accounting-cashflow.mjs';
import { rebuildValueAdded } from './accounting-value-added.mjs';
import { rebuildReporting } from './accounting-reporting.mjs';
import { normaliseHistoricalPresentation } from './accounting-baseline.mjs';

// All arithmetic in this module uses integer kobo. Source rows remain intact;
// approved corrections are appended as separate, traceable journal entries.
const cents = x => Math.round((Number(x || 0) + Number.EPSILON) * 100);
const naira = x => x / 100;
const norm = s => String(s || '').trim().toLowerCase();
const lower = x => String(x || '').toLowerCase();
const plCodes = {
  'ndt testing services':['4010'],'pit and other services':['4020'],
  'direct project and regulatory fees':['5010'],'salaries, wages and stipends':['6010'],
  'additional employee-related payment':['6015'],'staff pension cost':['6020'],
  'staff welfare and training':['6030'],'data, internet, utilities, phone and airtime':['6040'],
  'fuel and diesel':['6050'],'transport, security and logistics':['6060'],
  'marketing and advertising':['6070'],'professional, legal and indemnity fees':['6080'],
  'bank and payment processing charges':['6090'],'repairs and maintenance':['6100'],
  'office furniture and supplies expense':['6130'],'waste, cleaning and sanitation':['6140'],
  'compliance and non-deductible costs':['6180'],'general running costs':['6190'],
  'miscellaneous expense':['6990'],'finance costs':['7010'],
};
const positionCodes = {
  'cash and bank balances':['1010','1020','1030'],'trade receivables':['1110'],
  'due from director / related party':['1120'],'payroll settlement receivable':['1130'],
  'inter-account transfer clearing':['1150'],'suspense - unclassified cash movements':['1190'],
  'inventory':['1210'],'property, plant and equipment':['1510','1520'],'trade payables':['2010'],
  'paye tax payable':['2110'],'pension payable':['2120'],'payroll payable':['2130'],
  'due to director / related party':['2190'],'unallocated receipts / customer advances':['2200'],
  'sales receipt variance':['2210'],'opay transfer clearing':['2220'],'bank and other loans':['2510'],
  'issued ordinary share capital':['3010'],'capital introduced':['3020'],
};
const codeLabels=Object.fromEntries(Object.entries(plCodes).map(([label,codes])=>[codes[0],label]));
const positionLabels=Object.fromEntries(Object.entries(positionCodes).flatMap(([label,codes])=>codes.map(code=>[code,label])));
const fmtLabel=s=>s.replace(/(^|\s)\S/g,x=>x.toUpperCase());

function rowFor(sheet,label) { return sheet.rows.find(r=>norm(r[0])===norm(label)); }
function amount(sheet,label,index=2) { const r=rowFor(sheet,label); if(!r)throw new Error(`Missing report line: ${sheet.title} / ${label}`); return cents(r[index]); }
function change(sheet,label,delta,index=2) { if(!delta)return; const row=rowFor(sheet,label);if(!row)throw new Error(`Unsupported report line: ${sheet.title} / ${label}`);row[index]=naira(cents(row[index])+delta); }
function money(x) {return `₦${Math.abs(x).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function rawTx(row,index,sign=1){return {rowId:index+1,journalEntry:row[0],date:row[1],accountCode:String(row[2]),accountName:row[3],debit:row[4]||null,credit:row[5]||null,narration:row[6],source:row[7],reference:row[8],statementEffect:naira(sign*(cents(row[4])-cents(row[5])))};}
function dateRow(action,id,line,date,source) {return [`ADJ-${id}`,date,line.accountCode,line.accountName,line.debit||null,line.credit||null,line.narration,source,line.reference];}

function accountMap(period){return new Map((period.sheets['Chart of Accounts']?.rows||[]).map(r=>[String(r[0]),r]));}

function appendPositionLine(sheet,code,accounts) {
  const label=positionLabels[code];if(!label)throw new Error(`Account ${code} has no financial-position mapping.`);
  if(rowFor(sheet,label))return label;
  const before=Number(code)<2000?'Total assets':Number(code)<3000?'Total liabilities':'Total equity';
  const i=sheet.rows.findIndex(r=>norm(r[0])===norm(before));if(i<0)throw new Error(`Missing ${before}.`);
  const name=label.charAt(0).toUpperCase()+label.slice(1);
  sheet.rows.splice(i,0,[name,null,0,'Approved correction']);
  return norm(name);
}

function journalAndLedger(period, additions) {
  const journal=period.sheets['Journal Entries'];journal.rows.push(...additions);
  const accounts=accountMap(period), balances=new Map();
  const ordered=[...journal.rows].sort((a,b)=>String(a[2]).localeCompare(String(b[2]))||String(a[1]).localeCompare(String(b[1]))||String(a[0]).localeCompare(String(b[0])));
  period.sheets['General Ledger'].rows=ordered.map(r=>{const code=String(r[2]), acct=accounts.get(code), normal=String(acct?.[3]||'Debit'), signed=(normal==='Credit'?-1:1)*(cents(r[4])-cents(r[5]));balances.set(code,(balances.get(code)||0)+signed);return [code,r[3],r[1],r[0],r[6],r[4]||null,r[5]||null,naira(balances.get(code)),normal,r[7]];});
  const nets=new Map();for(const r of journal.rows){const code=String(r[2]);nets.set(code,(nets.get(code)||0)+cents(r[4])-cents(r[5]));}
  const tb=period.sheets['Trial Balance'];let debit=0,credit=0;
  tb.rows=[...accounts.entries()].map(([code,a])=>{const n=nets.get(code)||0;debit+=Math.max(n,0);credit+=Math.max(-n,0);return [code,a[1],a[5],n>0?naira(n):null,n<0?naira(-n):null];});
  if(debit!==credit)throw new Error('Recalculated trial balance does not balance.');
  tb.rows.push(['','TOTAL','',naira(debit),naira(credit)]);
  return nets;
}

function addDeltas(period, movements, netResult) {
  const pl=period.sheets['Profit or Loss'], fp=period.sheets['Financial Position'], accounts=accountMap(period);
  let revenue=0,direct=0,operating=0,finance=0,assets=0,liabilities=0,equity=0;
  for(const [code,debit] of movements){
    const n=Number(code);
    if(n>=4000){const delta=-debit,label=codeLabels[code];if(!label)throw new Error(`Account ${code} has no profit-or-loss mapping.`);change(pl,label,delta);if(n<5000)revenue+=delta;else if(n<6000)direct+=delta;else if(n<7000)operating+=delta;else finance+=delta;}
    else if(n<2000){const label=appendPositionLine(fp,code,accounts);change(fp,label,debit);assets+=debit;}
    else if(n<3000){const label=appendPositionLine(fp,code,accounts);change(fp,label,-debit);liabilities-=debit;}
    else if(n===3030){equity-=debit;}
    else {const label=appendPositionLine(fp,code,accounts);change(fp,label,-debit);equity-=debit;}
  }
  change(pl,'Total revenue',revenue);change(pl,'Gross profit',revenue+direct);change(pl,'Total operating expenses',operating);change(pl,'Operating profit / (loss)',revenue+direct+operating);
  const result=revenue+direct+operating+finance;
  for(const name of ['Profit / (loss) before income tax','Profit / (loss) for the month','Total comprehensive income'])change(pl,name,result);
  equity+=result;
  change(fp,'Retained earnings / (accumulated deficit)',netResult+result);
  // netResult represents prior-period profit folded into account 3030 in the opening entry.
  if(netResult)equity+=netResult;
  change(fp,'Total assets',assets);change(fp,'Total liabilities',liabilities);change(fp,'Total equity',equity);change(fp,'Total liabilities and equity',liabilities+equity);
  if(assets!==liabilities+equity)throw new Error('Adjustment does not preserve the financial-position equation.');
  return {revenue,direct,operating,finance,result,assets,liabilities,equity};
}

function buildDrill(sheet,row,transactions,bridge=[]) {
  const v=Number(row[2]||0), total=transactions.reduce((n,t)=>n+cents(t.statementEffect),0), difference=cents(v)-total;
  if(difference!==0)throw new Error(`Journal does not reconcile for ${sheet.title}: ${row[0]}.`);
  sheet.drilldowns??={};sheet.drilldowns[row[0]]={reportTitle:sheet.title,statementAmount:v,transactionTotal:naira(total),difference:0,formula:'Signed journal movements and approved corrections.',bridge:bridge.length?bridge:[{label:row[0],amount:v}],transactions};
}

function rebuildStatementDrills(period) {
  const journal=period.sheets['Journal Entries'].rows,pl=period.sheets['Profit or Loss'],fp=period.sheets['Financial Position'];
  const allCodes=[...new Set(journal.map(r=>String(r[2])))];
  const profit=allCodes.filter(c=>Number(c)>=4000),revenues=profit.filter(c=>Number(c)<5000),direct=profit.filter(c=>Number(c)>=5000&&Number(c)<6000),operating=profit.filter(c=>Number(c)>=6000&&Number(c)<7000);
  const plTotals={'total revenue':revenues,'gross profit':[...revenues,...direct],'total operating expenses':operating,'operating profit / (loss)':[...revenues,...direct,...operating],'profit / (loss) before income tax':profit,'profit / (loss) for the month':profit,'total comprehensive income':profit};
  for(const row of pl.rows){const label=norm(row[0]),codes=plCodes[label]||plTotals[label];if(!codes)continue;const set=new Set(codes),tx=journal.flatMap((r,i)=>set.has(String(r[2]))&&cents(r[4])-cents(r[5])?[rawTx(r,i,-1)]:[]);buildDrill(pl,row,tx);}
  for(const row of fp.rows){const label=norm(row[0]);let set=positionCodes[label],mode=1;
    if(label==='retained earnings / (accumulated deficit)'){set=['3030',...profit];mode=-1;}
    else if(label==='total assets'){set=allCodes.filter(c=>Number(c)<2000);mode=1;}
    else if(label==='total liabilities'){set=allCodes.filter(c=>Number(c)>=2000&&Number(c)<3000);mode=-1;}
    else if(label==='total equity'){set=allCodes.filter(c=>Number(c)>=3000);mode=-1;}
    else if(label==='total liabilities and equity'){set=allCodes.filter(c=>Number(c)>=2000);mode=-1;}
    else if(set&&Number(set[0])>=2000)mode=-1;
    if(!set)continue;const codes=new Set(set),tx=journal.flatMap((r,i)=>codes.has(String(r[2]))&&cents(r[4])-cents(r[5])?[rawTx(r,i,mode)]:[]);buildDrill(fp,row,tx);
  }
}

function putAdjustment(period,action,carry) {
  if(action.details.actionType==='description'){
    if(carry)return [];
    const s=action.details.source;return [[`MEMO-${action.id}`,action.details.effectiveDate,s.accountCode,s.accountName,null,null,`Approved description: ${action.details.narration} | Original: ${s.narration}`,'Approved description correction',s.reference]];
  }
  const lines=adjustmentLines(action.details,action.id), date=carry?`${period.key}-01`:action.details.effectiveDate;
  if(!carry)return lines.map(l=>dateRow(action.details,action.id,l,date,'Approved accounting correction'));
  const bs=lines.filter(l=>Number(l.accountCode)<4000), profit=lines.filter(l=>Number(l.accountCode)>=4000).reduce((n,l)=>n+cents(l.debit)-cents(l.credit),0);
  const rows=bs.map(l=>dateRow(action.details,action.id,{...l,reference:`Opening balance adjustment: ${action.id}`},date,'Prior-period approved correction'));
  if(profit){const account=accountMap(period).get('3030');rows.push(dateRow(action.details,action.id,{accountCode:'3030',accountName:account?.[1]||'Retained Earnings',debit:profit>0?naira(profit):0,credit:profit<0?naira(-profit):0,narration:`Opening balance adjustment for ${action.id}`,reference:`Opening balance adjustment: ${action.id}`},date,'Prior-period approved correction'));}
  return rows;
}

function annotateDescriptions(period,actions){
  const notes=actions.filter(a=>a.details.actionType==='description'&&a.details.sourcePeriod===period.key);
  for(const a of notes){const s=a.details.source;for(const sheet of Object.values(period.sheets))for(const detail of Object.values(sheet.drilldowns||{}))for(const t of detail.transactions||[]){const sameJournal=String(t.journalEntry)===s.journalEntry&&String(t.reference||'')===s.reference;const sameLine=String(t.accountCode)===s.accountCode&&(!t.rowId||t.rowId===s.index+1);const cashCounterpart=['1010','1020','1030'].includes(String(t.accountCode));if(sameJournal&&(sameLine||cashCounterpart))t.narration=`${t.narration} | Approved description: ${a.details.narration}`;}}
}

export function recalculateLedger(baseline, actions) {
  const control=checkBaseline(baseline);if(!control.ok)throw new Error(`The accounting baseline failed validation: ${control.errors.join(' ')}`);
  // Revision membership is append-only; retain that order so source-line identities remain stable.
  const periods=structuredClone(baseline), sorted=[...actions];normaliseHistoricalPresentation(periods);
  for(const [key,period] of Object.entries(periods).sort(([a],[b])=>a.localeCompare(b))){
    const affected=sorted.filter(a=>a.details.actionType==='description'?a.details.effectivePeriod===key:a.details.effectivePeriod<=key);if(!affected.length)continue;
    period.key=key;const additions=affected.flatMap(a=>putAdjustment(period,a,a.details.effectivePeriod<key));
    let debit=0,credit=0;for(const r of additions){debit+=cents(r[4]);credit+=cents(r[5]);}if(debit!==credit)throw new Error('Adjustment carry-forward is not balanced.');
    const movements=new Map();for(const r of additions){const code=String(r[2]);movements.set(code,(movements.get(code)||0)+cents(r[4])-cents(r[5]));}
    const retained=-(movements.get('3030')||0);movements.delete('3030');
    const impact=addDeltas(period,movements,retained);journalAndLedger(period,additions);rebuildStatementDrills(period);
    reclassifyCashFlows(period,affected.filter(a=>a.details.actionType!=='description'&&a.details.effectivePeriod===key));rebuildValueAdded(period);
    period.accountingCorrectionImpact={...impact,changes:Object.fromEntries(movements),retained,actionIds:affected.map(a=>a.id)};if(affected.some(a=>a.details.actionType!=='description'))rebuildReporting(period,affected);annotateDescriptions(period,affected);delete period.key;
  }
  return periods;
}
