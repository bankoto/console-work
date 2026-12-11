import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress } from 'node:zlib';
import { decryptAsset, downloads, getReportMetadata, getReportTemplate, unsealKey } from './reports.mjs';
import { checkBaseline } from './accounting-domain.mjs';
import { recalculateLedger } from './accounting-ledger.mjs';
import { validateRevisedReports } from './accounting-validation.mjs';
import { HttpError } from './access.mjs';

const compress=promisify(brotliCompress),decompress=promisify(brotliDecompress), cache=new Map();
const digest=b=>createHash('sha256').update(b).digest('hex');
const aad=(revision,name)=>Buffer.from(`mtt-accounting|${revision}|${name}`,'utf8');
export function encryptRevisionAsset(key,revision,name,bytes){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad(revision,name));const plain=Buffer.from(bytes);return {ciphertext:Buffer.concat([iv,cipher.update(plain),cipher.final(),cipher.getAuthTag()]),sha256:digest(plain)};}
export function decryptRevisionAsset(key,revision,name,bytes,expected){const data=Buffer.from(bytes);if(data.length<28)throw new Error('Corrupt accounting asset.');const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));decipher.setAAD(aad(revision,name));decipher.setAuthTag(data.subarray(-16));const plain=Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]);if(digest(plain)!==expected)throw new Error('Accounting asset integrity check failed.');return plain;}

export async function saveAsset(db,key,revision,name,contentType,bytes){const sealed=encryptRevisionAsset(key,revision,name,bytes);await db.query('INSERT INTO console_accounting_revision_assets(revision_id,name,content_type,ciphertext,sha256) VALUES($1,$2,$3,$4,$5)',[revision,name,contentType,sealed.ciphertext,sealed.sha256]);}

export async function readRevisionAsset(pool,key,revision,name){
  const result=await pool.query(`WITH RECURSIVE lineage(id,parent_id,depth) AS (
    SELECT id,parent_id,0 FROM console_accounting_revisions WHERE id=$1 AND client_id='mtt' AND status IN ('baseline','published')
    UNION ALL SELECT r.id,r.parent_id,l.depth+1 FROM console_accounting_revisions r JOIN lineage l ON r.id=l.parent_id
  ) SELECT a.revision_id,a.name,a.content_type,a.ciphertext,a.sha256 FROM lineage l JOIN console_accounting_revision_assets a ON a.revision_id=l.id WHERE a.name=$2 ORDER BY l.depth LIMIT 1`,[revision,name]);
  if(!result.rowCount)throw new HttpError(404,'The requested report version is not available.');const x=result.rows[0];
  return {contentType:x.content_type,bytes:decryptRevisionAsset(key,x.revision_id,x.name,x.ciphertext,x.sha256)};
}

export async function initializeAccountingBaseline(pool,sealedKey){
  const existing=await pool.query("SELECT baseline_id FROM console_accounting_state WHERE client_id='mtt'");if(existing.rowCount)return existing.rows[0].baseline_id;
  const metadata=await getReportMetadata(sealedKey),control=checkBaseline(metadata.periods);
  if(!control.ok)throw new Error(`Cannot initialise accounting baseline: ${control.errors.join(' ')}`);
  const key=unsealKey(sealedKey), template=await getReportTemplate(sealedKey),periods=await compress(Buffer.from(JSON.stringify(metadata.periods)));
  const raw=[];for(const [name,[file,context,type]] of Object.entries(downloads))raw.push({name,type,bytes:await decryptAsset(file,context,key)});
  const id=randomUUID(),db=await pool.connect();try{await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(4815,4096)');
    const present=await db.query("SELECT baseline_id FROM console_accounting_state WHERE client_id='mtt'");if(present.rowCount){await db.query('COMMIT');return present.rows[0].baseline_id;}
    await db.query("INSERT INTO console_accounting_revisions(id,client_id,version,baseline_version,status,published_at) VALUES($1,'mtt',$2,$2,'baseline',now())",[id,metadata.version]);
    await saveAsset(db,key,id,'@periods.br','application/octet-stream',periods);
    await saveAsset(db,key,id,'@template.br','application/octet-stream',await compress(Buffer.from(template)));
    for(const f of raw)await saveAsset(db,key,id,f.name,f.type,f.bytes);
    await db.query("INSERT INTO console_accounting_state(client_id,baseline_id,published_id) VALUES('mtt',$1,$1)",[id]);await db.query('COMMIT');return id;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}

export async function currentRevision(pool,requested=null){
  const state=(await pool.query("SELECT baseline_id,published_id FROM console_accounting_state WHERE client_id='mtt'")).rows[0];if(!state)return null;
  const id=requested==='base'?state.baseline_id:(requested||state.published_id);
  if(typeof id!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw new HttpError(400,'Select a valid accounting report version.');
  const rev=(await pool.query("SELECT id,parent_id,version,baseline_version,action_ids,status,created_at,published_at FROM console_accounting_revisions WHERE id=$1 AND client_id='mtt' AND status IN ('baseline','published')",[id])).rows[0];
  if(!rev)throw new HttpError(404,'That accounting report version is not available.');return {...rev,baselineId:state.baseline_id,currentId:state.published_id};
}

export async function metadataForRevision(pool,sealedKey,revision){
  if(!revision)return getReportMetadata(sealedKey);
  if(cache.has(revision.id))return cache.get(revision.id);
  const key=unsealKey(sealedKey), raw=await readRevisionAsset(pool,key,revision.baselineId,'@periods.br');
  const baseline=JSON.parse((await decompress(raw.bytes)).toString('utf8'));
  let periods=baseline;
  if(revision.action_ids.length){const q=await pool.query('SELECT id,details FROM console_accounting_actions WHERE client_id=$1 AND id=ANY($2::uuid[]) ORDER BY array_position($2::uuid[],id)',['mtt',revision.action_ids]);if(q.rowCount!==revision.action_ids.length)throw new Error('Accounting revision has missing actions.');periods=recalculateLedger(baseline,q.rows);const valid=validateRevisedReports(baseline,periods);if(!valid.ok)throw new Error('The accounting revision failed its report controls.');}
  const metadata={version:revision.version,periods};cache.set(revision.id,metadata);if(cache.size>3)cache.delete(cache.keys().next().value);return metadata;
}

export async function baselinePeriods(pool,sealedKey,baselineId){const raw=await readRevisionAsset(pool,unsealKey(sealedKey),baselineId,'@periods.br');return JSON.parse((await decompress(raw.bytes)).toString('utf8'));}

export async function templateForRevision(pool,sealedKey,revision){if(!revision)return null;const a=await readRevisionAsset(pool,unsealKey(sealedKey),revision.baselineId,'@template.br');return (await decompress(a.bytes)).toString('utf8');}
