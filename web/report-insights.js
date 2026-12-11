(() => {
  const overlay = document.querySelector('#drill-overlay');
  const bridge = window.bankotoReport;
  if (!overlay || !bridge) return;
  const allowedSheets = new Set(['Financial Position', 'Profit or Loss', 'Cash Flows']);
  const style = document.createElement('style');
  style.textContent = `
    [data-report-insights]{margin:22px 0 8px;padding:20px;border:1px solid #c5dceb;border-radius:12px;background:#f5f9fd;color:#173650;font:15px/1.55 Arial,sans-serif}
    [data-report-insights] h3{margin:0 0 5px;font-size:20px;color:#173650}
    [data-report-insights] h4{margin:20px 0 6px;font-size:15px;color:#173650}
    [data-report-insights] p{margin:7px 0;overflow-wrap:anywhere}
    [data-report-insights] ul{padding-left:20px;margin:8px 0}
    [data-report-insights] li{margin:6px 0;overflow-wrap:anywhere}
    [data-report-insights] .ri-kicker{color:#496b85;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
    [data-report-insights] .ri-notice{border-left:4px solid #bd7f27;padding:10px 14px;margin:10px 0;background:#fff8e9;border-radius:0 8px 8px 0}
    [data-report-insights] .ri-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin:12px 0}
    [data-report-insights] .ri-box{padding:10px 12px;background:#fff;border:1px solid #d9e7f1;border-radius:8px}
    [data-report-insights] .ri-box span{display:block;color:#55718a;font-size:12px}
    [data-report-insights] .ri-box strong{display:block;margin-top:3px;font-size:15px}
    [data-report-insights] .ri-driver{padding:10px 0;border-bottom:1px solid #dbe8f1}
    [data-report-insights] .ri-meta{font-size:13px;color:#536f85}
    [data-report-insights] .ri-error{color:#8a2929}
    @media(max-width:600px){[data-report-insights]{padding:14px;font-size:14px}[data-report-insights] .ri-grid{grid-template-columns:1fr 1fr}}
  `;
  document.head.append(style);
  const host = document.createElement('section');
  host.dataset.reportInsights = '';
  host.setAttribute('aria-label', 'Accounting insights');
  host.setAttribute('aria-live', 'polite');
  host.hidden = true;
  // Append inside the existing bridge section so earlier comment-anchor paths remain stable.
  document.querySelector('.drill-content > .drill-section')?.append(host);
  let activeKey = '', request = null;
  const money = value => value == null ? 'Not recorded' : `${value < 0 ? '(' : ''}₦${Math.abs(value).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2})}${value < 0 ? ')' : ''}`;
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function section(title, text) {
    host.append(element('h4', title));
    if (text) host.append(element('p', text));
  }
  function listing(items, text) {
    const list = element('ul');
    for (const item of items) list.append(element('li', text(item)));
    host.append(list);
  }
  function render(data) {
    host.replaceChildren();
    host.append(element('div', 'Internal review · Accounting team', 'ri-kicker'), element('h3', 'Why this amount is reported'));
    host.append(element('p', `${data.basis} ${data.status}`));
    if (data.description) host.append(element('p', `Statement basis: ${data.description}`));
    section('How it was calculated', data.formula);
    if (data.bridge?.length) listing(data.bridge, item => `${item.label}: ${money(item.amount)}`);
    if (data.opening !== null && data.movements !== null) {
      const grid = element('div', '', 'ri-grid');
      for (const [label, value] of [['Opening balance',data.opening],['Period movements',data.movements],['Journal total',data.transactionTotal],['Difference to statement',data.difference]]) {
        const box = element('div', '', 'ri-box'); box.append(element('span',label),element('strong',money(value))); grid.append(box);
      }
      host.append(grid);
    } else host.append(element('p', `${data.journalLines} journal lines in ${data.journalEntries} journal entries. Journal total: ${money(data.transactionTotal)}; difference: ${money(data.difference)}.`));
    if (data.accounts?.length) { section('Contributing accounts'); listing(data.accounts, item => `${item.code} · ${item.name}: ${money(item.amount)}`); }
    if (data.drivers?.length) {
      section('Largest recorded contributions', 'These are the largest journal-line effects; the complete list is in the transaction table.');
      for (const d of data.drivers) {
        const div = element('div', '', 'ri-driver');
        div.append(element('strong', `${money(d.amount)} · ${d.narration || 'No narration recorded'}`));
        div.append(element('p', [d.date?.slice(0,10), d.journalEntry, `Account ${d.accountCode}`, d.source, d.bankEvidence?.page ? `${d.bankEvidence.bank}, page ${d.bankEvidence.page}` : '', d.reference].filter(Boolean).join(' · '), 'ri-meta'));
        host.append(div);
      }
    }
    section('Source trail', data.sources?.length ? data.sources.join('; ') : 'No source or journal reference is available for this line in the current mapping.');
    if (data.notices?.length) {
      section('Review points');
      for (const notice of data.notices) host.append(element('p', notice, 'ri-notice'));
    }
  }
  async function update() {
    const state = bridge.state();
    if (overlay.hidden || !allowedSheets.has(state.sheet) || !state.drillKey) {
      activeKey = ''; request?.abort(); host.hidden = true; host.replaceChildren(); return;
    }
    const lookup = `${state.period}|${state.sheet}|${state.drillKey}`;
    if (activeKey === lookup) return;
    activeKey = lookup; request?.abort(); request = new AbortController();
    host.hidden = false; host.replaceChildren(element('h3','Accounting insights'), element('p','Loading the source and calculation…'));
    const params = new URLSearchParams({clientId:bridge.clientId,period:state.period,sheet:state.sheet,line:state.drillKey});
    const revision = new URL(location.href).searchParams.get('revision'); if (revision) params.set('revision', revision);
    try {
      const response = await fetch(`/api/console/report-insights?${params}`, {credentials:'same-origin',cache:'no-store',signal:request.signal});
      if (!response.ok) throw new Error('Insight details are unavailable. The transaction table remains available.');
      const data = await response.json();
      if (activeKey === lookup && !overlay.hidden) render(data);
    } catch (error) {
      if (error.name !== 'AbortError' && activeKey === lookup) host.replaceChildren(element('h3','Accounting insights'),element('p',error.message,'ri-error'));
    }
  }
  new MutationObserver(update).observe(overlay, {attributes:true,attributeFilter:['hidden']});
  update();
})();
