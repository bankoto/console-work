import { checkBaseline } from './accounting-domain.mjs';
const c=x=>Math.round((Number(x||0)+Number.EPSILON)*100);
const row=(sheet,label)=>sheet.rows.find(r=>String(r[0]||'').trim().toLowerCase()===label.toLowerCase());
const value=(sheet,label,index=2)=>{const r=row(sheet,label);if(!r)throw new Error(`Missing ${sheet.title}: ${label}`);return c(r[index]);};

export function validateRevisedReports(baseline,periods) {
  const errors=[...checkBaseline(periods).errors];
  for(const [key,p] of Object.entries(periods)){
    if(!p.accountingCorrectionImpact){
      if(p.presentationAdjusted&&key==='2026-08'){const payable=p.sheets.Payables,fp=p.sheets['Financial Position'];const related=payable.rows.filter(r=>/related.party/i.test(String(r[2]||''))).reduce((sum,r)=>sum+c(r[6]),0);if(related!==value(fp,'Due to director / related party'))errors.push(`${key}: the related-party payables schedule does not match the financial position.`);}
      continue;
    }
    try{
      const pl=p.sheets['Profit or Loss'],fp=p.sheets['Financial Position'],cf=p.sheets['Cash Flows'],va=p.sheets['Value Added'];
      const revenue=value(pl,'Total revenue'),direct=value(pl,'Direct project and regulatory fees'),gross=value(pl,'Gross profit'),operating=value(pl,'Total operating expenses'),finance=value(pl,'Finance costs'),pbt=value(pl,'Profit / (loss) before income tax');
      const assets=value(fp,'Total assets'),liabilities=value(fp,'Total liabilities'),equity=value(fp,'Total equity'),cash=value(fp,'Cash and bank balances');
      if(gross!==revenue+direct||pbt!==gross+operating+finance)errors.push(`${key}: profit-or-loss totals do not reconcile.`);
      if(assets!==liabilities+equity)errors.push(`${key}: assets do not equal liabilities plus equity.`);
      if(cash!==value(baseline[key].sheets['Financial Position'],'Cash and bank balances'))errors.push(`${key}: a reclassification changed cash.`);
      const movement=cf.rows.find(r=>/^net (increase|decrease) in cash/i.test(String(r[0]||''))),opening=cf.rows.find(r=>/^cash and cash equivalents at 1 /i.test(String(r[0]||''))),closing=[...cf.rows].reverse().find(r=>/^cash and cash equivalents at (30|31) /i.test(String(r[0]||'')));
      if(!movement||!opening||!closing||c(opening[1])+c(movement[1])!==c(closing[1])||c(closing[1])!==cash)errors.push(`${key}: cash flows do not reconcile to cash.`);
      if(value(va,'Value added',1)!==value(va,'Total distribution',1)||value(va,'Distribution difference',1)!==0)errors.push(`${key}: value-added distribution does not reconcile.`);
      const equitySheet=p.sheets['Changes in Equity'],closingEquity=equitySheet?.rows?.find(r=>/^balance at (30|31) /i.test(String(r[0]||'')));
      if(closingEquity&&(c(closingEquity[1])+c(closingEquity[2])!==equity||c(closingEquity[3])!==equity))errors.push(`${key}: changes in equity do not reconcile to the financial position.`);
      for(const name of ['Profit or Loss','Financial Position','Cash Flows','Value Added'])for(const [label,d] of Object.entries(p.sheets[name].drilldowns||{})){if(d.statementAmount!==null&&Math.abs(Number(d.difference||0))>=.005)errors.push(`${key}: ${name} / ${label} drill-down does not reconcile.`);}
      const meta=p.meta;if(c(meta.revenue)!==revenue||c(meta.grossProfit)!==gross||c(meta.profitBeforeTax)!==pbt||c(meta.totalAssets)!==assets||c(meta.closingCash)!==cash)errors.push(`${key}: overview differs from the financial statements.`);
      const expenses=p.sheets['BI Expenses'];if(expenses){
        const net=new Map();for(const j of p.sheets['Journal Entries'].rows){const code=String(j[2]);if(Number(code)>=5000&&Number(code)<8000)net.set(code,(net.get(code)||0)+c(j[4])-c(j[5]));}
        const accounts=p.sheets['Chart of Accounts'].rows,items=expenses.rows.filter(r=>String(r[0]||'').trim().toLowerCase()!=='total expenses'),seen=new Set();
        for(const item of items){const name=String(item[0]||'').trim().toLowerCase(),a=accounts.find(x=>String(x[1]||'').trim().toLowerCase()===name);if(!a){errors.push(`${key}: expense analysis has an unmapped category.`);continue;}const code=String(a[0]);if(seen.has(code)||c(item[1])!==(net.get(code)||0))errors.push(`${key}: expense analysis has an incorrect account balance.`);seen.add(code);}
        const totalRow=row(expenses,'Total expenses');if(totalRow&&c(totalRow[1])!==-direct-operating-finance)errors.push(`${key}: expense-analysis total does not reconcile.`);
        const all=[...net].filter(([,amount])=>amount!==0).map(([code])=>code);if(all.every(code=>seen.has(code))&&items.reduce((sum,r)=>sum+c(r[1]),0)!==-direct-operating-finance)errors.push(`${key}: expense analysis does not match the profit-or-loss statement.`);
      }
      const payable=p.sheets.Payables;if(meta.monthName==='August'&&payable?.headers?.some(x=>String(x).toLowerCase()==='counterparty')){const related=payable.rows.filter(r=>/related.party/i.test(String(r[2]||''))).reduce((sum,r)=>sum+c(r[6]),0),balance=value(fp,'Due to director / related party');if(related!==balance)errors.push(`${key}: the related-party payables schedule does not match the financial position.`);}
    }catch(error){errors.push(`${key}: ${error.message}`);}
  }
  return {ok:errors.length===0,errors:[...new Set(errors)]};
}
