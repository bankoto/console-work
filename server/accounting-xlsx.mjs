import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main',REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const cents=x=>Math.round((Number(x||0)+Number.EPSILON)*100), norm=x=>String(x||'').trim().toLowerCase();
const children=(node,name)=>Array.from(node?.childNodes||[]).filter(x=>x.nodeType===1&&x.localName===name);
const columnIndex=address=>{let n=0;for(const c of String(address||'').match(/^[A-Z]+/)?.[0]||'')n=n*26+c.charCodeAt(0)-64;return n;};
const columnName=n=>{let s='';while(n>0){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;};
const rowKey=values=>norm(values.find(v=>v!==undefined&&v!==null&&v!=='')).replace(/^net (increase|decrease) in cash and cash equivalents$/,'net movement in cash and cash equivalents');
function cellValue(cell,shared){if(!cell)return null;const v=children(cell,'v')[0]?.textContent??children(children(cell,'is')[0],'t')[0]?.textContent??null;return cell.getAttribute('t')==='s'?shared[Number(v)]:v;}
function cells(row){return new Map(children(row,'c').map(c=>[columnIndex(c.getAttribute('r')),c]));}
function setCell(doc,row,column,rowNumber,value,style,asDate=false){
  const map=cells(row),old=map.get(column);if(value===undefined||value===null||value===''){if(old){while(old.firstChild)old.removeChild(old.firstChild);old.removeAttribute('t');if(style!=null)old.setAttribute('s',String(style));}else if(style&&style!=='0'){const blank=doc.createElementNS(NS,'x:c');blank.setAttribute('r',`${columnName(column)}${rowNumber}`);blank.setAttribute('s',String(style));const after=children(row,'c').find(c=>columnIndex(c.getAttribute('r'))>column);row.insertBefore(blank,after||null);}return;}
  const cell=old||doc.createElementNS(NS,'x:c');cell.setAttribute('r',`${columnName(column)}${rowNumber}`);if(style!=null)cell.setAttribute('s',String(style));
  while(cell.firstChild)cell.removeChild(cell.firstChild);
  let type='str',text=String(value);if(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(text))throw new Error('A workbook value contains an invalid XML character.');if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('A workbook value is not finite.');type='n';text=String(value);}else if(typeof value==='boolean'){type='b';text=value?'1':'0';}else if(asDate&&/^\d{4}-\d{2}-\d{2}/.test(text)){const parsed=new Date(text.endsWith('Z')?text:`${text}${text.includes('T')?'Z':'T00:00:00Z'}`);if(!Number.isNaN(parsed.getTime())){type='d';text=parsed.toISOString();}}
  cell.setAttribute('t',type);const v=doc.createElementNS(NS,'x:v');v.appendChild(doc.createTextNode(text));cell.appendChild(v);
  if(!old){const after=children(row,'c').find(c=>columnIndex(c.getAttribute('r'))>column);row.insertBefore(cell,after||null);}
}
function headerKey(h){return norm(h).replace(/\s*\([^)]*\)/g,'').replace(/[^a-z0-9]+/g,'');}
function ledgerRows(period,headers){
  const journal=period.sheets['Journal Entries'].rows,index=new Map();
  for(const r of journal){const key=[r[0],r[2],r[4]||0,r[5]||0,r[6]].join('|');if(!index.has(key))index.set(key,r[8]);}
  return period.sheets['General Ledger'].rows.map(r=>headers.map(h=>{const k=headerKey(h);if(k==='accountcode')return r[0];if(k==='accountname')return r[1];if(k==='date')return r[2];if(k==='jenumber')return r[3];if(k==='description'||k==='narration')return r[4];if(k==='debit')return r[5];if(k==='credit')return r[6];if(k==='runningbalance')return r[7];if(k==='normalbalance')return r[8];if(k==='source')return r[9];if(k==='reference')return index.get([r[3],r[0],r[5]||0,r[6]||0,r[4]].join('|'))||'';return null;}));
}
function trialRows(period,headers){
  const map=new Map();for(const r of period.sheets['Journal Entries'].rows){const code=String(r[2]),v=map.get(code)||{d:0,c:0};v.d+=cents(r[4]);v.c+=cents(r[5]);map.set(code,v);}
  const coa=period.sheets['Chart of Accounts'].rows, totals={d:0,c:0,net:0,db:0,cr:0};
  const data=coa.map(a=>{const code=String(a[0]),v=map.get(code)||{d:0,c:0},net=v.d-v.c;totals.d+=v.d;totals.c+=v.c;totals.net+=net;totals.db+=Math.max(0,net);totals.cr+=Math.max(0,-net);return {code,name:a[1],class:a[2],lead:a[6],d:v.d,c:v.c,net,db:Math.max(0,net),cr:Math.max(0,-net)};});
  const convert=(r,total=false)=>headers.map(h=>{const k=headerKey(h);if(k==='accountcode')return total?null:r.code;if(k==='accountname')return total?'TOTAL':r.name;if(k==='class')return total?null:r.class;if(k==='perioddebit')return r.d/100||null;if(k==='periodcredit')return r.c/100||null;if(k==='netdebit')return r.net/100||null;if(k==='debitbalance'||k==='closingdebit')return r.db/100||null;if(k==='creditbalance'||k==='closingcredit')return r.cr/100||null;if(k==='leadschedule')return total?null:r.lead;throw new Error(`Unsupported trial-balance column ${h}.`);});
  return [...data.map(r=>convert(r)),convert(totals,true)];
}
function mappedRows(name,period,headers){if(name==='Journal Entries')return period.sheets[name].rows.map(r=>[r[0],r[1],r[2],r[3],r[6],r[4],r[5],r[7],r[8]]);if(name==='General Ledger')return ledgerRows(period,headers);if(name==='Trial Balance')return trialRows(period,headers);return period.sheets[name].rows;}

export async function updateWorkbook(template,baseline,period){
  const zip=await JSZip.loadAsync(template),parse=xml=>new DOMParser().parseFromString(xml.replace(/^\uFEFF/,''),'application/xml'),serialize=doc=>new XMLSerializer().serializeToString(doc);
  const workbook=parse(await zip.file('xl/workbook.xml').async('string')),relationships=parse(await zip.file('xl/_rels/workbook.xml.rels').async('string'));
  const rels=new Map(Array.from(relationships.getElementsByTagNameNS('*','Relationship')).map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]));
  const sharedFile=zip.file('xl/sharedStrings.xml'),shared=sharedFile?Array.from(parse(await sharedFile.async('string')).getElementsByTagNameNS(NS,'si')).map(si=>Array.from(si.getElementsByTagNameNS(NS,'t')).map(t=>t.textContent).join('')):[];
  const styleFile=zip.file('xl/styles.xml'),styleDoc=styleFile?parse(await styleFile.async('string')):null,cellXfs=styleDoc?.getElementsByTagNameNS(NS,'cellXfs')[0];
  const wrapping=children(cellXfs,'xf').map(x=>['1','true'].includes(children(x,'alignment')[0]?.getAttribute('wrapText')));
  const sheetMap=new Map(Array.from(workbook.getElementsByTagNameNS(NS,'sheet')).map(s=>{let target=rels.get(s.getAttributeNS(REL,'id')||s.getAttribute('r:id'));if(!target)throw new Error(`Missing workbook relationship for ${s.getAttribute('name')}.`);target=target.startsWith('/')?target.slice(1):`xl/${target}`;return [s.getAttribute('name'),target];}));
  const modified=[];
  for(const [name,next] of Object.entries(period.sheets)){
    const prior=baseline.sheets[name];if(!prior||!sheetMap.has(name)||JSON.stringify(prior.rows)===JSON.stringify(next.rows))continue;
    // Bank extracts and source schedules remain original evidence. Their corresponding
    // accounting corrections are shown in the journal and ledger.
    if(/^Bank (Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/.test(name)||['Sales Data','Expense Data','Payroll','BI Payroll'].includes(name))continue;
    const file=zip.file(sheetMap.get(name));if(!file)throw new Error(`Missing worksheet ${name}.`);
    const doc=parse(await file.async('string')),sheetData=doc.getElementsByTagNameNS(NS,'sheetData')[0];if(!sheetData)throw new Error(`Missing worksheet data for ${name}.`);
    const rows=new Map(children(sheetData,'row').map(r=>[Number(r.getAttribute('r')),r])),header=cells(rows.get(6)),headerColumns=[];
    for(let i=3;i<=60;i++){const v=cellValue(header.get(i),shared);if(v!==null&&v!=='')headerColumns.push({index:i,label:v});}
    let headers=headerColumns.map(h=>h.label);
    if(!headers.length)throw new Error(`Missing column headers for ${name}.`);
    const output=mappedRows(name,period,headers), before=mappedRows(name,baseline,headers), width=name==='Trial Balance'||name==='General Ledger'?headers.length:Math.max(prior.headers.length,next.headers.length);
    if(width>30)throw new Error(`Unexpected workbook table width for ${name}.`);
    const physical=[...rows].filter(([rn])=>rn>=7).sort((a,b)=>a[0]-b[0]);const beforePositions=[];let cursor=0;
    for(const entry of before){const key=rowKey(entry);let match=-1;for(let j=cursor;j<physical.length;j++){const cs=cells(physical[j][1]),values=Array.from({length:width},(_,k)=>cellValue(cs.get(k+3),shared));if(rowKey(values)===key){match=j;break;}}if(match<0)throw new Error(`Cannot map the original ${name} row ${entry[0]??entry[1]??''}.`);beforePositions.push(physical[match][0]);cursor=match+1;}
    const maxBefore=beforePositions.at(-1)||6,bodyRows=[...rows].filter(([rn])=>rn>=7&&rn<=maxBefore).map(([,r])=>r),prototype=bodyRows.find(r=>{const cs=cells(r),text=String(cellValue(cs.get(3),shared)||'');return text&&!/^total\b/i.test(text)&&[...cs.values()].some(cell=>cell.getAttribute('t')==='n'&&cellValue(cell,shared)!==null);})||bodyRows.find(r=>{const text=String(cellValue(cells(r).get(3),shared)||'');return text&&!/^[A-Z][A-Z /&-]+$/.test(text)&&!/^total\b/i.test(text);})||rows.get(7),styles=new Map();
    const columnWidths=new Map();for(const col of Array.from(doc.getElementsByTagNameNS(NS,'col'))){const lo=Number(col.getAttribute('min')),hi=Number(col.getAttribute('max')),width=Number(col.getAttribute('width'));if(Number.isFinite(width))for(let i=lo;i<=Math.min(hi,100);i++)columnWidths.set(i,width);}
    const snapshotStyle=r=>new Map([...cells(r)].map(([col,cell])=>[col,cell.getAttribute('s')||null])),prototypeStyles=snapshotStyle(prototype),styleByPosition=new Map(beforePositions.map(pos=>[pos,snapshotStyle(rows.get(pos))]));
    for(let i=0;i<before.length;i++){const key=rowKey(before[i]);if(key&&!styles.has(key))styles.set(key,styleByPosition.get(beforePositions[i]));}
    const used=new Set(),mapped=[],outputPositions=[];let previous=6;
    for(const entry of output){const key=rowKey(entry);let oldIndex=-1;for(let j=0;j<before.length;j++)if(!used.has(j)&&rowKey(before[j])===key){oldIndex=j;break;}if(oldIndex>=0)used.add(oldIndex);const rn=Math.max(previous+1,oldIndex>=0?beforePositions[oldIndex]:previous+1);const sourceRow=oldIndex>=0?rows.get(beforePositions[oldIndex]):prototype;mapped.push({rn,values:entry,oldValues:oldIndex>=0?before[oldIndex]:null,height:sourceRow?.getAttribute('ht')||null,customHeight:sourceRow?.getAttribute('customHeight')||null,styleCells:oldIndex>=0?styleByPosition.get(beforePositions[oldIndex]):styles.get(key)||prototypeStyles});outputPositions.push(rn);previous=rn;}
    const desired=new Map(mapped.map(x=>[x.rn,x]));
    for(const oldPosition of beforePositions){if(desired.has(oldPosition))continue;const oldRow=rows.get(oldPosition);for(const cell of children(oldRow,'c')){const col=columnIndex(cell.getAttribute('r'));if(col>=3&&col<3+width)oldRow.removeChild(cell);}}
    for(const {rn,values,oldValues,height:sourceHeight,customHeight,styleCells} of mapped){let row=rows.get(rn);
      if(!row){row=doc.createElementNS(NS,'x:row');row.setAttribute('r',String(rn));const following=children(sheetData,'row').find(r=>Number(r.getAttribute('r'))>rn);sheetData.insertBefore(row,following||null);rows.set(rn,row);}
      if(sourceHeight)row.setAttribute('ht',sourceHeight);else row.removeAttribute('ht');if(customHeight)row.setAttribute('customHeight',customHeight);else row.removeAttribute('customHeight');
      for(let j=0;j<width;j++){const col=j+3,style=styleCells?.get(col)||prototypeStyles.get(col)||null;const isDate=/^(date|month|date and time|acquisition date)$/i.test(String(headers[j]||''));setCell(doc,row,col,rn,values[j],style,isDate);}
      if(!['Journal Entries','General Ledger','Trial Balance'].includes(name)&&values.length){let lines=1;for(let j=0;j<Math.min(values.length,width);j++){if(typeof values[j]!=='string'||values[j]===oldValues?.[j])continue;const style=Number(styleCells?.get(j+3)||prototypeStyles.get(j+3)||0);if(!wrapping[style])continue;const w=columnWidths.get(j+3)||20;if(values[j].length>w)lines=Math.max(lines,Math.ceil(values[j].length/w));}if(lines>1){const height=Math.max(Number(row.getAttribute('ht')||0),Math.min(150,14*lines));row.setAttribute('ht',String(height));row.setAttribute('customHeight','1');}}
    }
    const dimension=doc.getElementsByTagNameNS(NS,'dimension')[0];if(dimension){const ref=dimension.getAttribute('ref'),match=ref.match(/^([A-Z]+\d+):([A-Z]+)(\d+)$/),last=outputPositions.at(-1)||6;if(match&&Number(match[3])<last)dimension.setAttribute('ref',`${match[1]}:${match[2]}${last}`);}
    zip.file(sheetMap.get(name),serialize(doc));modified.push(name);
  }
  if(!modified.length)throw new Error('No workbook sheets were updated.');
  return {bytes:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}}),modified};
}
