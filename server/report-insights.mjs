import { canAccess, HttpError } from './access.mjs';

export const insightSheets = new Set(['Financial Position', 'Profit or Loss', 'Cash Flows']);
const positionCodes = {
  'cash and bank balances': ['1010','1020'], 'trade receivables': ['1110'],
  'due from director / related party': ['1120'], 'payroll settlement receivable': ['1130'],
  'inter-account transfer clearing': ['1150'], 'suspense - unclassified cash movements': ['1190'],
  'paye tax payable': ['2110'], 'payroll payable': ['2130'],
  'due to director / related party': ['2190'], 'unallocated receipts / customer advances': ['2200'],
  'sales receipt variance': ['2210'], 'opay transfer clearing': ['2220'], 'issued ordinary share capital': ['3010'],
};
const expenseCodes = {
  'ndt testing services': '4010', 'pit and other services': '4020', 'direct project and regulatory fees': '5010',
  'salaries, wages and stipends': '6010', 'additional employee-related payment': '6015', 'staff pension cost': '6020',
  'staff welfare and training': '6030', 'data, internet, utilities, phone and airtime': '6040', 'fuel and diesel': '6050',
  'transport, security and logistics': '6060', 'marketing and advertising': '6070',
  'professional, legal and indemnity fees': '6080', 'bank and payment processing charges': '6090',
  'repairs and maintenance': '6100', 'office furniture and supplies expense': '6130',
  'waste, cleaning and sanitation': '6140', 'compliance and non-deductible costs': '6180',
  'general running costs': '6190', 'miscellaneous expense': '6990', 'finance costs': '7010',
};
const cashCodes = {
  'unallocated receipts / customer advances': ['2200','credit'],
  'refunds and other unclassified receipts': ['1190','credit'],
  'approved-payroll bank payments': ['2130','debit'], 'payroll payments': ['2130','debit'],
  'additional employee-related payment': ['6015','debit'], 'additional employee-related payments': ['6015','debit'],
  'paye remittances paid': ['2110','debit'], 'paye funding paid through related party': ['2190','debit'],
  'unclassified payments': ['1190','debit'], 'finance costs paid': ['7010','debit'],
  'advances to director / related party': ['1120','debit'],
  'net inter-account transfer clearing movement': ['1150',null],
  'transfers from company-controlled opay': ['2220','credit'],
  'related-party funding received': ['2190','credit'], 'related-party funding repaid': ['2190','debit'],
  'payroll-settlement recovery': ['1130','credit'], 'prior-payroll settlement payments': ['1130','debit'],
};
const meaning = {
  'cash and bank balances':'Money recorded in the current bank and savings accounts at the reporting date.',
  'trade receivables':'Recorded customer amounts outstanding from recognised sales.',
  'due from director / related party':'Amounts recorded as advances to or receivable from a director or related party.',
  'payroll settlement receivable':'Cumulative differences posted between payroll obligations, employee payments and any recorded recoveries.',
  'inter-account transfer clearing':'Transfers recorded in the accounts that await counter-account evidence or allocation.',
  'suspense - unclassified cash movements':'Cash movements temporarily held while their purpose or classification is established.',
  'paye tax payable':'Payroll tax accrued and unpaid at the reporting date, after recorded remittances.',
  'payroll payable':'Approved net employee payroll accrued and unpaid at the reporting date, after recorded payments and adjustments.',
  'due to director / related party':'Amounts recorded as payable to a director or related party, after recorded settlements.',
  'unallocated receipts / customer advances':'Receipts held outside recognised revenue until their accounting purpose is established.',
  'sales receipt variance':'Recorded differences between allocated sales and bank receipts, pending customer-level reconciliation.',
  'opay transfer clearing':'The recorded balance of transfers through the company-controlled OPay clearing account.',
  'issued ordinary share capital':'Ordinary share capital recorded in the accounts from management information.',
  'retained earnings / (accumulated deficit)':'Prior accumulated results plus the current month’s result and any recorded approved adjustments.',
  'total assets':'The sum of the reported closing asset lines.',
  'total liabilities':'The sum of the reported closing liability lines.',
  'total equity':'Share capital plus accumulated results and other recorded equity.',
  'total liabilities and equity':'The sum of the reported liabilities and equity; it is compared with total assets.',
  'statement of financial position difference':'A control comparing total assets with total liabilities and equity.',
  'ndt testing services':'Service income recorded in the NDT revenue account for the month.',
  'pit and other services':'Service income recorded in the PIT and other-services revenue account for the month.',
  'total revenue':'The sum of recognised NDT and other service income for the month.',
  'direct project and regulatory fees':'Costs classified in the direct service-cost account, including project and regulatory payments where recorded.',
  'gross profit':'Recognised revenue less the recorded direct costs of delivering services.',
  'salaries, wages and stipends':'Gross employee payroll expense recorded for the period, rather than just cash paid.',
  'additional employee-related payment':'Employee-related payments recorded separately from the approved gross payroll.',
  'staff pension cost':'Employer pension expense recorded for the month.',
  'staff welfare and training':'Costs recorded for staff welfare or training.',
  'data, internet, utilities, phone and airtime':'Costs recorded together in account 6040 for data, communications and utilities.',
  'fuel and diesel':'Costs recorded for fuel and diesel.',
  'transport, security and logistics':'Costs recorded for transport, security and logistical services.',
  'marketing and advertising':'Costs recorded for marketing and advertising.',
  'professional, legal and indemnity fees':'Costs recorded for professional, legal and indemnity services.',
  'bank and payment processing charges':'Bank charges and payment-processing fees recorded as expenses.',
  'repairs and maintenance':'Costs classified as repairs and maintenance.',
  'office furniture and supplies expense':'Furniture and office supplies recorded as expenses.',
  'waste, cleaning and sanitation':'Costs recorded for waste, cleaning and sanitation.',
  'compliance and non-deductible costs':'Payments classified in the compliance and non-deductible-cost account; the final tax treatment requires assessment.',
  'general running costs':'Payments classified as general running costs in the accounts.',
  'miscellaneous expense':'Costs recorded in the miscellaneous-expense account.',
  'total operating expenses':'The sum of the recorded operating-expense lines, excluding direct service and finance costs.',
  'operating profit / (loss)':'Gross profit less recorded operating expenses.',
  'finance costs':'Finance costs recorded for the period.',
  'profit / (loss) before income tax':'Operating profit or loss less recorded finance costs.',
  'income tax expense':'The income-tax charge recorded for the month, if any.',
  'profit / (loss) for the month':'Profit or loss before income tax less any recorded income-tax expense.',
  'other comprehensive income':'Other comprehensive income recorded for the month, if any.',
  'total comprehensive income':'The month’s profit or loss plus any recorded other comprehensive income.',
  'receipts matched to recognised sales':'Cash receipts allocated in the accounts to sales, including any differences recorded with those receipts.',
  'payroll payments':'Cash paid to employees for payroll, including prior-period payments where recorded.',
  'approved-payroll bank payments':'Cash payments classified against employee payroll obligations.',
  'additional employee-related payments':'Employee-related cash payments recorded separately from approved net payroll.',
  'additional employee-related payment':'Employee-related cash payments recorded separately from approved net payroll.',
  'payroll-settlement recovery':'A cash receipt recorded as reducing the payroll-settlement receivable.',
  'prior-payroll settlement payments':'Cash payments recorded against a prior payroll-settlement balance.',
  'direct and operating payments':'Cash paid for recorded direct and operating costs, including bank charges within the cash-flow mapping.',
  'paye remittances paid':'Cash payments recorded against PAYE obligations.',
  'paye funding paid through related party':'Cash recorded as PAYE funding through a related-party account.',
  'unclassified payments':'Cash payments held in suspense pending classification.',
  'finance costs paid':'Cash paid for finance costs.',
  'advances to director / related party':'Cash advances recorded as due from a director or related party.',
  'related-party funding received':'Cash received and classified as related-party funding.',
  'related-party funding repaid':'Cash payments classified as repayment of related-party funding.',
  'net cash from operating activities':'The net of the cash receipts and payments classified as operating activities.',
  'net cash used in investing activities':'The net cash movement classified as investing activities.',
  'net cash from financing activities':'The net cash movement classified as financing activities.',
  'net increase in cash and cash equivalents':'The combined operating, investing and other reported cash-flow movements.',
  'cash flow reconciliation difference':'A control comparing closing cash with opening cash plus the net cash movement.',
};
const key = value => String(value ?? '').trim().toLowerCase();
const round = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const sum = (items, fn) => round(items.reduce((total, item) => total + fn(item), 0));
const monetary = value => `₦${Math.abs(value).toLocaleString('en-NG', {minimumFractionDigits:2,maximumFractionDigits:2})}`;
const signed = value => value < 0 ? `(${monetary(value)})` : monetary(value);
const isHeading = label => /^[A-Z][A-Z /&-]+$/.test(label);
const isOpening = item => /opening balance/i.test(String(item.reference || ''));

export function canViewReportInsights(user, member, assignments, clientId) {
  if (clientId !== 'mtt' || !canAccess(user, assignments, clientId, 'accounting')) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'client') return false;
  if (!['employee','consultant'].includes(member?.kind)) return false;
  if (member?.is_manager === true) return true;
  return member?.specialty === 'Accountant' && assignments.some(a => a.clientId === clientId && a.moduleId === 'accounting' && a.direct === true);
}

function journalItems(period, codes, basis, cashOnly = false, direction = null) {
  const rows = period.sheets['Journal Entries']?.rows || [];
  const cashEntries = new Set(rows.filter(r => ['1010','1020'].includes(String(r[2])) && !/opening balance/i.test(String(r[8] || ''))).map(r => r[0]));
  return rows.flatMap((r, index) => {
    if (!codes.includes(String(r[2])) || (cashOnly && !cashEntries.has(r[0]))) return [];
    const debit = Number(r[4] || 0), credit = Number(r[5] || 0);
    if ((direction === 'debit' && !debit) || (direction === 'credit' && !credit)) return [];
    const effect = round(basis === 'debit' ? debit - credit : credit - debit);
    if (!effect) return [];
    return [{ rowId:index+1, journalEntry:r[0], date:r[1], accountCode:String(r[2]), accountName:r[3], debit:debit||null, credit:credit||null, narration:r[6], source:r[7], reference:r[8], statementEffect:effect }];
  });
}

function augmentLine(period, sheet, row) {
  const label = String(row[0] || ''), normalized = key(label), index = sheet === 'Cash Flows' ? 1 : 2;
  const amount = typeof row[index] === 'number' ? round(row[index]) : null;
  if (!label || isHeading(label)) return;
  const data = period.sheets[sheet];
  data.drilldowns ??= {};
  if (data.drilldowns[label]) return;
  let transactions = [], formula = 'No mapped journal movements are available for this line.', bridge = [];
  if (sheet === 'Financial Position' && positionCodes[normalized]) {
    const codes = positionCodes[normalized], credit = Number(codes[0]) >= 2000;
    transactions = journalItems(period, codes, credit ? 'credit' : 'debit');
    formula = 'Opening balance plus signed journal movements on the selected account.';
  } else if (sheet === 'Profit or Loss' && expenseCodes[normalized]) {
    transactions = journalItems(period, [expenseCodes[normalized]], 'credit');
    formula = 'Credits less debits on the selected income or expense account.';
  } else if (sheet === 'Cash Flows' && cashCodes[normalized]) {
    const [code, direction] = cashCodes[normalized];
    transactions = journalItems(period, [code], 'credit', true, direction);
    formula = 'Classified cash-counterpart journal movements for this line.';
  }
  if (normalized === 'statement of financial position difference') {
    const totals = Object.fromEntries(data.rows.map(r => [r[0], r[2]]));
    bridge = [{label:'Total assets', amount:totals['Total assets'] || 0}, {label:'Less total liabilities and equity', amount:-(totals['Total liabilities and equity'] || 0)}];
    formula = 'Total assets less total liabilities and equity.';
  } else if (normalized === 'cash flow reconciliation difference') {
    const rows = data.rows, opening = rows.find(r => /^Cash and cash equivalents at 1 /i.test(r[0])), closing = rows.find(r => /^Cash and cash equivalents at (30|31) /i.test(r[0])), movement = rows.find(r => /^Net (increase|decrease) in cash and cash equivalents$/i.test(r[0]));
    if (opening && closing && movement) bridge = [{label:'Closing cash',amount:closing[1] || 0},{label:'Less opening cash',amount:-(opening[1] || 0)},{label:'Less net movement',amount:-(movement[1] || 0)}];
    formula = 'Closing cash less opening cash and net cash movement.';
  }
  const total = sum(transactions, t => t.statementEffect);
  const bridgeTotal = sum(bridge, b => b.amount);
  if (bridge.length && !transactions.length && Math.abs(bridgeTotal - (amount ?? 0)) >= .005) bridge = [];
  data.drilldowns[label] = {
    reportTitle:data.title, statementAmount:amount, missingAmount:amount === null,
    transactionTotal:total, difference:round((amount ?? 0) - total), formula,
    bridge, transactions, generated:true,
  };
}

// Add drill-downs without modifying any reported amounts or existing journal entries.
export function augmentReport(periods) {
  for (const period of Object.values(periods)) for (const sheet of insightSheets) {
    if (!period.sheets[sheet]) continue;
    for (const row of period.sheets[sheet].rows || []) augmentLine(period, sheet, row);
  }
  return periods;
}

function warningText(period, sheet, label, tx, amount, revised = false) {
  const normalized = key(label), notices = [];
  const has = code => tx.some(item => item.accountCode === code);
  if (has('1020')) notices.push('The ₦100,000 savings balance is carried forward; a savings-account statement was not supplied for confirmation.');
  if (has('1150')) notices.push('Inter-account clearing remains subject to counter-account support and allocation.');
  if (has('1190')) notices.push('Suspense items are recorded without a confirmed purpose; obtain supporting explanations before reclassification.');
  if (has('1130')) notices.push('The payroll-settlement receivable represents recorded differences, not a confirmed amount recoverable from any individual. Reconcile employee-level payments and approvals.');
  if (has('1120')) notices.push('Confirm the related-party receivable, its underlying support and recovery.');
  if (has('2210')) notices.push('Receipt differences require customer-level allocation; a difference is not automatically additional revenue.');
  if (has('3010')) notices.push('Share capital is based on management information and does not imply a cash receipt during this month.');
  if (period === '2026-11' && !revised) {
    if (sheet === 'Profit or Loss' || (sheet === 'Cash Flows' && /operating|direct|payment/i.test(label))) notices.push('The supplied November expense pages were blank; classifications use available bank narrations, payroll and PAYE records and require supporting invoices where necessary.');
    if (/revenue|sales|receipt variance|total assets|total liabilities|operating activities|net increase|cash equivalents|cash and bank/i.test(label)) notices.push('The existing November allocation links a ₦199,900 bank receipt dated 2 November to a ₦99,850 sale dated 19 November, with ₦100,050 in receipt variance. The match and allocation require confirmation.');
    if (has('2190') || /related.party funding|financing activities/i.test(label)) notices.push('The November receipt was described as a loan in the bookkeeper schedule. The ₦330,000 payment narration combines “loan refund and report fee”; the counterparty, funding terms and repayment split require confirmation.');
    if (has('1130')) notices.push('November payroll-settlement receivable: opening ₦248,600 + ₦36,500 difference on October payroll paid in November + ₦126,500 difference on November payroll = ₦411,600. The differences need employee-level reconciliation.');
    if (sheet === 'Financial Position' && normalized === 'payroll payable') notices.push('The recorded payroll liability is: opening ₦713,500 + November net payroll ₦1,793,500 − payroll payments ₦2,670,000 + reclassification adjustments ₦163,000 = ₦0. Reconcile the adjustments and payments by employee.');
    if (sheet === 'Financial Position' && normalized === 'paye tax payable') notices.push('Opening PAYE ₦176,500 plus November PAYE accrual ₦176,500 less recorded PAYE payments ₦353,000 leaves ₦0. The November PAYE receipt is dated 1 December; retain it with the bank payment evidence.');
    if (sheet === 'Financial Position' && normalized === 'suspense - unclassified cash movements') notices.push('Opening suspense ₦50,000 plus 14 November beneficiary-only payments totalling ₦569,650 equals ₦619,650. The payments need a documented purpose and approval.');
    if (sheet === 'Profit or Loss' && /^(total revenue|ndt testing services|pit and other services)$/i.test(label)) notices.push('The November sales schedule totals ₦9,068,600. The accounts exclude a ₦124,000 brought-forward line and a ₦599,850 line described as a loan, leaving ₦8,344,750 recorded as current-month revenue.');
    if (has('2190') || /related.party funding|financing activities/i.test(label)) notices.push('The November bank receipt was ₦599,900, of which ₦599,850 was posted as funding and ₦50 to receipt variance. The recorded ₦330,000 repayment leaves a ₦269,850 payable; the cash-flow funding movement is ₦269,900.');
  }
  if (period === '2026-11' && revised) {
    if (/revenue|sales|receipt variance|total assets|total liabilities|operating activities|net increase|cash equivalents|cash and bank/i.test(label)) notices.push('The original November allocation linked a ₦199,900 bank receipt dated 2 November to a ₦99,850 sale dated 19 November, with ₦100,050 recorded in receipt variance. Review that match alongside any subsequent corrections.');
    if (has('2190') || /related.party funding|financing activities/i.test(label)) notices.push('The original November receipt was described as a loan. The ₦330,000 payment narration combines loan refund and report fee; review the counterparty, terms and allocation alongside any subsequent corrections.');
  }
  if (revised && tx.some(item => /approved (accounting )?correction/i.test(String(item.source || '')))) notices.push('This line includes an approved correcting journal. Review the linked journal and evidence for the reason and original classification.');
  if (normalized === 'income tax expense' && (amount === null || amount === 0)) notices.push('No monthly income-tax expense was recorded in these management accounts. This is not confirmation that the annual tax liability is zero.');
  if (!tx.length && /suspense|receivable|variance|clearing/.test(normalized)) notices.push('The absence of mapped entries in this view does not confirm that supporting documents or reconciliations exist.');
  return [...new Set(notices)];
}

export function makeInsight(metadata, periodKey, sheet, label) {
  if (!/^\d{4}-\d{2}$/.test(String(periodKey || '')) || !insightSheets.has(sheet) || typeof label !== 'string' || !label || label.length > 300 || !Object.hasOwn(metadata.periods, periodKey)) throw new HttpError(404, 'Report line not found.');
  const period = metadata.periods[periodKey], report = period.sheets[sheet];
  if (!report || !Object.hasOwn(report.drilldowns || {}, label)) throw new HttpError(404, 'Report line not found.');
  const detail = report.drilldowns[label], tx = detail.transactions || [], amount = typeof detail.statementAmount === 'number' ? round(detail.statementAmount) : null;
  const groups = new Map();
  for (const t of tx) {
    const k = `${t.accountCode}|${t.accountName}`;
    groups.set(k, round((groups.get(k) || 0) + Number(t.statementEffect || 0)));
  }
  const accounts = [...groups].map(([k, amount]) => {const [code, ...name] = k.split('|'); return {code, name:name.join('|'), amount};}).sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount));
  const sources = [...new Set(tx.map(t => String(t.source || '').trim()).filter(Boolean))];
  const opening = sum(tx.filter(isOpening), t=>Number(t.statementEffect || 0));
  const movements = sum(tx.filter(t=>!isOpening(t)), t=>Number(t.statementEffect || 0));
  const total = sum(tx, t=>Number(t.statementEffect || 0));
  const difference = amount === null ? null : round(amount - total);
  const basis = meaning[key(label)] || (sheet === 'Financial Position' ? 'A closing position at the reporting date.' : sheet === 'Profit or Loss' ? 'An income, expense or result for the selected month.' : 'A cash receipt, payment or cash-flow total for the selected month.');
  let status;
  if (amount === null) status = 'The statement shows a dash or blank; no amount was recorded on this line. This is not proof that an obligation or activity does not exist.';
  else if (Math.abs(difference) >= .005) status = `The reported amount is ${signed(amount)}; the mapped journal movements total ${signed(total)}. The difference requires review.`;
  else if (amount === 0 && tx.length) status = 'The reported balance is zero; the supporting journal movements net to zero.';
  else if (amount === 0) status = 'The reported amount is zero. No supporting transactions are listed for this line in the current mapping.';
  else status = `The reported amount is ${signed(amount)}.`;
  const rows = period.sheets[sheet].rows || [], row = rows.find(r => r[0] === label), description = sheet === 'Financial Position' ? row?.[3] : sheet === 'Cash Flows' ? row?.[2] : null;
  const notices = warningText(periodKey, sheet, label, tx, amount, Boolean(period.accountingCorrectionImpact));
  if (amount !== null && Math.abs(difference) >= .005 && !detail.bridge?.length) notices.push(`The listed journal movements differ from the statement by ${signed(difference)}. Review the mapping; this explanation does not change the accounts.`);
  if (amount === null && tx.length) notices.push('Transactions exist despite the blank statement amount; review the statement presentation.');
  const bankPages = new Map();
  for (const [name, bank] of Object.entries(period.sheets)) {
    if (!/^Bank (Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/.test(name)) continue;
    const ref = bank.headers?.findIndex(h=>/reference/i.test(String(h))), page = bank.headers?.findIndex(h=>/^page$/i.test(String(h)));
    if (ref < 0 || page < 0) continue;
    for (const r of bank.rows || []) if (r[ref]) bankPages.set(String(r[ref]), {bank:name,page:r[page]});
  }
  const drivers = [...tx].sort((a,b)=>Math.abs(b.statementEffect)-Math.abs(a.statementEffect)).slice(0,5).map(t=>({date:t.date, journalEntry:t.journalEntry, accountCode:t.accountCode, narration:t.narration, source:t.source, reference:t.reference, bankEvidence:bankPages.get(String(t.reference || '')) || null, amount:round(t.statementEffect)}));
  let bridge = (detail.bridge || []).map(b => ({label:b.label, amount:round(b.amount)}));
  if (sheet === 'Financial Position') {
    const section = { 'Total assets':'ASSETS', 'Total liabilities':'LIABILITIES', 'Total equity':'EQUITY' }[label];
    if (section) {
      const start = rows.findIndex(r => r[0] === section), end = rows.findIndex((r,i) => i > start && r[0] === label);
      if (start >= 0 && end > start) bridge = rows.slice(start+1,end).filter(r=>typeof r[2]==='number' && r[2]!==0).map(r=>({label:r[0],amount:round(r[2])}));
    } else if (label === 'Total liabilities and equity') {
      bridge = ['Total liabilities','Total equity'].map(name=>({label:name,amount:round(rows.find(r=>r[0]===name)?.[2] || 0)}));
    }
  }
  if (bridge.length && amount !== null && Math.abs(sum(bridge,b=>b.amount)-amount) >= .005) notices.push('The calculation bridge does not fully reconcile to this line. Review its component mapping.');
  return { period:periodKey, sheet, label, amount, basis, status, description:description || '', formula:detail.formula || '', bridge, opening:sheet === 'Financial Position' && tx.length ? opening : null, movements:sheet === 'Financial Position' && tx.length ? movements : null, transactionTotal:total, difference, journalLines:tx.length, journalEntries:new Set(tx.map(t=>t.journalEntry)).size, accounts, sources, drivers, notices };
}
