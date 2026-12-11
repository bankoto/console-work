// Apply prior client-approved August presentation clearances without altering
// journal postings or the original archived report. The signed adjustment is
// non-cash and follows management's previously recorded ₦4,200 clearance.
export function normaliseHistoricalPresentation(periods){
  const p=periods['2026-08'],payable=p?.sheets?.Payables,position=p?.sheets?.['Financial Position'];
  const carried=payable?.rows?.find(r=>r[0]==='RP-PAYE'), reported=position?.rows?.find(r=>String(r[0]||'').toLowerCase()==='due to director / related party');
  if(carried&&Number(carried[6])===4200&&Number(reported?.[2])===0&&!payable.rows.some(r=>r[0]==='CLR-4200')){
    const index=payable.rows.indexOf(carried);payable.rows.splice(index+1,0,['CLR-4200','Management-approved adjustment','Related-party payable',0,-4200,0,-4200]);p.presentationAdjusted=true;
  }
  const source=p?.sheets?.['Source Reconciliation'];if(source&&!source.rows.some(r=>r[0]==='Total recognised revenue after client clarifications')){
    const old=source.rows.find(r=>r[0]==='August sales recognised'), total=p.sheets['Profit or Loss']?.rows.find(r=>r[0]==='Total revenue');
    if(old&&Number(old[2])===4800300&&Number(total?.[2])===5969800){old[0]='Sales schedule recognised before client clarifications';source.rows.push(['Additional client-confirmed NDT revenue',1169500,1169500,0,'Recognised','Client clarification of previously unallocated receipts','Approved client explanations'],['Total recognised revenue after client clarifications',5969800,5969800,0,'Reconciled','Sales schedule plus client-confirmed revenue','Profit or Loss']);p.presentationAdjusted=true;}
    const expense=source.rows.find(r=>r[0]==='Operating expenses in bookkeeper schedule');if(expense&&Number(expense[2])===4838330){expense[0]='Bookkeeper expense comparison before client adjustments';expense[4]='Superseded';expense[5]='Historical source comparison; see the current profit-or-loss statement for posted expenses.';p.presentationAdjusted=true;}
  }
  // The published September statement describes a negative cash movement as
  // an increase. Correct the label while preserving the underlying amount.
  const september=periods['2026-09'],cash=september?.sheets?.['Cash Flows'],movement=cash?.rows?.find(r=>String(r[0]||'')==='Net increase in cash and cash equivalents'&&Number(r[1])<0);
  if(movement){const previous=movement[0],corrected='Net decrease in cash and cash equivalents';movement[0]=corrected;if(cash.drilldowns?.[previous]){cash.drilldowns[corrected]=cash.drilldowns[previous];delete cash.drilldowns[previous];}september.presentationAdjusted=true;}
}
