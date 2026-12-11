const cents = x => Math.round((Number(x || 0) + Number.EPSILON) * 100);
const norm = s => String(s || '').trim().toLowerCase();
const isHeading = s => /^[A-Z][A-Z /&-]+$/.test(String(s || ''));
const isSubtotal = s => /^net cash (from|used in)/i.test(String(s || ''));
const detailRows = sheet => sheet.rows.filter(r=>r[0] && !isHeading(r[0]) && !isSubtotal(r[0]) && !/^net (increase|decrease) in cash/i.test(r[0]) && !/^cash (and|flow)/i.test(r[0]));

function destination(code, sign) {
  const n=Number(code);
  if(n>=4000 && n<5000)return ['Receipts matched to recognised sales','OPERATING ACTIVITIES'];
  if(code==='1190')return [sign<0?'Unclassified payments':'Refunds and other unclassified receipts','OPERATING ACTIVITIES'];
  if(code==='2200'||code==='2210')return ['Unallocated receipts / customer advances','OPERATING ACTIVITIES'];
  if(code==='2190')return [sign<0?'Related-party funding repaid':'Related-party funding received','FINANCING ACTIVITIES'];
  if(code==='1120')return [sign<0?'Advances to director / related party':'Repayments of director / related-party advances','INVESTING ACTIVITIES'];
  if(code==='1130')return [sign<0?'Prior-payroll settlement payments':'Payroll-settlement recovery','OPERATING ACTIVITIES'];
  if(code==='1150')return ['Net inter-account transfer clearing movement','OTHER TRANSFER ACTIVITY'];
  if(code==='2220')return ['Transfers from company-controlled OPay','OTHER TRANSFER ACTIVITY'];
  if(code==='2110')return ['PAYE remittances paid','OPERATING ACTIVITIES'];
  if(code==='2130'||code==='6010')return ['Payroll payments','OPERATING ACTIVITIES'];
  if(code==='6015')return ['Additional employee-related payments','OPERATING ACTIVITIES'];
  if(code==='7010')return ['Finance costs paid','OPERATING ACTIVITIES'];
  if(code==='1510')return ['Payments for property, plant and equipment','INVESTING ACTIVITIES'];
  if(code==='3010'||code==='3020'||code==='2510')return [sign<0?'Repayment of financing':'Financing received','FINANCING ACTIVITIES'];
  if((n>=5000&&n<7000)||code==='1210'||code==='2010'||code==='2120'||code==='1110')return [sign<0?'Direct and operating payments':'Other operating receipts','OPERATING ACTIVITIES'];
  throw new Error(`Cash-flow classification for account ${code} requires accounting review.`);
}
function equivalent(sheet,label) {
  const choices={
    'Payroll payments':['Payroll payments','Approved-payroll bank payments'],
    'Additional employee-related payments':['Additional employee-related payments','Additional employee-related payment'],
    'PAYE remittances paid':['PAYE remittances paid','PAYE funding paid through related party'],
  };
  return (choices[label]||[label]).map(name=>sheet.rows.find(r=>norm(r[0])===norm(name))).find(Boolean);
}
function ensureDetail(sheet,label,group) {
  let row=equivalent(sheet,label);if(row)return row;
  let heading=sheet.rows.findIndex(r=>norm(r[0])===norm(group));
  if(heading<0){let position=sheet.rows.findIndex(r=>/^net (increase|decrease) in cash/i.test(String(r[0]||'')));if(position<0)throw new Error('Missing cash-flow movement control.');sheet.rows.splice(position,0,[group],[`Net cash from ${group.replace(/ activities| activity/i,'').toLowerCase()} activities`,0,'Approved correction']);heading=position;}
  let next=heading+1;while(next<sheet.rows.length&&!isSubtotal(sheet.rows[next][0])&&!isHeading(sheet.rows[next][0]))next++;
  row=[label,0,'Approved correction'];sheet.rows.splice(next,0,row);return row;
}
function appendCashItem(sheet,row,item,amount) {
  const label=row[0];sheet.drilldowns??={};const detail=sheet.drilldowns[label]||{reportTitle:sheet.title,statementAmount:Number(row[1]||0),transactionTotal:0,difference:0,formula:'Classified cash-related journal movements.',bridge:[],transactions:[]};
  detail.transactions.push({...item,statementEffect:amount/100});row[1]=(cents(row[1])+amount)/100;
  detail.statementAmount=row[1];detail.transactionTotal=detail.transactions.reduce((n,t)=>n+cents(t.statementEffect),0)/100;detail.difference=(cents(row[1])-cents(detail.transactionTotal))/100;detail.bridge=[{label,amount:row[1]}];
  if(cents(detail.difference)!==0)throw new Error(`Cash-flow detail does not reconcile: ${label}.`);
  sheet.drilldowns[label]=detail;
}
function rebuildTotals(sheet) {
  let members=[],subtotalValues=[];
  for(const row of sheet.rows){const label=String(row[0]||'');
    if(isHeading(label)){members=[];continue;}
    if(isSubtotal(label)){
      const value=members.reduce((n,r)=>n+cents(r[1]),0);row[1]=value/100;subtotalValues.push(value);
      const transactions=members.flatMap(r=>sheet.drilldowns?.[r[0]]?.transactions||[]),total=transactions.reduce((n,t)=>n+cents(t.statementEffect),0);
      if(value!==total)throw new Error(`Cash-flow subtotal does not reconcile: ${label}.`);
      sheet.drilldowns[label]={reportTitle:sheet.title,statementAmount:row[1],transactionTotal:total/100,difference:0,formula:'Sum of classified cash movements.',bridge:members.map(r=>({label:r[0],amount:r[1]})),transactions};members=[];continue;
    }
    if(/^net (increase|decrease) in cash/i.test(label)){
      const value=subtotalValues.reduce((n,x)=>n+x,0);row[1]=value/100;
      const subtotals=sheet.rows.filter(r=>isSubtotal(r[0])),transactions=subtotals.flatMap(r=>sheet.drilldowns?.[r[0]]?.transactions||[]);
      const total=transactions.reduce((n,t)=>n+cents(t.statementEffect),0);if(value!==total)throw new Error('Net cash movement does not reconcile.');
      sheet.drilldowns[label]={reportTitle:sheet.title,statementAmount:row[1],transactionTotal:total/100,difference:0,formula:'Net operating, investing and financing cash flows.',bridge:subtotals.map(r=>({label:r[0],amount:r[1]})),transactions};continue;
    }
    if(/^cash (and|flow)/i.test(label))continue;
    if(label)members.push(row);
  }
  const opening=sheet.rows.find(r=>/^cash and cash equivalents at 1 /i.test(r[0])), closing=[...sheet.rows].reverse().find(r=>/^cash and cash equivalents at (30|31) /i.test(r[0]));
  const movement=sheet.rows.find(r=>/^net (increase|decrease) in cash/i.test(r[0]));
  if(!opening||!closing||!movement||cents(opening[1])+cents(movement[1])!==cents(closing[1]))throw new Error('Cash-flow opening and closing balances do not reconcile.');
}

export function reclassifyCashFlows(period, actions) {
  const sheet=period.sheets['Cash Flows'],journal=period.sheets['Journal Entries'].rows;
  let touched=false;
  for(const action of actions){const c=action.details;if(c.sourcePeriod!==c.effectivePeriod)continue;
    const cash=journal.filter(r=>String(r[0])===c.source.journalEntry&&['1010','1020','1030'].includes(String(r[2])));
    if(!cash.length)continue;
    const rows=detailRows(sheet), candidates=[];
    for(const row of rows){const detail=sheet.drilldowns?.[row[0]];for(const tx of detail?.transactions||[]){if(String(tx.journalEntry)!==c.source.journalEntry)continue;if(String(tx.accountCode)===c.source.accountCode)candidates.push({row,tx,rank:0});else if(['1010','1020','1030'].includes(String(tx.accountCode)))candidates.push({row,tx,rank:1});}}
    candidates.sort((a,b)=>a.rank-b.rank);
    const selected=candidates[0];if(!selected)throw new Error(`Cash-flow attribution is unavailable for ${c.source.journalEntry}.`);
    const sign=Math.sign(cents(selected.tx.statementEffect));if(!sign)throw new Error('The selected cash-flow movement has no signed amount.');
    if(Math.abs(cents(selected.tx.statementEffect))<cents(c.amount))throw new Error('The proposed reclassification exceeds the linked cash movement.');
    for(const split of c.splits){const [label,group]=destination(split.accountCode,sign),target=ensureDetail(sheet,label,group);if(target===selected.row)continue;
      const value=sign*cents(split.amount),common={journalEntry:`ADJ-${action.id}`,date:c.effectiveDate,narration:c.narration||`Cash-flow classification of ${c.source.journalEntry}`,source:'Approved accounting correction',reference:`Cash-flow allocation: ${action.id}`,debit:null,credit:null};
      appendCashItem(sheet,selected.row,{...common,accountCode:c.source.accountCode,accountName:c.source.accountName},-value);
      appendCashItem(sheet,target,{...common,accountCode:split.accountCode,accountName:split.accountName},value);touched=true;
    }
  }
  if(touched)rebuildTotals(sheet);
  return touched;
}
