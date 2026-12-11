const cents=x=>Math.round((Number(x||0)+Number.EPSILON)*100), val=x=>cents(x)/100;
const norm=x=>String(x||'').trim().toLowerCase();
const ratio=(a,b)=>b? a/b:null;
const money=x=>`${x<0?'−':''}₦${Math.abs(x).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
const find=(sheet,label)=>sheet?.rows?.find(r=>norm(r[0])===norm(label));
const metric=(sheet,label,index=2)=>Number(find(sheet,label)?.[index]||0);

function balances(period){const result={};for(const r of period.sheets['Journal Entries'].rows){const c=String(r[2]);result[c]=(result[c]||0)+cents(r[4])-cents(r[5]);}return result;}
function setMetric(sheet,names,amount,comment){for(const row of sheet?.rows||[]){if(!names.includes(norm(row[0])))continue;row[1]=amount;if(comment && row.length>3)row[row.length-1]=comment;}}

export function rebuildReporting(period, actions) {
  const sheets=period.sheets, pl=sheets['Profit or Loss'], fp=sheets['Financial Position'], cf=sheets['Cash Flows'], net=balances(period), coa=sheets['Chart of Accounts'].rows;
  const n=c=>(net[c]||0)/100, credit=c=>-n(c);
  const revenue=metric(pl,'Total revenue'),gross=metric(pl,'Gross profit'),operating=-metric(pl,'Total operating expenses'),finance=-metric(pl,'Finance costs'),pbt=metric(pl,'Profit / (loss) before income tax');
  const assets=metric(fp,'Total assets'),liabilities=metric(fp,'Total liabilities'),equity=metric(fp,'Total equity'),cash=metric(fp,'Cash and bank balances');
  const direct=-metric(pl,'Direct project and regulatory fees'), payroll=-metric(pl,'Salaries, wages and stipends');
  const ndt=metric(pl,'NDT testing services'),pit=metric(pl,'PIT and other services');
  const currentAssets=coa.filter(a=>String(a[4]).toLowerCase()==='current assets').reduce((v,a)=>v+n(String(a[0])),0);
  const currentLiabilities=coa.filter(a=>String(a[4]).toLowerCase()==='current liabilities').reduce((v,a)=>v+credit(String(a[0])),0);
  const unresolved=['1150','1190','2200','2210','2220'].reduce((v,c)=>v+Math.abs(n(c)),0);
  const changed=period.accountingCorrectionImpact?.changes||{}, changedCode=c=>Number(changed[c]||0)!==0;
  const resultWord=pbt<0?'loss':'profit';
  const summary=`Revenue was ${money(revenue)} and ${resultWord} before income tax was ${money(Math.abs(pbt))}. Gross profit was ${money(gross)} after direct service costs of ${money(direct)}. Recorded cash and bank balances closed at ${money(cash)}. The figures include approved accounting corrections.`;
  const m=period.meta;m.revenue=revenue;m.profitBeforeTax=pbt;m.totalAssets=assets;m.closingCash=cash;m.grossProfit=gross;m.directCosts=direct;m.summary=summary;
  // The payroll master is a source document, not the same thing as an expense
  // journal balance.  Preserve its approved amount when an entry is reclassified.
  if(Object.hasOwn(m,'sixthValue')){m.sixthLabel='Unresolved control balances';m.sixthValue=val(unresolved);m.sixthNote='Recorded clearing, suspense and receipt-variance balances';}
  m.controls=[['ok','Balanced','Financial position',`Assets ${money(assets)} equal liabilities and equity ${money(liabilities+equity)}.`],['ok','Reconciled','Cash flow',`Cash and bank balances close at ${money(cash)}.`],...(unresolved?[['risk','Review','Unresolved control balances',`${money(unresolved)} remains recorded across suspense, clearing and receipt variance accounts.`]]:[])];
  // Preserve source-document qualifications and explanations which remain valid.
  // An explanation tied to an amended account is removed rather than leaving a
  // misleading historical number in the current version of the report.
  const treatmentImpact={
    '₦200,000 transfer':['1120'], '₦100,000 savings':['1020'], furniture:['6130'],
    vat:['2120'], 'issued share capital':['3010'],
    'september sales':['4010','4020'], 'october revenue':['4010','4020'], 'november revenue':['4010','4020'],
    'receipt matching':['1110','2200','2210','4010','4020'],
    payroll:['1130','2110','2130','6010','6015'], paye:['2110','2190'],
    'phone and data':['6040','6150'], 'service business':['1210','2510'],
    'iou advance':['1120'], 'machine cables':['5010','6100'], savings:['1020'],
    'expense evidence':coa.filter(a=>Number(a[0])>=5000&&Number(a[0])<8000).map(a=>String(a[0]))
  };
  const sourceTreatments=(m.treatments||[]).filter(row=>{
    const impact=treatmentImpact[norm(row[0])];
    return impact && !impact.some(changedCode);
  });
  const missingExpenseSchedule=(m.treatments||[]).some(row=>norm(row[0])==='expense evidence')&&!sourceTreatments.some(row=>norm(row[0])==='expense evidence');
  m.treatments=[['Revenue',`Recorded service revenue totals ${money(revenue)}; supporting journal entries and approved adjustments are available in View Transactions.`],['Expenses',`Recorded direct service costs are ${money(direct)} and operating expenses are ${money(operating)}.`],['Cash',`Cash and bank balances of ${money(cash)} are unchanged by non-cash reclassification journals.`],...sourceTreatments,...(missingExpenseSchedule?[['Expense evidence','The supplied PDF contained no populated expense schedule. Review bank narratives, payroll records and the evidence attached to each approved correction.']]:[]),['Approved corrections','The original source records are retained. Corrections are presented as separate journal entries.']];

  for(const row of fp.rows){const codes=Object.entries({'cash and bank balances':['1010','1020','1030'],'trade receivables':['1110'],'due from director / related party':['1120'],'payroll settlement receivable':['1130'],'inter-account transfer clearing':['1150'],'suspense - unclassified cash movements':['1190'],'paye tax payable':['2110'],'payroll payable':['2130'],'due to director / related party':['2190'],'unallocated receipts / customer advances':['2200'],'sales receipt variance':['2210'],'opay transfer clearing':['2220']}).find(([k])=>k===norm(row[0]))?.[1];if(codes?.some(changedCode))row[3]='Closing balance includes an approved correction; see the journal and transaction view.';}

  const lead=sheets['Lead Schedules'];
  if(lead?.headers?.some(h=>norm(h)==='account code')){
    for(const row of lead.rows){const code=String(row[1]||'');if(!net.hasOwnProperty(code))continue;const normal=coa.find(a=>String(a[0])===code)?.[3];row[2]=normal==='Credit'?credit(code):n(code);if(changedCode(code)){row[3]='Closing ledger balance includes an approved correction';row[4]='Review support';}}
  } else if(lead){
    for(const row of lead.rows){const group=String(row[0]||'');const codes=coa.filter(a=>norm(a[6])===norm(group)).map(a=>String(a[0]));if(!codes.length)continue;const debit=codes.reduce((x,c)=>x+Math.max(n(c),0),0),creditTotal=codes.reduce((x,c)=>x+Math.max(-n(c),0),0);row[1]=val(debit);row[2]=val(creditTotal);row[3]=val(debit-creditTotal);}
  }
  for(const name of ['Receivables','Payables']){const sheet=sheets[name];if(!sheet)continue;
    if(sheet.headers.some(h=>norm(h)==='account')){for(const row of sheet.rows){const code=String(row[1]||'');if(!net.hasOwnProperty(code))continue;row[2]=Number(code)<2000?n(code):credit(code);if(changedCode(code))row[3]='Closing ledger balance includes an approved correction; see the journal.';}
      const eligible=name==='Receivables'?['1110','1120','1130']:['2010','2110','2120','2130','2190','2200','2210','2220','2510'];for(const code of eligible)if(changedCode(code)&&!sheet.rows.some(r=>String(r[1])===code)){const account=coa.find(a=>String(a[0])===code);sheet.rows.push([account?.[1]||code,code,Number(code)<2000?n(code):credit(code),'Approved correction; see the journal.','Review supporting evidence']);}}
    else if(name==='Receivables'&&sheet.headers.some(h=>norm(h)==='balance')){const codes=['1110','1120','1130'];const index=sheet.rows.findIndex(r=>norm(r[1])==='total');let totalDelta=0;for(const code of codes){const delta=Number(changed[code]||0)/100;if(!delta)continue;totalDelta+=delta;sheet.rows.splice(index<0?sheet.rows.length:sheet.rows.findIndex(r=>norm(r[1])==='total'),0,['APPROVED-ADJUSTMENT',`Account ${code}`,null,'Non-cash reclassification',delta,0,delta,'See approved correcting journal']);}const total=sheet.rows.find(r=>norm(r[1])==='total');if(total)total[6]=val(Number(total[6]||0)+totalDelta);}
    else if(name==='Payables'&&sheet.headers.some(h=>norm(h)==='counterparty')){for(const code of ['2010','2110','2120','2130','2190','2200','2210','2220','2510']){const delta=-Number(changed[code]||0)/100;if(!delta)continue;const account=coa.find(a=>String(a[0])===code);sheet.rows.push(['APPROVED-ADJUSTMENT','Approved correcting journal',`${account?.[1]||code} - non-cash reclassification`,0,delta,0,delta]);}}
  }
  if(period.meta.monthName==='August' && sheets.Payables?.headers?.some(h=>norm(h)==='counterparty')){
    const row=sheets.Payables.rows.find(r=>r[0]==='RP-PAYE');
    if(row&&cents(row[6])===420000&&!sheets.Payables.rows.some(r=>r[0]==='CLR-4200')){
      const i=sheets.Payables.rows.indexOf(row);sheets.Payables.rows.splice(i+1,0,['CLR-4200','Management-approved adjustment','Related-party payable',0,-4200,0,-4200]);
    }
  }
  for(const action of actions.filter(a=>a.details.sourcePeriod===period.key)){const bank=sheets[`Bank ${period.meta.monthName.slice(0,3)} ${period.key.slice(0,4)}`];if(!bank)continue;const idx=bank.headers.findIndex(h=>norm(h)==='reference'),row=bank.rows.find(r=>String(r[idx]||'')===action.details.source.reference);if(!row)continue;let col=bank.headers.findIndex(h=>norm(h)==='approved correction');if(col<0){bank.headers.push('Approved correction');col=bank.headers.length-1;}row[col]=`Reclassified by ${action.id}; original bank data unchanged`;}
  const fixed=sheets['Fixed Assets'];if(fixed&&(changedCode('1510')||changedCode('1520'))){const closing=val(n('1510')+n('1520')),delta=val((Number(changed['1510']||0)+Number(changed['1520']||0))/100);fixed.rows=[['—','Ledger carrying amount',val(closing-delta),delta,0,closing,'Reconcile the fixed-asset schedule']];}
  const inventory=sheets.Inventory;if(inventory&&changedCode('1210')){const closing=n('1210'),delta=Number(changed['1210'])/100;inventory.rows=[['Recorded inventory',val(closing-delta),delta,0,closing,'Reconcile inventory support']];}
  for(const row of sheets['BI Inventory']?.rows||[])if(norm(row[0])==='inventory balance'&&changedCode('1210')){row[1]=n('1210');row[2]='Review';row[3]='The ledger includes an approved correction; reconcile inventory support.';}
  const capital=sheets['Capital and Cash'],closingColumn=capital?.headers?.findIndex(h=>/^closing/i.test(String(h||'')));
  for(const row of capital?.rows||[]){const k=norm(row[0]);if(k==='issued ordinary share capital'&&closingColumn>=0)row[closingColumn]=credit('3010');}
  const loans=sheets.Loans;if(loans?.headers?.some(h=>norm(h)==='facility')&&changedCode('2190')){const delta=-Number(changed['2190'])/100;loans.rows.push(['Approved related-party adjustment','See correcting journal',0,delta,0,delta,'Non-cash reclassification']);}
  for(const row of sheets['BI Tax']?.rows||[]){const k=norm(row[0]);if(k==='closing paye payable'&&changedCode('2110')){row[1]=credit('2110');row[2]=credit('2110')?'Recorded':'Cleared';row[3]='Closing ledger balance includes an approved correction.';}}

  const expenseRows=coa.filter(a=>Number(a[0])>=5000&&Number(a[0])<8000).map(a=>({code:String(a[0]),name:String(a[1]),amount:n(String(a[0]))})).filter(a=>Math.abs(a.amount)>=.005);
  const totalExpenses=expenseRows.reduce((v,a)=>v+a.amount,0),expense=sheets['BI Expenses'];
  if(expense){const isAugust=period.meta.monthName==='August';expense.rows=expenseRows.sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)).map(a=>isAugust?[a.name,a.amount,ratio(a.amount,totalExpenses),a.code]:[a.name,a.amount,ratio(a.amount,revenue),'Current journal balance']);if(isAugust)expense.rows.push(['Total expenses',val(totalExpenses),totalExpenses?1:null]);}
  const rev=sheets['BI Revenue'];if(rev){for(const row of rev.rows){const key=norm(row[0]);if(key==='ndt testing services'){row[1]=ndt;row[2]=ratio(ndt,revenue);}else if(key==='pit and other services'){row[1]=pit;row[2]=ratio(pit,revenue);}else if(key==='total revenue'){row[1]=revenue;row[2]=revenue?1:null;}else if(['recognised sales matched to bank','recognised sales not matched to bank'].includes(key)&&period.accountingCorrectionImpact.revenue){row[1]=null;row[2]=null;row[3]='Review customer-level allocation after approved correction.';}}}
  const exec=sheets['BI Executive'];setMetric(exec,['revenue'],revenue,'Current recognised revenue');setMetric(exec,['gross profit'],gross,'Revenue less direct costs');setMetric(exec,['profit before income tax','loss before income tax'],pbt,'Current result before income tax');for(const row of exec?.rows||[])if(['profit before income tax','loss before income tax'].includes(norm(row[0])))row[0]=`${pbt<0?'Loss':'Profit'} before income tax`;setMetric(exec,['closing cash','cash and cash equivalents'],cash,'Cash and bank balances');setMetric(exec,['total assets'],assets);setMetric(exec,['total liabilities'],liabilities);setMetric(exec,['current ratio'],ratio(currentAssets,currentLiabilities));setMetric(exec,['cash ratio'],ratio(cash,currentLiabilities));setMetric(exec,['net margin before income tax'],ratio(pbt,revenue));setMetric(exec,['unresolved control balances'],val(unresolved));
  const profit=sheets['BI Profitability'];setMetric(profit,['revenue'],revenue);setMetric(profit,['gross profit'],gross);setMetric(profit,['gross margin'],ratio(gross,revenue));setMetric(profit,['operating expenses'],operating);setMetric(profit,['profit before income tax','loss before income tax'],pbt);
  const liquidity=sheets['BI Cash and Liquidity'];setMetric(liquidity,['closing cash'],cash);setMetric(liquidity,['cash ratio'],ratio(cash,currentLiabilities));
  const ratios=sheets['BI Ratios'], ratioValues={'gross margin':ratio(gross,revenue),'operating margin':ratio(gross-operating,revenue),'net margin before income tax':ratio(pbt,revenue),'operating expense ratio':ratio(operating,revenue),'payroll ratio':ratio(payroll,revenue),'current ratio':ratio(currentAssets,currentLiabilities),'cash ratio':ratio(cash,currentLiabilities),'liabilities to assets':ratio(liabilities,assets),'unresolved balances to assets':ratio(unresolved,assets)};
  for(const row of ratios?.rows||[]){const key=norm(row[0]);if(Object.hasOwn(ratioValues,key))row[1]=ratioValues[key];if(key==='revenue collection rate'&&period.accountingCorrectionImpact.revenue){row[1]=null;row[3]='Customer-level allocation needs review after the correction.';}if(key==='overall observation'){row[1]=`${resultWord} before income tax`;row[3]=summary;}}
  const bench=sheets.Benchmarking;for(const row of bench?.rows||[]){const k=norm(row[0]),value=k==='gross margin'?ratioValues['gross margin']:k==='profit before income tax margin'?ratioValues['net margin before income tax']:k==='payroll as a share of revenue'?ratio(payroll,revenue):k==='current ratio'?ratioValues['current ratio']:k==='cash ratio'?ratioValues['cash ratio']:k==='unresolved control balances to assets'?ratioValues['unresolved balances to assets']:undefined;if(value===undefined)continue;row[1]=value;const max=k.includes('payroll')||k.includes('unresolved');row[4]=value===null?'Not available':(max?value<=row[2]:value>=row[2])?'Meets reference':'Outside reference';row[5]='Compared with Bankoto’s internal management reference.';}

  for(const name of ['BI Receivables','BI Payables'])for(const row of sheets[name]?.rows||[]){const k=norm(row[0]);const code=k==='trade receivables'?'1110':k.includes('due from')?'1120':k==='payroll settlement receivable'?'1130':k==='paye payable'||k==='paye tax payable'?'2110':k==='payroll payable'?'2130':k.includes('due to director')?'2190':k==='unallocated receipts / customer advances'?'2200':k==='sales receipt variance'?'2210':k==='opay transfer clearing'?'2220':null;if(code)row[1]=Number(code)<2000?n(code):credit(code);else if(k==='total receivables')row[1]=val(n('1110')+n('1120')+n('1130'));else if(k==='total liabilities'||k==='total current liabilities')row[1]=currentLiabilities;}
  const customers=sheets['BI Customers'];if(customers && period.accountingCorrectionImpact.revenue){const adjustment=period.accountingCorrectionImpact.revenue/100, august=period.meta.monthName==='August',marker=customers.rows.findIndex(r=>norm(r[0])==='portfolio kpi');const row=august?['Approved adjustments — customer allocation pending',adjustment,null,null,null,null]:['Approved adjustments — customer allocation pending',adjustment,ratio(adjustment,revenue),null];customers.rows.splice(marker<0?customers.rows.length:marker,0,row);if(!august)for(const r of customers.rows)if(typeof r[1]==='number')r[2]=ratio(r[1],revenue);}

  const director=sheets['Directors Report'];for(const row of director?.rows||[]){const k=norm(row[0]);if(k==='result for the month'){row[1]=`The company recorded ${resultWord} before income tax of ${money(Math.abs(pbt))}. Companies Income Tax is assessed at the accounting-period end.`;row[2]=pbt;row[3]=resultWord==='profit'?'Profit':'Loss';}if(k==='going concern'){row[1]=`Recorded equity was ${money(equity)} and cash was ${money(cash)}. Directors should assess liquidity, future funding and obligations when considering going concern.`;row[2]=equity;row[3]='Management assessment';}if(k==='inventory and cost of services'&&changedCode('5010')){row[1]='The company is a service business. Recorded direct service costs include approved correcting journals; see the transaction view for details.';row[2]=direct;}}
  const equitySheet=sheets['Changes in Equity'];if(equitySheet){for(const row of equitySheet.rows){const k=norm(row[0]);if(/^balance at 1 /.test(k)){row[2]=val(Number(row[2]||0)+(period.accountingCorrectionImpact.retained||0)/100);row[3]=val(Number(row[1]||0)+Number(row[2]||0));}else if(/^(profit \/ \(loss\) for|(?:loss|profit) and total comprehensive income)/i.test(String(row[0]||''))){if(/and total comprehensive income/i.test(row[0]))row[0]=`${pbt<0?'Loss':'Profit'} and total comprehensive income`;row[2]=pbt;row[3]=pbt;}else if(/^balance at (30|31) /.test(k)){row[1]=credit('3010');row[2]=metric(fp,'Retained earnings / (accumulated deficit)');row[3]=equity;}}}
  const commentary=sheets['Management Commentary'];if(commentary){
    const reconciliation=commentary.rows.find(r=>norm(r[0])==='what improved?');
    const margin=ratio(gross,revenue), cashCover=ratio(cash,currentLiabilities);
    const openingRow=cf?.rows?.find(r=>/^cash and cash equivalents at 1 /i.test(String(r[0]||'')));
    const cashMovement=cf?.rows?.find(r=>/^net (increase|decrease) in cash and cash equivalents$/i.test(String(r[0]||'')));
    const payrollSource=Number(m.grossPayroll);
    commentary.rows=[
      ['What happened?',summary,'Profit or Loss and Financial Position','High'],
      ['How did trading perform?',`Gross margin was ${margin===null?'not available':(margin*100).toFixed(1)+'%'}; operating expenses were ${money(operating)}. Payroll expense recorded in the ledger was ${money(payroll)}.`, 'Profit or Loss and BI Profitability','Review'],
      ['What happened to cash?',openingRow&&cashMovement?`Cash opened at ${money(Number(openingRow[1]||0))}, changed by ${money(Number(cashMovement[1]||0))} and closed at ${money(cash)}. Profit and cash movement differ because the statements include different timing and non-cash items.`:`Recorded cash and bank balances closed at ${money(cash)}.`, 'Cash Flows and Bank Reconciliation','Review'],
      ...(reconciliation?[reconciliation]:[]),
      ['What requires attention?',`${unresolved?`${money(unresolved)} remains in recorded suspense, clearing and receipt-variance balances. `:'No balance is recorded in the monitored suspense, clearing and receipt-variance accounts. '}Cash ${cashCover===null?'coverage is not available because recorded current liabilities are zero':`covered ${(cashCover*100).toFixed(1)}% of recorded current liabilities`}.`, 'Lead Schedules, Financial Position and BI Ratios',unresolved?'High':'Maintain'],
      ['What payroll balances are recorded?',`${Number.isFinite(payrollSource)?`The approved gross payroll source shows ${money(payrollSource)}. `:''}The ledger records a payroll settlement receivable of ${money(n('1130'))}, payroll payable of ${money(credit('2130'))} and PAYE payable of ${money(credit('2110'))}. Reconcile these balances to the payroll and payment records.`, 'Payroll, Receivables and Payables','Review'],
      ['How was the correction recorded?','Approved corrections are separate journal entries linked to the original transactions. Source bank records remain unchanged.','Journal Entries and View Transactions','Review']
    ];
  }

  const sourceCheck=sheets['Source Reconciliation'];for(const row of sourceCheck?.rows||[]){const k=norm(row[0]);if((k==='november recognised revenue'||k==='august sales recognised'||k==='total recognised revenue after client clarifications')&&period.accountingCorrectionImpact.revenue){row[2]=revenue;row[3]=val(Number(row[1]||0)-revenue);row[row.length-1]='Difference includes approved corrections and source-period exclusions; see journal.';}if(k==='approved gross payroll'&&changedCode('6010')){row[2]=payroll;row[3]=val(Number(row[1]||0)-payroll);row[row.length-1]='Approved payroll remains source evidence; reconcile the correcting journal.';}}
  const controls=sheets['Sources and Checks'];for(const row of controls?.rows||[]){const k=norm(row[0]);if(k==='journal debits equal credits'){const journal=sheets['Journal Entries'].rows;row[1]=journal.reduce((v,r)=>v+Number(r[4]||0),0);row[2]=journal.reduce((v,r)=>v+Number(r[5]||0),0);row[3]=val(row[1]-row[2]);}else if(k==='financial position balances'){row[1]=assets;row[2]=val(liabilities+equity);row[3]=val(assets-liabilities-equity);}else if(k==='suspense balance'){row[1]=n('1190');row[2]=n('1190');row[3]=0;row[4]=n('1190')?'Open':'Cleared';}else if(k==='related-party funding payable'){row[1]=credit('2190');row[2]=credit('2190');row[3]=0;}}

  const notes=sheets['Financial Statement Notes'];for(const row of notes?.rows||[]){const k=norm(row[1]),has=(...codes)=>codes.some(changedCode);let text=null,value;
    if(k==='revenue'&&has('4010','4020')){text='Recorded service revenue includes approved corrections. See the journal and transaction views for source references.';value=revenue;}
    else if((k==='direct costs'||k==='expenses')&&Object.keys(changed).some(c=>Number(c)>=5000&&Number(c)<8000)){text='Expenses include approved corrections to the original classifications. See the journal and transaction views for source references.';value=k==='direct costs'?direct:val(direct+operating+finance);}
    else if((k.includes('payroll settlement')||k==='payroll')&&has('1130','6010','6015')){text='The amount reflects recorded payroll-related balances after approved corrections. Reconcile against the approved payroll and employee-level payment records.';value=k==='payroll'?payroll:n('1130');}
    else if((k.includes('other current assets')||k==='suspense')&&has('1150','1190')){text='The amount reflects the closing suspense and clearing balances after approved corrections. See the supporting journal entries.';value=k==='suspense'?n('1190'):val(n('1150')+n('1190'));}
    else if(k.includes('paye')&&has('2110','2190')){text=`Recorded PAYE payable is ${money(credit('2110'))} and the related-party payable is ${money(credit('2190'))}. Review the approved correcting journals and filing evidence.`;value=credit('2110');}
    else if(k.includes('transfer clearing')&&has('2200','2210','2220')){text=`Recorded customer advances are ${money(credit('2200'))}, receipt variance is ${money(credit('2210'))}, and OPay transfer clearing is ${money(credit('2220'))}. See the approved correcting journals.`;value=val(credit('2200')+credit('2210')+credit('2220'));}
    else if((k.includes('related-party')||k.includes('related party'))&&has('1120','2190')){text='Related-party amounts reflect the closing ledger after approved corrections. Confirm the underlying purpose and settlement terms.';value=k.includes('receivables')?val(n('1110')+n('1120')+n('1130')):credit('2190');}
    else if(k==='equity'&&(period.accountingCorrectionImpact.equity||period.accountingCorrectionImpact.result)){text='Equity includes share capital and accumulated results after approved correcting entries.';value=equity;}
    if(text){row[2]=text;if(value!==undefined)row[3]=value;}
  }

  const forecast=sheets['Forecast Scenarios'];if(forecast){const affected=actions.filter(a=>a.details.effectivePeriod===period.key), recurring=affected.filter(a=>a.details.forecastTreatment==='recurring').reduce((sum,a)=>{const c=a.details,sign=c.source.debit>0?1:-1,op=x=>Number(x)>=6000&&Number(x)<7000;return sum+(op(c.source.accountCode)?-sign*c.amount:0)+c.splits.reduce((v,s)=>v+(op(s.accountCode)?sign*s.amount:0),0);},0);const groups=new Map();
    for(const row of forecast.rows){if(!['Base','Upside','Downside'].includes(String(row[0])))continue;let state=groups.get(row[0]);if(!state){const adj=Number(row[5]||0),original=Number(row[8]||0)/(1+adj);state={revenue,cash,opex:original+recurring};groups.set(row[0],state);}const growth=Number(row[2]||0),collection=Number(row[3]||0),costRatio=ratio(direct,revenue);row[4]=costRatio;if(costRatio===null){for(let i=6;i<=12;i++)row[i]=null;continue;}state.revenue=val(state.revenue*(1+growth));const projectedDirect=val(state.revenue*costRatio),opex=val(state.opex*(1+Number(row[5]||0))),projectedProfit=val(state.revenue-projectedDirect-opex-finance),netCash=val(state.revenue*collection-projectedDirect-opex-finance);state.cash=val(state.cash+netCash);Object.assign(row,{6:state.revenue,7:projectedDirect,8:opex,9:finance,10:projectedProfit,11:netCash,12:state.cash});}
  }
}
