// MCP write adapter. Every tool validates its arguments and delegates to the same domain
// service the web actions use (expense_reviews.ts for decisions; txns/* for documentation).
// There is no purpose-level decision tool: approval is per whole expense.
import {error,isRedirect,isHttpError} from '@sveltejs/kit';
import {saveDetails,saveTag,saveAllocations} from './txns';
import {decideExpense} from './expense_reviews';
import {accessibleOrgs,orgArg,recordOrg,selectOrgs} from './mcp_orgs';

import {qOne} from './db';
import {isIncome} from '#lib/domain.ts';
import type {RequestEvent} from '@sveltejs/kit';
import {EXPENSE_REVIEW_TOOLS,type Credential} from './mcp';

export async function mcpWrite(event:RequestEvent,c:Credential,name:string,args:Record<string,unknown>){
 const reviewing=EXPENSE_REVIEW_TOOLS.includes(name);
 const scope=name==='set_income_notes'?'income:write':reviewing||name==='allocate_transaction'?'purposes:write':'tags:write';
 if(!c.scopes?.includes(scope))throw error(403,'Delegated scope denied.');
 const allowed=['org',...(reviewing?['id','revision','note']:name==='set_income_notes'?['id','revision','notes']:name==='allocate_transaction'?['id','revision','allocations','justification']:['id','revision','tag','remove_tag'])];
 if(Object.keys(args).some(k=>!allowed.includes(k)) || !Number.isSafeInteger(args.id) || Number(args.id)<1 || !Number.isSafeInteger(args.revision) || Number(args.revision)<0)throw error(400,'Valid transaction ID and current revision required.');
 // The record's own organization decides: membership/role there, never another org's.
 const ctx=await recordOrg(selectOrgs(await accessibleOrgs(event,c),orgArg(args)),'transactions',Number(args.id));
 if(!ctx)throw error(404,'Transaction not found.');
 if(!ctx.can(reviewing?'ApproveTransactions':'DocumentTransactions'))throw error(403,'Documentation access denied.');
 ctx.delegation={clientId:c.clientId,grantId:c.grantId!,scope,tokenHash:c.tokenHash};
 const org={id:ctx.org.id,slug:ctx.org.slug,name:ctx.org.name};
 if(reviewing){
  if(typeof args.note!=='string')throw error(400,'Review note required (empty allowed for approval).');
  try {
   const review=await decideExpense(ctx,Number(args.id),Number(args.revision),args.note,name==='request_expense_changes');
   return {actorType:'AI',onBehalfOf:ctx.user.name,org,transactionId:args.id,review};
  } catch(cause) { if(isHttpError(cause)) throw cause; throw error(409,'Delegation changed or write failed; reload authorization and review before retrying.'); }
 }
 const form=new FormData();form.set('revision',String(args.revision));
 if(name==='allocate_transaction'){
 if(args.justification!==undefined && typeof args.justification!=='string')throw error(400,'Invalid justification.');form.set('justification',String(args.justification ?? ''));
 if(!Array.isArray(args.allocations) || args.allocations.length>100)throw error(400,'Allocations array required. This replaces all allocations.');
 const {rupiahInput}=await import('#lib/fmt.ts');
 for(const row of args.allocations){if(!row || Object.keys(row).some(k=>!['purpose_id','amount_minor','responsible_membership_id'].includes(k)) || !Number.isSafeInteger(row.purpose_id) || row.purpose_id<1 || !Number.isSafeInteger(row.amount_minor) || row.amount_minor<1 || (row.responsible_membership_id!=null && (!Number.isSafeInteger(row.responsible_membership_id)||row.responsible_membership_id<1)))throw error(400,'Invalid allocation.');form.append('alloc_purpose[]',String(row.purpose_id));form.append('alloc_amount[]',rupiahInput(row.amount_minor));form.append('alloc_member[]',row.responsible_membership_id==null?'':String(row.responsible_membership_id));}
 const t=await qOne<{responsible_membership_id:number|null}>(ctx.db,'SELECT responsible_membership_id FROM transactions WHERE id=?1 AND org_id=?2',[args.id,ctx.org.id]);if(!t)throw error(404,'Transaction not found.');if(t.responsible_membership_id!==null)form.set('responsible_member_id',String(t.responsible_membership_id));
 }else if(name==='set_income_notes'){
 if(typeof args.notes!=='string')throw error(400,'Income notes required.');
 const t=await qOne<{amount_minor:number}>(ctx.db,'SELECT amount_minor FROM transactions WHERE id=?1 AND org_id=?2',[args.id,ctx.org.id]);
 if(!t)throw error(404,'Transaction not found.');if(!isIncome(t.amount_minor))throw error(400,'Expense documentation belongs to purposes; this tool updates income only.');
 form.set('explanation',args.notes);
 }else{
 if((args.tag===undefined)===(args.remove_tag===undefined))throw error(400,'Supply exactly one tag or remove_tag.');
 if(args.tag!==undefined){if(typeof args.tag!=='string')throw error(400,'Invalid tag.');form.set('tag',args.tag);}
 else {if(!Number.isSafeInteger(args.remove_tag)||Number(args.remove_tag)<1)throw error(400,'Invalid tag ID.');form.set('remove_tag',String(args.remove_tag));}
 }
 try{if(name==='set_income_notes')await saveDetails(ctx,Number(args.id),form);else if(name==='allocate_transaction')await saveAllocations(ctx,Number(args.id),form);else await saveTag(ctx,Number(args.id),form);}catch(cause){if(!isRedirect(cause)){if(isHttpError(cause))throw cause;throw error(409,'Delegation changed or write failed; reload authorization and transaction before retrying.');}}
 // Triggers may bump the revision again (review invalidation), so report the stored value.
 const fresh=await ctx.db.prepare('SELECT revision FROM transactions WHERE id=?1 AND org_id=?2').bind(Number(args.id),ctx.org.id).first<{revision:number}>();
 return {actorType:'AI',onBehalfOf:ctx.user.name,org,transactionId:args.id,revision:fresh?.revision ?? Number(args.revision)+1};
}
