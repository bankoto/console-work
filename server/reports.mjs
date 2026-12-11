import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { HttpError } from './access.mjs';
import { augmentReport } from './report-insights.mjs';
import { clientPeriods } from './report-client.mjs';

const reportFile = 'report-admin-v13-20261204.enc';
const context = 'MTT-Aug-Nov-2026-report-admin-v13';
export const reportVersion = 'mtt-admin-v13-20261204';
let reportMetadata;
export async function getReportMetadata(sealedKey) {
  if (!reportMetadata) {
    const html = (await decryptAsset(reportFile, context, unsealKey(sealedKey))).toString('utf8');
    const data = html.match(/<script id="period-data" type="application\/json">([\s\S]*?)<\/script>/);
    if (!data) throw new Error('Report context unavailable');
    reportMetadata = { version: reportVersion, periods: augmentReport(JSON.parse(data[1])) };
  }
  return reportMetadata;
}
export async function getReportTemplate(sealedKey) {
  return (await decryptAsset(reportFile, context, unsealKey(sealedKey))).toString('utf8');
}
export const downloads = {
  'MTT_Innovations_August_2026_Management_Report.pdf': ['august-management-report-v10-20261010.pdf.enc','MTT-Aug-2026-management-report-pdf-admin-v10','application/pdf'],
  'MTT_Innovations_August_2026_Management_Report.docx': ['august-management-report-v10-20261010.docx.enc','MTT-Aug-2026-management-report-docx-admin-v10','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  'MTT_Innovations_August_2026_Accounts_Phase_1_2.xlsx': ['august-accounts-v10-20261010.xlsx.enc','MTT-Aug-2026-accounts-xlsx-admin-v10','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  'MTT_Innovations_September_2026_Management_Report.pdf': ['september-management-report-v10-20261010.pdf.enc','MTT-Sep-2026-management-report-pdf-admin-v10','application/pdf'],
  'MTT_Innovations_September_2026_Management_Report.docx': ['september-management-report-v10-20261010.docx.enc','MTT-Sep-2026-management-report-docx-admin-v10','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  'MTT_Innovations_September_2026_Financial_Report.xlsx': ['september-accounts-v10-20261010.xlsx.enc','MTT-Sep-2026-accounts-xlsx-admin-v10','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  'MTT_Innovations_October_2026_Management_Report.pdf': ['october-management-report-v12-20261113.pdf.enc','MTT-Oct-2026-management-report-pdf-admin-v12','application/pdf'],
  'MTT_Innovations_October_2026_Management_Report.docx': ['october-management-report-v12-20261113.docx.enc','MTT-Oct-2026-management-report-docx-admin-v12','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  'MTT_Innovations_October_2026_Financial_Report.xlsx': ['october-accounts-v12-20261113.xlsx.enc','MTT-Oct-2026-accounts-xlsx-admin-v12','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  'MTT_Innovations_November_2026_Management_Report.pdf': ['november-management-report-v13-20261204.pdf.enc','MTT-Nov-2026-management-report-pdf-admin-v13','application/pdf'],
  'MTT_Innovations_November_2026_Management_Report.docx': ['november-management-report-v13-20261204.docx.enc','MTT-Nov-2026-management-report-docx-admin-v13','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  'MTT_Innovations_November_2026_Financial_Report.xlsx': ['november-accounts-v13-20261204.xlsx.enc','MTT-Nov-2026-accounts-xlsx-admin-v13','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
};
function wrappingKey() { return createHash('sha256').update(process.env.BETTER_AUTH_SECRET).digest(); }
export function sealKey(key) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', wrappingKey(), iv);
  return Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
export function unsealKey(value) {
  const b = Buffer.from(value, 'base64'), decipher = createDecipheriv('aes-256-gcm', wrappingKey(), b.subarray(0,12));
  decipher.setAuthTag(b.subarray(-16));
  return Buffer.concat([decipher.update(b.subarray(12,-16)), decipher.final()]);
}
export async function decryptAsset(file, aad, key) {
  const b = await readFile(resolve('clients/mtt', file));
  const decipher = createDecipheriv('aes-256-gcm', key, b.subarray(0,12));
  decipher.setAAD(Buffer.from(aad)); decipher.setAuthTag(b.subarray(-16));
  return Buffer.concat([decipher.update(b.subarray(12,-16)), decipher.final()]);
}
export async function connectReport(password) {
  if (typeof password !== 'string' || password.length > 256) throw new HttpError(400, 'Enter the existing admin report password.');
  const variants = [...new Set([password, password.includes('\\@') ? password : password.replace('@', '\\@')])];
  for (const candidate of variants) {
    const key = pbkdf2Sync(candidate, Buffer.from('28afaad76335ff7fd72e692d578c6367','hex'),310000,32,'sha256');
    try { await decryptAsset(reportFile, context, key); return sealKey(key); } catch { /* Try the original report's normalization. */ }
  }
  throw new HttpError(400, 'The existing admin report password does not match.');
}
export async function getReport(sealedKey, { canSeeInsights = false, canPropose = false, clientView = false, metadata = null, template = null, archiveRevision = null } = {}) {
  if (!sealedKey) throw new HttpError(409, 'An administrator needs to connect this report using its existing admin report password.');
  let html = template ?? await getReportTemplate(sealedKey);
  metadata ??= await getReportMetadata(sealedKey);
  const payload = JSON.stringify(clientView?clientPeriods(metadata.periods):metadata.periods).replace(/</g, '\\u003c');
  const payloadPattern = /(<script id="period-data" type="application\/json">)[\s\S]*?(<\/script>)/;
  if (!payloadPattern.test(html)) throw new Error('Report context unavailable');
  html = html.replace(payloadPattern, (_, start, end) => start + payload + end);
  if(clientView){
    // The business-report tab is otherwise hard-coded as visible regardless of
    // which sheets are in the payload; suppress both it and its hidden content.
    for(const marker of ["name==='Overview'||name==='Management Report'||Boolean(sheets[name])",'renderOverview();renderBusinessReport()','function select(name){closeDrill();'])if(!html.includes(marker))throw new Error('Client report access controls could not be applied to this template.');
    html=html.replace("name==='Overview'||name==='Management Report'||Boolean(sheets[name])","name==='Overview'||Boolean(sheets[name])");
    html=html.replace('renderOverview();renderBusinessReport()','renderOverview()');
    html=html.replace('function select(name){closeDrill();',"function select(name){if(name==='Management Report')return;closeDrill();");
  }
  // Blank statement amounts are not the same as zero, including in the drill-down.
  html = html.replace("document.getElementById('drill-statement').textContent=statementMoney(detail.statementAmount)", "document.getElementById('drill-statement').textContent=detail.missingAmount?'—':statementMoney(detail.statementAmount)");
  html = html.replace("document.getElementById('drill-difference').textContent=statementMoney(detail.difference)", "document.getElementById('drill-difference').textContent=detail.missingAmount?'—':statementMoney(detail.difference)");
  html = html.replace(/<base\b[^>]*>/gi, '');
  html = html.replace('</head>', '<base href="/api/console/report/"><meta name="robots" content="noindex,nofollow,noarchive"></head>');
  // Only known downloads are rewritten; arbitrary paths never reach the filesystem.
  for (const name of Object.keys(downloads)) html = html.replaceAll(name, `/api/console/download?clientId=mtt&name=${encodeURIComponent(name)}${archiveRevision ? `&revision=${encodeURIComponent(archiveRevision)}` : ''}`);
  const bridge = `<script>
    window.bankotoReport = {
      clientId: 'mtt', version: ${JSON.stringify(metadata.version).replace(/</g,'\\u003c')}, archived: ${archiveRevision ? 'true' : 'false'},
      state: () => ({period:selectedPeriod,sheet:current,page,search:query,drillKey:activeDrill?document.getElementById('drill-title').textContent:'',drillSearch:activeDrill?document.getElementById('drill-search').value:''}),
      transactionRows: () => {const q=document.getElementById('drill-search').value.trim().toLowerCase(),rows=activeDrill?.transactions||[];return q?rows.filter(item=>Object.values(item).some(v=>String(v??'').toLowerCase().includes(q))):rows;},
      restore: state => {
        if(!Object.hasOwn(periodData,state.period))return false;
        const next=periodData[state.period];
        if(!['Overview','Management Report'].includes(state.sheet)&&!Object.hasOwn(next.sheets,state.sheet))return false;
        selectedPeriod=state.period;sheets=next.sheets;document.getElementById('period-select').value=selectedPeriod;
        renderPeriodChrome();buildNav();select(state.sheet);
        if(current!=='Overview'&&current!=='Management Report'){query=state.search||'';page=state.page||1;document.getElementById('search').value=query;render();}
        if(state.drillKey){if(!Object.hasOwn(sheets[current]?.drilldowns||{},state.drillKey))return false;openDrill(state.drillKey);document.getElementById('drill-search').value=state.drillSearch||'';renderDrillTransactions();}
        return true;
      }
    };
  </script>${clientView?'':'<link rel="stylesheet" href="/console/report-notes.css"><script src="/console/report-notes.js" defer></script>'}${canSeeInsights&&!clientView ? '<script src="/console/report-insights.js" defer></script>' : ''}${canPropose&&!clientView ? '<link rel="stylesheet" href="/console/report-corrections.css"><script src="/console/report-corrections.js" defer></script>' : ''}`;
  html = html.replace('</body>', bridge + '</body>');
  return html;
}
