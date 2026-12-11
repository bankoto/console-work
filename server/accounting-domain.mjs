import { createHash } from 'node:crypto';
import { canAccess, HttpError } from './access.mjs';

const BANK_CODES = new Set(['1010', '1020', '1030']);
// These accounts need dedicated asset, inventory, debt or capital schedules.
// A classification alone cannot safely create those underlying records.
const SCHEDULED_CODES = new Set(['1210','1510','1520','2510','3010','3020','3030']);
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const round = n => Math.round((Number(n) + Number.EPSILON) * 100);
const safeAmount = n => { const value = Number(n),cents=Math.round(value*100); if (!Number.isFinite(value) || value <= 0 || !Number.isSafeInteger(cents) || Math.abs(value * 100 - cents) > 0.000001) throw new HttpError(400, 'Enter a positive amount with no more than two decimal places.'); return cents; };
const dateText = value => String(value || '').slice(0, 10);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function canProposeCorrection(user, member, assignments, clientId) {
  if (clientId !== 'mtt' || !canAccess(user, assignments, clientId, 'accounting')) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'client' || !['employee', 'consultant'].includes(member?.kind)) return false;
  return member?.is_manager === true || (member?.specialty === 'Accountant' && assignments.some(a => a.clientId === clientId && a.moduleId === 'accounting' && a.direct === true));
}

export function canApproveCorrection(user, member, assignments, clientId) {
  if (clientId !== 'mtt' || !canAccess(user, assignments, clientId, 'accounting')) return false;
  return user.role === 'admin' || (user.role !== 'client' && ['employee', 'consultant'].includes(member?.kind) && member?.is_manager === true);
}

export function journalCandidates(periods, period, query = '') {
  if (!PERIOD.test(period || '') || !Object.hasOwn(periods, period)) throw new HttpError(400, 'Select an available accounting month.');
  if (typeof query !== 'string' || query.length > 200) throw new HttpError(400, 'Enter a shorter transaction search.');
  const q = query.trim().toLowerCase();
  return (periods[period].sheets['Journal Entries']?.rows || []).flatMap((row, index) => {
    const code = String(row[2] || ''), debit = round(row[4] || 0), credit = round(row[5] || 0);
    if (BANK_CODES.has(code) || SCHEDULED_CODES.has(code) || !/^\d{4}$/.test(code) || /opening balance/i.test(String(row[8] || '')) || /^(approved accounting correction|prior-period approved correction)$/i.test(String(row[7] || '')) || (!!debit === !!credit)) return [];
    if (q && !row.some(value => String(value ?? '').toLowerCase().includes(q))) return [];
    return [{ key: hash([period,index,...row]), index, period, journalEntry: String(row[0]), date: dateText(row[1]), accountCode: code, accountName: String(row[3] || ''), debit: debit / 100, credit: credit / 100, narration: String(row[6] || ''), source: String(row[7] || ''), reference: String(row[8] || '') }];
  });
}

export function correctionAccounts(periodData) {
  return (periodData.sheets['Chart of Accounts']?.rows || []).flatMap(row => {
    const code = String(row[0] || ''), name = String(row[1] || '');
    return /^\d{4}$/.test(code) && !BANK_CODES.has(code) && !SCHEDULED_CODES.has(code) && !/\binactive\b/i.test(name) ? [{ code, name, class: String(row[2] || '') }] : [];
  });
}

export function validateCorrection(periods, input, priorActions = []) {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'Enter the correction details.');
  const sourcePeriod = input.sourcePeriod, effectivePeriod = input.effectivePeriod;
  if (!PERIOD.test(sourcePeriod || '') || !Object.hasOwn(periods, sourcePeriod) || !PERIOD.test(effectivePeriod || '') || !Object.hasOwn(periods, effectivePeriod) || effectivePeriod < sourcePeriod) throw new HttpError(400, 'Select an available effective month on or after the transaction month.');
  if (typeof input.sourceKey !== 'string' || !/^[a-f0-9]{64}$/.test(input.sourceKey)) throw new HttpError(400, 'Select an existing journal transaction.');
  const candidate = journalCandidates(periods, sourcePeriod).find(x => x.key === input.sourceKey);
  if (!candidate) throw new HttpError(409, 'The selected transaction has changed. Select it again.');
  const reason = String(input.reason || '').trim();
  if (reason.length < 10 || reason.length > 3000) throw new HttpError(400, 'Explain the reason for the correction in 10 to 3,000 characters.');
  const narration = String(input.narration || '').trim();
  if (narration.length > 500) throw new HttpError(400, 'The corrected description must be 500 characters or fewer.');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(reason+narration)) throw new HttpError(400, 'Remove unsupported control characters from the description and reason.');
  const actionType=input.actionType||'reclassify';if(!['reclassify','description'].includes(actionType))throw new HttpError(400,'Select a valid correction type.');
  if(actionType==='description'){
    if(narration.length<3||narration===candidate.narration)throw new HttpError(400,'Enter a corrected transaction description that differs from the original.');
    if(effectivePeriod!==sourcePeriod)throw new HttpError(400,'A description correction belongs to the original transaction month.');
    const effectiveDate=String(input.effectiveDate||candidate.date);if(!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)||effectiveDate.slice(0,7)!==effectivePeriod||Number.isNaN(Date.parse(effectiveDate))||new Date(`${effectiveDate}T00:00:00Z`).toISOString().slice(0,10)!==effectiveDate||effectiveDate<candidate.date)throw new HttpError(400,'Choose a valid correction date on or after the original transaction.');
    return {actionType,sourcePeriod,effectivePeriod,effectiveDate,sourceKey:candidate.key,source:candidate,reason,narration,splits:[],amount:0,forecastTreatment:'unchanged'};
  }
  if (!Array.isArray(input.splits) || input.splits.length < 1 || input.splits.length > 10) throw new HttpError(400, 'Choose one to ten destination accounts.');
  const accounts = new Map(correctionAccounts(periods[effectivePeriod]).map(a => [a.code, a]));
  const usedCodes = new Set();
  const splits = input.splits.map(item => {
    const code = String(item.accountCode || '');
    if (!accounts.has(code) || code === candidate.accountCode || usedCodes.has(code)) throw new HttpError(400, 'Choose different active destination accounts, without duplicates.');
    usedCodes.add(code); const cents = safeAmount(item.amount);
    return { accountCode: code, accountName: accounts.get(code).name, amount: cents / 100 };
  });
  const amount = splits.reduce((n, x) => n + round(x.amount), 0);
  const already = priorActions.filter(x => x.sourceKey === candidate.key && ['approved', 'processing', 'published'].includes(x.status)).reduce((n, x) => n + (x.splits || []).reduce((v, a) => v + round(a.amount), 0), 0);
  const original = round(candidate.debit || candidate.credit);
  if (amount + already > original) throw new HttpError(409, 'The proposed amount exceeds the portion of this transaction still available for reclassification.');
  const defaultDate = effectivePeriod === sourcePeriod ? candidate.date : `${effectivePeriod}-01`;
  const effectiveDate = String(input.effectiveDate || defaultDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || effectiveDate.slice(0, 7) !== effectivePeriod || Number.isNaN(Date.parse(effectiveDate)) || new Date(`${effectiveDate}T00:00:00Z`).toISOString().slice(0, 10) !== effectiveDate) throw new HttpError(400, 'Choose a valid correction date in the effective month.');
  if (effectiveDate < candidate.date) throw new HttpError(400, 'The correction date cannot precede the original transaction.');
  const sourceSign = candidate.debit > 0 ? 1 : -1;
  const op = code => Number(code)>=6000 && Number(code)<7000;
  const operatingChange = (op(candidate.accountCode) ? -sourceSign * amount : 0) + splits.reduce((n,s)=>n+(op(s.accountCode)?sourceSign*round(s.amount):0),0);
  const forecastTreatment = input.forecastTreatment || '';
  if (operatingChange && !['recurring','one_off'].includes(forecastTreatment)) throw new HttpError(400, 'Choose whether the operating-expense change is recurring or one-off for forecasting.');
  return { actionType, sourcePeriod, effectivePeriod, effectiveDate, sourceKey: candidate.key, source: candidate, reason, narration, splits, amount: amount / 100, forecastTreatment: operatingChange ? forecastTreatment : 'unchanged' };
}

export function adjustmentLines(correction, reference) {
  if(correction.actionType==='description')return [];
  const sourceDebit = correction.source.debit > 0;
  const desc = correction.narration || `Approved reclassification: ${correction.source.narration}`;
  const line = (code, name, debit, credit) => ({ accountCode: code, accountName: name, debit: debit || 0, credit: credit || 0, narration: desc, source: 'Approved accounting correction', reference });
  const lines = [line(correction.source.accountCode, correction.source.accountName, sourceDebit ? 0 : correction.amount, sourceDebit ? correction.amount : 0)];
  for (const split of correction.splits) lines.push(line(split.accountCode, split.accountName, sourceDebit ? split.amount : 0, sourceDebit ? 0 : split.amount));
  const net = lines.reduce((n, row) => n + round(row.debit) - round(row.credit), 0);
  if (net !== 0) throw new Error('Correction journal is not balanced.');
  return lines;
}

function statementAmount(period, sheet, label, index = 2) {
  const row = period.sheets[sheet]?.rows?.find(r => String(r[0] || '').trim().toLowerCase() === label.toLowerCase());
  if (!row || !Number.isFinite(Number(row[index]))) throw new Error(`Baseline is missing ${sheet}: ${label}.`);
  return round(row[index]);
}

export function checkBaseline(periods) {
  let prior = null;
  const errors = [];
  for (const [period, data] of Object.entries(periods).sort(([a],[b])=>a.localeCompare(b))) {
    const rows = data.sheets['Journal Entries']?.rows || [], ending = {}, opening = {};
    let debit = 0, credit = 0;
    for (const row of rows) {
      const code = String(row[2] || ''), d = round(row[4] || 0), c = round(row[5] || 0);
      debit += d; credit += c; ending[code] = (ending[code] || 0) + d - c;
      if (/opening balance/i.test(String(row[8] || ''))) opening[code] = (opening[code] || 0) + d - c;
    }
    if (debit !== credit) errors.push(`${period}: journal is not balanced.`);
    if (prior) for (const code of new Set([...Object.keys(prior), ...Object.keys(opening)])) {
      if (Number(code) < 4000 && (prior[code] || 0) !== (opening[code] || 0)) errors.push(`${period}: opening account ${code} does not match the preceding close.`);
    }
    const result = Object.entries(ending).filter(([code])=>Number(code)>=4000).reduce((n,[,amount])=>n+amount,0);
    prior = { ...ending, '3030': (ending['3030'] || 0) + result };
    try {
      const assets=statementAmount(data,'Financial Position','Total assets'), le=statementAmount(data,'Financial Position','Total liabilities and equity');
      if (assets !== le) errors.push(`${period}: financial position does not balance.`);
      const cash=data.sheets['Cash Flows']?.rows || [], diff=cash.find(r=>/cash flow reconciliation difference/i.test(String(r[0] || '')));
      if (!diff || round(diff[1] || 0) !== 0) errors.push(`${period}: cash-flow control is not zero.`);
    } catch(error) { errors.push(`${period}: ${error.message}`); }
  }
  return { ok: errors.length === 0, errors };
}

export function previewCorrection(periods, correction) {
  const lines=adjustmentLines(correction,'Preview');
  const debitDelta=code=>lines.filter(r=>String(r.accountCode).startsWith(code)).reduce((n,r)=>n+round(r.debit)-round(r.credit),0);
  const creditDelta=code=>-debitDelta(code);
  const revenue=creditDelta('4'), direct=creditDelta('5'), operating=creditDelta('6'), finance=creditDelta('7');
  const result=revenue+direct+operating+finance;
  const asset=debitDelta('1'), liability=creditDelta('2'), equity=creditDelta('3')+result;
  if (asset !== liability + equity) throw new Error('Correction does not preserve the accounting equation.');
  const affected=Object.entries(periods).filter(([key])=>key>=correction.effectivePeriod).sort(([a],[b])=>a.localeCompare(b)).map(([key,data])=>{
    const inMonth=key===correction.effectivePeriod;
    const oldRevenue=statementAmount(data,'Profit or Loss','Total revenue'), oldGross=statementAmount(data,'Profit or Loss','Gross profit'), oldPbt=statementAmount(data,'Profit or Loss','Profit / (loss) before income tax');
    const oldAssets=statementAmount(data,'Financial Position','Total assets'), oldLiabilities=statementAmount(data,'Financial Position','Total liabilities'), oldEquity=statementAmount(data,'Financial Position','Total equity');
    const oldCash=statementAmount(data,'Financial Position','Cash and bank balances');
    const measure=(before,change)=>({before:before/100,change:change/100,after:(before+change)/100});
    return {period:key,revenue:measure(oldRevenue,inMonth?revenue:0),grossProfit:measure(oldGross,inMonth?revenue+direct:0),profitBeforeTax:measure(oldPbt,inMonth?result:0),assets:measure(oldAssets,asset),liabilities:measure(oldLiabilities,liability),equity:measure(oldEquity,equity),cash:measure(oldCash,0)};
  });
  return {journal:lines,affected,balanced:true,...(correction.actionType==='description'?{memo:{original:correction.source.narration,corrected:correction.narration}}:{})};
}
