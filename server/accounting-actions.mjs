import { randomUUID } from 'node:crypto';
import { send } from '@vercel/queue';
import { HttpError } from './access.mjs';
import { getReportMetadata } from './reports.mjs';
import { canApproveCorrection, canProposeCorrection, checkBaseline, correctionAccounts, journalCandidates, previewCorrection, validateCorrection } from './accounting-domain.mjs';
import { suggestCorrection } from './accounting-ai.mjs';
import { currentRevision, initializeAccountingBaseline, metadataForRevision } from './accounting-store.mjs';
import { recalculateLedger } from './accounting-ledger.mjs';
import { validateRevisedReports } from './accounting-validation.mjs';

const paths = new Set(['/api/console/accounting-sources','/api/console/accounting-suggestions','/api/console/accounting-preview','/api/console/accounting-corrections','/api/console/accounting-correction-decision']);
const fields = `a.id,a.client_id AS "clientId",a.author_name AS "authorName",a.comment_id AS "commentId",a.source_period AS "sourcePeriod",a.effective_period AS "effectivePeriod",a.baseline_version AS "baselineVersion",a.details,a.preview,a.status,a.approver_name AS "approverName",a.decision_at AS "decisionAt",a.decision_reason AS "decisionReason",a.failure,a.created_at AS "createdAt",a.updated_at AS "updatedAt"`;

async function currentMetadata(pool) {
  const result = await pool.query('SELECT report_key FROM console_clients WHERE id=$1', ['mtt']);
  if (!result.rows[0]?.report_key) throw new HttpError(409, 'The MTT accounting report is not connected.');
  const revision=await currentRevision(pool), metadata = revision ? await metadataForRevision(pool,result.rows[0].report_key,revision) : await getReportMetadata(result.rows[0].report_key);
  const control = checkBaseline(metadata.periods);
  if (!control.ok) throw new HttpError(409, 'The existing accounting baseline needs reconciliation before corrections can be proposed.');
  return metadata;
}
function verifyProposal(metadata,correction){
  const revised=recalculateLedger(metadata.periods,[{id:'PREVIEW',details:correction}]);
  const checks=validateRevisedReports(metadata.periods,revised);
  if(!checks.ok)throw new HttpError(409,`This correction needs further reconciliation before it can be submitted: ${checks.errors[0]}`);
  const preview=previewCorrection(metadata.periods,correction);preview.statementChanges=[];
  for(const p of preview.affected)for(const [sheet,index] of [['Profit or Loss',2],['Financial Position',2],['Cash Flows',1],['Value Added',1]]){
    const before=metadata.periods[p.period].sheets[sheet]?.rows||[],after=revised[p.period].sheets[sheet]?.rows||[];
    for(const row of after){if(typeof row[index]!=='number')continue;const old=before.find(r=>String(r[0]||'').toLowerCase()===String(row[0]||'').toLowerCase()),original=typeof old?.[index]==='number'?old[index]:0,difference=Math.round((row[index]-original)*100)/100;if(difference)preview.statementChanges.push({period:p.period,sheet,line:row[0],before:original,change:difference,after:row[index]});}
  }
  return preview;
}
async function priorActions(pool, sourceKey) {
  const result=await pool.query("SELECT details,status FROM console_accounting_actions WHERE client_id='mtt' AND source_key=$1 AND status IN ('approved','processing','published')",[sourceKey]);
  return result.rows.map(r=>({...r.details,status:r.status}));
}
function requireAccess(user, member, assignments) {
  if (!canProposeCorrection(user,member,assignments,'mtt')) throw new HttpError(403,'This accounting correction workflow is available only to the authorised MTT accounting team.');
}

export async function accountingActionsRoute({path,req,res,url,pool,user,member,assignments,bodyOf,json,enqueue=send}) {
  if (!paths.has(path)) return false;
  requireAccess(user,member,assignments);
  const canApprove=canApproveCorrection(user,member,assignments,'mtt');
  if (path.endsWith('/accounting-sources') && req.method==='GET') {
    if (url.searchParams.get('clientId')!=='mtt') throw new HttpError(404,'This accounting client is not available.');
    const meta=await currentMetadata(pool), period=url.searchParams.get('period'), query=url.searchParams.get('q') || '';
    const candidates=journalCandidates(meta.periods,period,query);
    return json(res,200,{version:meta.version,periods:Object.keys(meta.periods).sort(),accounts:correctionAccounts(meta.periods[period]),transactions:candidates.slice(0,100),total:candidates.length,canApprove}) || true;
  }
  if (path.endsWith('/accounting-suggestions') && req.method==='POST') {
    const body=await bodyOf(req);if(body?.clientId!=='mtt')throw new HttpError(404,'This accounting client is not available.');
    const meta=await currentMetadata(pool), source=journalCandidates(meta.periods,body.sourcePeriod).find(row=>row.key===body.sourceKey);
    if(!source)throw new HttpError(409,'The selected transaction is no longer available.');
    const proposal=await suggestCorrection({feedback:body.feedback,source,accounts:correctionAccounts(meta.periods[body.sourcePeriod])});
    return json(res,200,{proposal}) || true;
  }
  if (path.endsWith('/accounting-corrections') && req.method==='GET') {
    if(url.searchParams.get('clientId')!=='mtt')throw new HttpError(404,'This accounting client is not available.');
    const result=await pool.query(`SELECT ${fields} FROM console_accounting_actions a WHERE a.client_id=$1 ORDER BY a.created_at DESC,a.id DESC LIMIT 100`,['mtt']);
    const revisions=await pool.query("SELECT id,version,status,created_at AS \"createdAt\",published_at AS \"publishedAt\" FROM console_accounting_revisions WHERE client_id='mtt' AND status IN ('baseline','published') ORDER BY created_at DESC");
    return json(res,200,{actions:result.rows,revisions:revisions.rows,canApprove}) || true;
  }
  if (path.endsWith('/accounting-preview') && req.method==='POST') {
    const body=await bodyOf(req);if(body?.clientId!=='mtt')throw new HttpError(404,'This accounting client is not available.');
    const meta=await currentMetadata(pool);if(body.baselineVersion!==meta.version)throw new HttpError(409,'The report version has changed. Review the transaction again.');
    const correction=validateCorrection(meta.periods,body,await priorActions(pool,body.sourceKey));
    return json(res,200,{correction,preview:verifyProposal(meta,correction)}) || true;
  }
  if (path.endsWith('/accounting-corrections') && req.method==='POST') {
    const body=await bodyOf(req);if(body?.clientId!=='mtt')throw new HttpError(404,'This accounting client is not available.');
    const meta=await currentMetadata(pool);
    if(body.baselineVersion!==meta.version)throw new HttpError(409,'The report version has changed. Review the transaction again.');
    const prior=await priorActions(pool,body.sourceKey), correction=validateCorrection(meta.periods,body,prior), preview=verifyProposal(meta,correction);
    let commentId=null;
    if(body.commentId){if(typeof body.commentId!=='string'||!/^[0-9a-f-]{36}$/i.test(body.commentId))throw new HttpError(400,'Select a valid comment.');const comment=await pool.query('SELECT id FROM console_report_comments WHERE id=$1 AND client_id=$2',[body.commentId,'mtt']);if(!comment.rowCount)throw new HttpError(404,'The report comment is no longer available.');commentId=body.commentId;}
    const id=randomUUID(),db=await pool.connect();
    try {await db.query('BEGIN');await db.query(`INSERT INTO console_accounting_actions(id,client_id,author_id,author_name,comment_id,source_period,effective_period,source_key,baseline_version,details,preview) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[id,'mtt',user.id,user.name,commentId,correction.sourcePeriod,correction.effectivePeriod,correction.sourceKey,meta.version,JSON.stringify(correction),JSON.stringify(preview)]);await db.query('INSERT INTO console_audit(actor_id,action,target_id) VALUES($1,$2,$3)',[user.id,'accounting_correction_proposed',id]);await db.query('COMMIT');}
    catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
    const result=await pool.query(`SELECT ${fields} FROM console_accounting_actions a WHERE a.id=$1`,[id]);
    return json(res,201,{action:result.rows[0]}) || true;
  }
  if(path.endsWith('/accounting-correction-decision') && req.method==='POST') {
    if(!canApprove)throw new HttpError(403,'An authorised MTT manager or administrator must review corrections.');
    const body=await bodyOf(req), id=body?.id;
    if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id)||!['approve','reject','retry'].includes(body?.decision))throw new HttpError(400,'Select a valid correction and decision.');
    if(body.decision==='approve'||body.decision==='retry'){
      const client=(await pool.query("SELECT report_key FROM console_clients WHERE id='mtt'")).rows[0];if(!client?.report_key)throw new HttpError(409,'The MTT accounting report is not connected.');
      await initializeAccountingBaseline(pool,client.report_key);
      const db=await pool.connect();try{
        await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(4815,4096)');
        const state=(await db.query("SELECT baseline_id,published_id FROM console_accounting_state WHERE client_id='mtt' FOR UPDATE")).rows[0];
        const pending=await db.query("SELECT id FROM console_accounting_revisions WHERE client_id='mtt' AND status IN ('approved','processing') LIMIT 1");
        if(pending.rowCount)throw new HttpError(409,'A report update is already being processed. Wait for it to finish before approving another correction.');
        const action=(await db.query("SELECT * FROM console_accounting_actions WHERE id=$1 AND client_id='mtt' FOR UPDATE",[id])).rows[0];if(!action)throw new HttpError(404,'The correction proposal was not found.');
        let revisionId;
        if(body.decision==='retry'){
          if(action.status!=='failed')throw new HttpError(409,'Only a failed publication can be retried.');
          const failed=(await db.query("SELECT * FROM console_accounting_revisions WHERE client_id='mtt' AND status='failed' AND action_ids[array_length(action_ids,1)]=$1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE",[id])).rows[0];
          if(!failed||failed.parent_id!==state.published_id)throw new HttpError(409,'This correction is based on an older report. Submit a new proposal.');
          revisionId=failed.id;await db.query("UPDATE console_accounting_revisions SET status='approved',error_message=NULL WHERE id=$1",[revisionId]);await db.query("UPDATE console_accounting_actions SET status='approved',failure=NULL,updated_at=now() WHERE id=$1",[id]);
        }else{
          if(action.status!=='awaiting_approval')throw new HttpError(409,'This correction is no longer awaiting review.');
          const revision=await currentRevision(pool),meta=await metadataForRevision(pool,client.report_key,revision);if(revision.id!==state.published_id||action.baseline_version!==meta.version)throw new HttpError(409,'The report has changed since this proposal was submitted. Submit a new proposal against the current report.');
          const correction=validateCorrection(meta.periods,action.details,await priorActions(pool,action.source_key));verifyProposal(meta,correction);
          revisionId=randomUUID();const version=`mtt-revision-${revisionId}`;
          await db.query("INSERT INTO console_accounting_revisions(id,client_id,parent_id,version,baseline_version,action_ids,status) VALUES($1,'mtt',$2,$3,$4,$5,'approved')",[revisionId,revision.id,version,revision.baseline_version,[...revision.action_ids,id]]);
          await db.query("UPDATE console_accounting_actions SET status='approved',approver_id=$2,approver_name=$3,decision_at=now(),failure=NULL,updated_at=now() WHERE id=$1",[id,user.id,user.name]);
        }
        // Enqueue before commit, with delayed delivery; a rejected enqueue rolls the
        // approval back. A callback that races the commit retries safely.
        try{await enqueue('mtt-accounting-publish',{revisionId},{idempotencyKey:body.decision==='retry'?`${revisionId}-${randomUUID()}`:revisionId,delaySeconds:10,retentionSeconds:86400});}catch{throw new HttpError(503,'The publication service is unavailable. The approval was not recorded; please retry.');}
        await db.query('INSERT INTO console_audit(actor_id,action,target_id) VALUES($1,$2,$3)',[user.id,body.decision==='retry'?'accounting_publication_retried':'accounting_correction_approved',id]);
        await db.query('COMMIT');return json(res,202,{ok:true,revisionId}) || true;
      }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
    }
    const reason=String(body.reason||'').trim();if(reason.length>1000)throw new HttpError(400,'Enter a shorter decision reason.');
    const db=await pool.connect();try{await db.query('BEGIN');const row=await db.query("UPDATE console_accounting_actions SET status='rejected',approver_id=$2,approver_name=$3,decision_at=now(),decision_reason=$4,updated_at=now() WHERE id=$1 AND client_id='mtt' AND status='awaiting_approval' RETURNING id",[id,user.id,user.name,reason]);if(!row.rowCount)throw new HttpError(409,'This correction is no longer awaiting review.');await db.query('INSERT INTO console_audit(actor_id,action,target_id) VALUES($1,$2,$3)',[user.id,'accounting_correction_rejected',id]);await db.query('COMMIT');}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
    return json(res,200,{ok:true}) || true;
  }
  throw new HttpError(405,'This accounting correction action is not available.');
}
