import { downloads, unsealKey } from './reports.mjs';
import { baselinePeriods, readRevisionAsset, saveAsset } from './accounting-store.mjs';
import { recalculateLedger } from './accounting-ledger.mjs';
import { validateRevisedReports } from './accounting-validation.mjs';
import { updateWorkbook } from './accounting-xlsx.mjs';
import { createManagementReports } from './accounting-documents.mjs';

const message='Report generation failed. The previous published report remains available. Please retry or contact an administrator.';

// The transaction holding the published pointer is committed only after every
// replacement file has been generated and the accounting controls have passed.
export async function publishAccountingRevision(pool,id,{finalAttempt=false}={}){
  if(typeof id!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw new Error('Invalid revision identifier.');
  const lock=await pool.connect();let held=false;
  try{
    held=(await lock.query('SELECT pg_try_advisory_lock(4815,4097) AS held')).rows[0].held;if(!held)throw new Error('Another accounting revision is being generated.');
    const data=(await pool.query(`SELECT r.*,s.baseline_id,s.published_id,c.report_key FROM console_accounting_revisions r JOIN console_accounting_state s ON s.client_id=r.client_id JOIN console_clients c ON c.id=r.client_id WHERE r.id=$1 AND r.client_id='mtt'`,[id])).rows[0];
    if(!data)throw new Error('Accounting revision is not yet available.');
    if(data.status==='published')return {published:true,alreadyPublished:true};
    if(!['approved','processing','failed'].includes(data.status))throw new Error('The accounting revision is not eligible for publishing.');
    if(data.parent_id!==data.published_id)throw new Error('A newer report has been published. Recreate the proposal against the current report.');
    await pool.query("UPDATE console_accounting_revisions SET status='processing',error_message=NULL WHERE id=$1",[id]);
    const latestAction=data.action_ids.at(-1);await pool.query("UPDATE console_accounting_actions SET status='processing',failure=NULL,updated_at=now() WHERE id=$1",[latestAction]);
    const baseline=await baselinePeriods(pool,data.report_key,data.baseline_id),q=await pool.query('SELECT id,details FROM console_accounting_actions WHERE client_id=$1 AND id=ANY($2::uuid[]) ORDER BY array_position($2::uuid[],id)',['mtt',data.action_ids]);
    if(q.rowCount!==data.action_ids.length)throw new Error('Accounting revision is missing an approved correction.');
    const periods=recalculateLedger(baseline,q.rows),validation=validateRevisedReports(baseline,periods);
    if(!validation.ok)throw new Error(`Accounting controls failed: ${validation.errors[0]}`);
    const key=unsealKey(data.report_key),assets=[];
    for(const [period,p] of Object.entries(periods)){
      if(!p.accountingCorrectionImpact&&!p.presentationAdjusted)continue;
      const names=[p.meta.excel,p.meta.word,p.meta.pdf];if(names.some(name=>!Object.hasOwn(downloads,name)))throw new Error(`Missing registered downloads for ${period}.`);
      const original=await readRevisionAsset(pool,key,data.baseline_id,p.meta.excel);
      const workbook=await updateWorkbook(original.bytes,baseline[period],p),report=await createManagementReports(p,data.version);
      assets.push({name:p.meta.excel,type:downloads[p.meta.excel][2],bytes:workbook.bytes},{name:p.meta.word,type:downloads[p.meta.word][2],bytes:report.word},{name:p.meta.pdf,type:downloads[p.meta.pdf][2],bytes:report.pdf});
    }
    if(!assets.length)throw new Error('The accounting revision did not produce any replacement files.');
    const db=await pool.connect();try{await db.query('BEGIN');const state=(await db.query("SELECT published_id FROM console_accounting_state WHERE client_id='mtt' FOR UPDATE")).rows[0];if(state.published_id!==data.parent_id)throw new Error('The accounting report changed during publication.');
      for(const a of assets)await saveAsset(db,key,id,a.name,a.type,a.bytes);
      await db.query("UPDATE console_accounting_revisions SET status='published',published_at=now(),error_message=NULL WHERE id=$1",[id]);
      await db.query("UPDATE console_accounting_actions SET status='published',failure=NULL,updated_at=now() WHERE id=$1",[latestAction]);
      await db.query("UPDATE console_accounting_state SET published_id=$1,updated_at=now() WHERE client_id='mtt'",[id]);
      await db.query('INSERT INTO console_audit(actor_id,action,target_id) VALUES($1,$2,$3)',['accounting-publication-worker','accounting_revision_published',id]);await db.query('COMMIT');
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
    return {published:true,files:assets.length};
  }catch(error){
    if(finalAttempt&&held){try{await pool.query("WITH failed AS (UPDATE console_accounting_revisions SET status='failed',error_message=$2 WHERE id=$1 AND status IN ('approved','processing') RETURNING action_ids) UPDATE console_accounting_actions SET status='failed',failure=$2,updated_at=now() WHERE id=(SELECT action_ids[array_length(action_ids,1)] FROM failed)",[id,message]);}catch{/* Preserve the original failure for the queue's retry log. */}}
    throw error;
  }finally{if(held)await lock.query('SELECT pg_advisory_unlock(4815,4097)');lock.release();}
}
