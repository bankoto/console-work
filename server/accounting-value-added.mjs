const cents=x=>Math.round((Number(x||0)+Number.EPSILON)*100);
const employee=new Set(['6010','6015','6020','6030']);
const norm=x=>String(x||'').trim().toLowerCase();
function tx(row,index,sign){return {rowId:index+1,journalEntry:row[0],date:row[1],accountCode:String(row[2]),accountName:row[3],debit:row[4]||null,credit:row[5]||null,narration:row[6],source:row[7],reference:row[8],statementEffect:sign*(cents(row[4])-cents(row[5]))/100};}

export function rebuildValueAdded(period) {
  const sheet=period.sheets['Value Added'];if(!sheet)return;
  const journal=period.sheets['Journal Entries'].rows, flows=journal.map((r,i)=>({r,i,n:Number(r[2]),code:String(r[2])}));
  const select=(fn,sign)=>flows.filter(x=>fn(x)&&cents(x.r[4])-cents(x.r[5])).map(x=>tx(x.r,x.i,sign));
  const income=select(x=>x.n>=4000&&x.n<5000,-1), bought=select(x=>x.n>=5000&&x.n<7000&&!employee.has(x.code),-1), employees=select(x=>employee.has(x.code),1), capital=select(x=>x.n>=7000,1), retained=select(x=>x.n>=4000,-1);
  const sum=items=>items.reduce((n,t)=>n+cents(t.statementEffect),0);
  const value=sum(income)+sum(bought), distributed=sum(employees)+sum(capital)+sum(retained);
  if(value!==distributed)throw new Error('Value-added distribution does not reconcile.');
  const specs={
    'revenue':[income,[]], 'less: bought-in materials and services':[bought,[]],
    'value added':[[...income,...bought],[]], 'employees':[employees,[]],
    'providers of capital':[capital,[]], 'retained in the business':[retained,[]],
    'total distribution':[[...income,...bought],[{label:'Employees',amount:sum(employees)/100},{label:'Providers of capital',amount:sum(capital)/100},{label:'Retained in the business',amount:sum(retained)/100}]],
  };
  for(const row of sheet.rows){const label=norm(row[0]);if(label==='government'){row[1]=0;row[2]=value?0:null;continue;}if(label==='distribution difference'){row[1]=0;row[2]=null;continue;}if(!specs[label])continue;
    const [transactions,bridge]=specs[label], total=sum(transactions);row[1]=total/100;if(['value added','employees','providers of capital','retained in the business','total distribution'].includes(label))row[2]=value?total/value:null;
    sheet.drilldowns??={};sheet.drilldowns[row[0]]={reportTitle:sheet.title,statementAmount:row[1],transactionTotal:row[1],difference:0,formula:'Signed journal movements from the accounting records.',bridge:bridge.length?bridge:[{label:row[0],amount:row[1]}],transactions};
  }
}
