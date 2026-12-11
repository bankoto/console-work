import { QueueClient } from '@vercel/queue';
import { getServices } from '../server/auth.mjs';
import { publishAccountingRevision } from '../server/accounting-publish.mjs';

const queue=new QueueClient();
export default queue.handleNodeCallback(async(message,metadata)=>{
  await publishAccountingRevision(getServices().pool,message?.revisionId,{finalAttempt:metadata.deliveryCount>=5});
},{visibilityTimeoutSeconds:180,retry:(error,metadata)=>{
  if(/Another accounting revision/.test(String(error?.message)))return {afterSeconds:30};
  return metadata.deliveryCount>=5?{acknowledge:true}:{afterSeconds:Math.min(120,5*2**metadata.deliveryCount)};
}});
