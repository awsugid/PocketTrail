import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { wrapSqlite } from './helpers/sqlite';
import { describe, expect, it } from 'vitest';
import type { D1PreparedStatement } from '../src/lib/d1';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { testDatabase } from './helpers/sqlite';
import { expenseReview, expenseReviewQueue, decideExpense, compactReview, claimCoverage } from '../src/lib/server/expense_reviews';
import { txnDetail } from '../src/lib/server/txns/queries';
import { reviewSchema } from '../src/lib/server/mcp_contract';
import { validate } from '../src/lib/server/mcp_schema';
import { submitDocumentation, saveAllocations, createTransaction, DuplicateBankIdError, type TxnCtx } from '../src/lib/server/txns';
import { filteredLedgerPage } from '../src/lib/server/ledger';
import { parseListFilters } from '../src/lib/server/list_filters';
import { myWork, myWorkCount } from '../src/lib/server/my_work';
import type { Permission } from '../src/lib/server/permissions';
import { readListData } from '../src/lib/server/list_data';
import { mcpMessage, type Credential } from '../src/lib/server/mcp';

function world() {
 const {db,sqlite}=testDatabase();
 sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('a','a@test','Alice',0),('b','b@test','Budi',0),('c','c@test','Citra',0),('d','d@test','Dewi',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'demo','Demo',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'a',1,'alice',0),(2,1,'b',1,'budi',0),(3,1,'c',1,'citra',0),(4,1,'d',1,'dewi',0);
 INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
 INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(1,1,1,'2026-01-01','Coffee',-100,1,0,0),(2,1,1,'2026-01-02','Income',100,1,0,0);
 INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Coffee','expense','No receipt available',1,0,0),(2,1,'Supplies','expense','No invoice available',1,0,0);
 INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,50,0),(1,1,2,50,0);
 INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(1,2,0),(2,1,0);`);
 const members=([['a','Alice'],['b','Budi'],['c','Citra'],['d','Dewi']] as const).map(([user_id,name],i)=>({id:i+1,org_id:1,user_id,name,email:user_id+'@test',role_id:1,handle:user_id,created_at:0,removed_at:null,invited:0}));
 const ctx=(id=1):TxnCtx=>{
 const member=members[id-1]!;
 return {db,org:{id:1,slug:'demo',name:'Demo',is_synthetic:1,notification_cutoff_date:null,notification_revision:0,created_at:0,creator_membership_id:1,notifications_enabled:0,income_explanation_role_id:null,logo_key:null,logo_content_type:null,logo_filename:null,logo_size_bytes:null,logo_width:null,logo_height:null,logo_updated_at:null,logo_updated_by:null},
 user:{id:member.user_id,name:member.name,email:member.email,google_sub:null,picture:null,is_platform_admin:0,created_at:0},memberRows:members,
 roleRows:[{id:1,org_id:1,name:'Reviewer',permissions:'["ViewTransactions","DocumentTransactions","ApproveTransactions"]'}],can:()=>true,
 env:{DB:db,DOCUMENTS:{put:async()=>undefined,get:async()=>null,delete:async()=>undefined}},config:{secret:'test',localDev:true,googleClientId:null},session:{uid:member.user_id,csrf:'test',exp:9999999999}};
 };
 async function submit(id=1) {
  const t=await db.prepare('SELECT revision FROM transactions WHERE id=1').first<{revision:number}>();
  const form=new FormData();form.set('revision',String(t!.revision));
  const result=await submitDocumentation(ctx(id),1,form).catch(e=>e);
  expect(isRedirect(result),JSON.stringify(result)).toBe(true);
  return expenseReview(db,1,1,[id]);
 }
 return {db,sqlite,ctx,submit};
}

describe('whole expense reviews',()=>{
 it('unions conflicts across allocations and exposes multiple independent candidates and one queue item',async()=>{
  const {db,submit}=world(); const review=await submit(2);
  expect(review).toMatchObject({state:'pending_review',requestedBy:{membershipId:2,displayName:'Budi'},viewerCanDecide:false});
  expect(Date.parse(review.requestedAt!)).toBeGreaterThan(0);
  expect(review.eligibleReviewers.map(r=>r.membershipId)).toEqual([3,4]);
  expect(review.excludedReviewers).toEqual([{membershipId:1,displayName:'Alice',excludedReason:'responsible_for_purpose',purposeIds:[2]},{membershipId:2,displayName:'Budi',excludedReason:'responsible_for_purpose',purposeIds:[1]}]);
  expect(await expenseReviewQueue(db,1,[1])).toEqual([]);
  expect(await expenseReviewQueue(db,1,[3])).toHaveLength(1);
  expect(compactReview(review)).toEqual({state:'pending_review',requestedAt:review.requestedAt,firstReviewerName:'Citra',eligibleReviewerCount:2,viewerCanDecide:false});
 });
 it('has an explicit blocker when every current approver is conflicted',async()=>{
  const {db,sqlite,submit}=world(); sqlite.exec('UPDATE memberships SET removed_at=1 WHERE id IN (3,4)');
  const review=await submit(); expect(review).toMatchObject({state:'no_eligible_reviewer',eligibleReviewers:[],viewerCanDecide:false});
  expect(await expenseReviewQueue(db,1,[1])).toEqual([]);
 });
 it('allows the sole approver to submit and decide when they have no responsibility conflict',async()=>{
  const {db,sqlite,ctx,submit}=world();
  sqlite.exec('UPDATE memberships SET removed_at=1 WHERE id=4');
  // Keep documentation responsibles active but strip their approval permission.
  sqlite.exec(`UPDATE memberships SET removed_at=NULL WHERE id IN (1,2); INSERT INTO roles(id,org_id,name,permissions) VALUES(2,1,'Documenter','["ViewTransactions","DocumentTransactions"]'); UPDATE memberships SET role_id=2 WHERE id IN (1,2)`);
  const review=await submit(3); expect(review.eligibleReviewers.map(r=>r.membershipId)).toEqual([3]);
  expect((await decideExpense(ctx(3),1,review.revision!,'Verified',false)).decision?.decidedBy?.membershipId).toBe(3);
 });
 it('retains historical responsibility exclusions and ignores removed, invited, or restricted reviewers',async()=>{
  const {db,sqlite,submit}=world();
  sqlite.exec(`INSERT INTO purpose_responsible_history(purpose_id,membership_id,since) VALUES(2,3,0); INSERT INTO responsible_history(transaction_id,membership_id,since) VALUES(1,4,0)`);
  const r=await submit();
  expect(r.excludedReviewers).toEqual(expect.arrayContaining([{membershipId:3,displayName:'Citra',excludedReason:'formerly_responsible_for_purpose',purposeIds:[2]},{membershipId:4,displayName:'Dewi',excludedReason:'formerly_responsible_for_transaction',purposeIds:[]}]));
  sqlite.exec(`UPDATE memberships SET invited=1 WHERE id=3; UPDATE roles SET permissions='["ExplainOwnActions","ApproveTransactions"]'`);
  expect((await expenseReview(db,1,1,[4])).eligibleReviewers).toEqual([]);
 });
 it('commits only the first racing decision and audits only the winner',async()=>{
  const {db,ctx,submit}=world(); const review=await submit();
  // Serialize D1 transactions, while allowing both calls to read the same request.
  const batch=db.batch.bind(db); let tail:Promise<unknown>=Promise.resolve();
  db.batch=<T>(statements:D1PreparedStatement[])=>{const next=tail.then(()=>batch<T>(statements));tail=next.catch(()=>{});return next;};
  const decisions=await Promise.allSettled([decideExpense(ctx(3),1,review.revision!,'OK',false),decideExpense(ctx(4),1,review.revision!,'Need receipt',true)]);
  expect(decisions.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const failed=decisions.find(r=>r.status==='rejected');expect(failed?.status==='rejected' && isHttpError(failed.reason) && failed.reason.status).toBe(409);
  expect(await db.prepare("SELECT COUNT(*) AS n FROM transaction_audit WHERE action IN ('approved','changes_requested')").first()).toEqual({n:1});
  expect(await db.prepare('SELECT COUNT(DISTINCT status) AS n FROM purposes').first()).toEqual({n:1});
 });
 it('rechecks live permission and conflicts at the atomic boundary',async()=>{
  for(const change of ["UPDATE memberships SET removed_at=1 WHERE id=3","INSERT INTO purpose_responsible_history(purpose_id,membership_id,since) VALUES(1,3,0)"]) {
   const {db,sqlite,ctx,submit}=world();const r=await submit();const batch=db.batch.bind(db);
   db.batch=statements=>{sqlite.exec(change);return batch(statements);};
   await expect(decideExpense(ctx(3),1,r.revision!,'OK',false)).rejects.toMatchObject({status:409});
   expect(await db.prepare("SELECT COUNT(*) AS n FROM transaction_audit WHERE action='approved'").first()).toEqual({n:0});
  }
 });
 it('invalidates on material edits, preserves decisions in history, and starts a new round on resubmission',async()=>{
  const {db,sqlite,ctx,submit}=world();const r=await submit();await decideExpense(ctx(3),1,r.revision!,'OK',false);
  sqlite.exec("INSERT INTO comments(org_id,transaction_id,author_membership_id,body,created_at) VALUES(1,1,1,'Follow up',0)");
  expect((await expenseReview(db,1,1,[3])).state).toBe('approved');
  sqlite.exec("UPDATE purposes SET notes='Updated explanation' WHERE id=1");
  expect(await expenseReview(db,1,1,[3])).toMatchObject({state:'needs_details',decision:null,requestedAt:null});
  const next=await submit();expect(next.requestId).not.toBe(r.requestId);expect(next.revision).toBeGreaterThan(r.revision!);
  expect(await db.prepare("SELECT outcome FROM expense_review_requests WHERE id=?1").bind(r.requestId).first()).toEqual({outcome:'approved'});
  await expect(decideExpense(ctx(3),1,r.revision!,'Stale',false)).rejects.toMatchObject({status:409});
 });
 it('keeps income out of pending review even with legacy approved/changes statuses',async()=>{
  const {db,sqlite}=world();
  for(const status of ['pending','approved','changes_requested']) {
   sqlite.exec(`UPDATE transactions SET status='${status}',explanation='Sponsor donation' WHERE id=2`);
   expect((await readListData(db,1,{membershipIds:[1]})).entries.find(t=>t.id===2)).toMatchObject({status:'complete',tone:'none',review:{state:'not_required',viewerCanDecide:false}});
   sqlite.exec("UPDATE transactions SET explanation='' WHERE id=2");
   expect((await readListData(db,1,{membershipIds:[1]})).entries.find(t=>t.id===2)?.status).toBe('needs_details');
  }
 });
 it('does not turn legacy purpose approvals or exemptions into whole-expense approval',async()=>{
  const {db,sqlite}=world();
  sqlite.exec("UPDATE purposes SET status='submitted'; INSERT INTO historical_approval_exemptions(org_id,purpose_id,source_reference,reason,actor_id,created_at) VALUES(1,1,'legacy','Old approval','a',0)");
  expect(await expenseReview(db,1,1,[3])).toMatchObject({state:'unknown',requestedAt:null,requestedBy:null,decision:null,viewerCanDecide:false});
 });
 it('blocks a sole approver who is also the submitter and responsible member',async()=>{
  const {sqlite,submit}=world();
  sqlite.exec(`INSERT INTO roles(id,org_id,name,permissions) VALUES(2,1,'Documenter','["ViewTransactions","DocumentTransactions"]'); UPDATE memberships SET role_id=2 WHERE id IN (2,3,4)`);
  expect(await submit()).toMatchObject({state:'no_eligible_reviewer',eligibleReviewers:[],viewerCanDecide:false});
 });
 it('keeps shared purpose status pending until every funding expense is approved',async()=>{
  const {db,sqlite,ctx,submit}=world();
  sqlite.exec("INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(3,1,1,'2026-01-03',-50,1,0,0); INSERT INTO allocations(org_id,purpose_id,transaction_id,amount_minor,created_at) VALUES(1,1,3,50,0)");
  const r=await submit();await decideExpense(ctx(3),1,r.revision!,'OK',false);
  expect(await db.prepare('SELECT status FROM purposes WHERE id=1').first()).toEqual({status:'pending'});
  const form=new FormData();form.set('revision','0');
  expect(isRedirect(await submitDocumentation(ctx(),3,form).catch(e=>e))).toBe(true);
  const next=await expenseReview(db,1,3,[3]);await decideExpense(ctx(3),3,next.revision!,'OK',false);
  expect(await db.prepare('SELECT status FROM purposes WHERE id=1').first()).toEqual({status:'approved'});
  expect((await expenseReview(db,1,1,[3])).state).toBe('approved');
 });
 it('invalidates the active request after evidence or allocation changes',async()=>{
  for(const edit of ["UPDATE allocations SET amount_minor=49 WHERE purpose_id=1","INSERT INTO documents(org_id,purpose_id,kind,r2_key,filename,size_bytes,uploaded_by_membership_id,created_at) VALUES(1,1,'evidence','proof','receipt.pdf',5,1,0)","DELETE FROM purpose_responsibles WHERE purpose_id=1"]) {
   const {db,sqlite,ctx,submit}=world();const r=await submit();sqlite.exec(edit);
   expect((await expenseReview(db,1,1,[3])).requestId).toBeNull();
   await expect(decideExpense(ctx(3),1,r.revision!,'Stale',false)).rejects.toMatchObject({status:409});
  }
 });
 it('repeated submission preserves the pending request and its timer',async()=>{
  const {submit}=world();const first=await submit();const next=await submit();
  expect(next.requestId).toBe(first.requestId);expect(next.requestedAt).toBe(first.requestedAt);
 });
 it('rejects a submission when purpose documentation changes after validation',async()=>{
  const {db,sqlite,ctx}=world();const batch=db.batch.bind(db);
  db.batch=statements=>{sqlite.exec("UPDATE purposes SET notes='',revision=revision+1 WHERE id=1");return batch(statements);};
  const form=new FormData();form.set('revision','0');
  await expect(submitDocumentation(ctx(),1,form)).rejects.toMatchObject({status:409});
  expect(await db.prepare('SELECT count(*) AS n FROM expense_review_requests').first()).toEqual({n:0});
 });
 it('ledger pocket summary is current, scoped, and never combines pockets',async()=>{
  const {db,sqlite}=world();
  sqlite.exec("UPDATE transactions SET balance_minor=1000 WHERE id=1; UPDATE transactions SET balance_minor=1100,explanation='Sponsor donation',txn_time='12:00:00' WHERE id=2");
  const page=async(q='')=>filteredLedgerPage(db,1,parseListFilters(new URLSearchParams(q)),{membershipIds:[]});
  expect((await page('to=2026-01-01')).summary.pocket).toEqual({id:1,name:'Main',balanceMinor:1100,balanceReportedAt:new Date('2026-01-02T12:00:00+07:00').toISOString()});
  expect((await page('status=complete')).summary.counts).toMatchObject({all:2,complete:1,needsDetails:1});
  sqlite.exec("INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(2,1,'Other',1); INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,balance_minor,created_at,updated_at) VALUES(3,1,2,'2026-01-03',100,500,0,0)");
  expect((await page()).summary.pocket).toBeNull();
  expect((await page('to=2026-01-02')).summary.pocket?.id).toBe(1);
 });
 it('layout work count uses the same explanation, review, and import task sets',async()=>{
  const {db,sqlite,ctx,submit}=world();
  sqlite.exec("UPDATE transactions SET explanation='Sponsor donation' WHERE id=2");
  const tenant=(id=1)=>({...ctx(id),permissions:new Set<Permission>(),can:(p:Permission)=>['ViewTransactions','DocumentTransactions','ApproveTransactions'].includes(p)});
  const before=await myWork(tenant());
  expect(await myWorkCount(tenant())).toBe(before.explain.length+before.ready.length+before.review.length+before.imports.length);
  await submit();
  expect(await myWorkCount(tenant(3))).toBe(1);
  expect(await myWorkCount(tenant())).toBe(0);
  sqlite.exec('UPDATE transactions SET suppressed=1 WHERE id=1');
  expect(await myWorkCount(tenant(3))).toBe(0);
  expect(await myWorkCount({...tenant(),can:p=>p==='UpdateStock'})).toBe(0);
 });
 it('migration carries forward an auditable pending legacy submission without synthesizing a purpose decision',async()=>{
  const sqlite=new DatabaseSync(':memory:');
  const directory=new URL('../migrations/',import.meta.url);
  for(const file of readdirSync(directory).filter(f=>f.endsWith('.sql') && f<'0023').sort()) sqlite.exec(readFileSync(new URL(file,directory),'utf8'));
  sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('u','u@test','User',0);
   INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0);
   INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ApproveTransactions"]');
   INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'u',0);
   INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
   INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,created_at,updated_at) VALUES(1,1,1,'2026-01-01',-100,0,0);
   INSERT INTO purposes(id,org_id,name,kind,notes,status,created_by_membership_id,created_at,updated_at) VALUES(1,1,'Legacy','expense','Ready','submitted',1,0,0);
   INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,100,0);
   INSERT INTO transaction_audit(org_id,transaction_id,actor_membership_id,action,previous_status,new_status,details,created_at) VALUES(1,1,1,'documentation_submitted','pending','pending','{}',12345)`);
  sqlite.exec(readFileSync(new URL('0023_expense_reviews.sql',directory),'utf8'));
  // Then the rest of the chain, so the service reads the current schema (0028: expense_review_claims).
  for(const file of readdirSync(directory).filter(f=>f.endsWith('.sql') && f>'0024').sort()) sqlite.exec(readFileSync(new URL(file,directory),'utf8'));
  expect(await expenseReview(wrapSqlite(sqlite),1,1,[1])).toMatchObject({state:'pending_review',requestedAt:new Date(12345).toISOString(),requestedBy:{membershipId:1},decision:null,viewerCanDecide:true});
  sqlite.close();
 });
 it('MCP detail returns full review and lists return compact review',async()=>{
  const {db,submit}=world();const review=await submit();
  const credential:Credential={orgSlug:'demo',clientId:'test',tokenHash:'',expiresAt:Date.now()+60000,audience:'https://test/mcp'};
  const output=await mcpMessage(db,credential,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'transaction_details',arguments:{id:1}}});
  const data=JSON.parse((output as {result:{content:{text:string}[]}}).result.content[0]!.text).data;
  expect(data.review).toMatchObject({requestId:review.requestId,requestedBy:{membershipId:1},eligibleReviewers:[{membershipId:3},{membershipId:4}],decision:null});
  const row=(await readListData(db,1,{membershipIds:[3]})).entries.find(t=>t.id===1)!;
  expect(Object.keys(row.review).sort()).toEqual(['state','requestedAt','firstReviewerName','eligibleReviewerCount','viewerCanDecide'].sort());
  expect(row.tone).toBe('review');
 });
});

describe('backend review fixes',()=>{
 /** Alice is responsible only through purpose P1; the expense has no transaction-level responsible. */
 function purposeOnlyWorld() {
  const w=world();
  w.sqlite.exec(`UPDATE transactions SET responsible_membership_id=NULL WHERE id=1;
   DELETE FROM allocations WHERE transaction_id=1;
   UPDATE purpose_responsibles SET membership_id=1 WHERE purpose_id=1;
   UPDATE purpose_responsibles SET membership_id=2 WHERE purpose_id=2;
   INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,1,100,0);
   DELETE FROM expense_purpose_responsible_history`); // drop the fixture's own setup edits
  return w;
 }
 const saveForm=(revision:number,rows:[number,number][])=>{const f=new FormData();f.set('revision',String(revision));f.set('responsible_member_id','');f.set('justification','Reassigned');for(const [purpose,minor] of rows){f.append('alloc_purpose[]',String(purpose));f.append('alloc_amount[]',String(minor/100));f.append('alloc_member[]','');}return f;};
 async function approvedWorld() {
  const w=world();const r=await w.submit();await decideExpense(w.ctx(3),1,r.revision!,'OK',false);
  expect((await expenseReview(w.db,1,1,[3])).state).toBe('approved');
  return w;
 }

 it('H1: a member responsible only via a purpose the expense left stays excluded after reallocation',async()=>{
  const {db,sqlite,ctx,submit}=purposeOnlyWorld();
  sqlite.exec('DELETE FROM allocations WHERE transaction_id=1; INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,1,2,100,0)');
  const review=await submit(3);
  expect(review.eligibleReviewers.map(r=>r.membershipId)).toEqual([3,4]);
  expect(review.excludedReviewers).toEqual(expect.arrayContaining([{membershipId:1,displayName:'Alice',excludedReason:'formerly_responsible_for_purpose',purposeIds:[1]},{membershipId:2,displayName:'Budi',excludedReason:'responsible_for_purpose',purposeIds:[2]}]));
  await expect(decideExpense(ctx(1),1,review.revision!,'Mine',false)).rejects.toMatchObject({status:403});
 });
 it('H1: reallocation through saveAllocations records the removed purposes’ responsibles, including history and overrides',async()=>{
  const {db,sqlite,ctx}=purposeOnlyWorld();
  sqlite.exec('INSERT INTO purpose_responsible_history(purpose_id,membership_id,since) VALUES(1,3,0)');
  const t=await db.prepare('SELECT revision FROM transactions WHERE id=1').first<{revision:number}>();
  const res=await saveAllocations(ctx(3),1,saveForm(t!.revision,[[2,100]])).catch(e=>e);expect(isRedirect(res),JSON.stringify(res?.body??res)).toBe(true);
  const review=await expenseReview(db,1,1,[4]);
  expect(review.excludedReviewers.map(r=>[r.membershipId,r.excludedReason])).toEqual(expect.arrayContaining([[1,'formerly_responsible_for_purpose'],[3,'formerly_responsible_for_purpose'],[2,'responsible_for_purpose']]));
  expect(review.eligibleReviewers.map(r=>r.membershipId)).toEqual([4]);
 });

 /** Pre-0023 world with decisions recorded on the bank transaction or on every purpose. */
 function legacyDecisions() {
  const sqlite=new DatabaseSync(':memory:');
  const directory=new URL('../migrations/',import.meta.url);
  for(const file of readdirSync(directory).filter(f=>f.endsWith('.sql') && f<'0023').sort()) sqlite.exec(readFileSync(new URL(file,directory),'utf8'));
  sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('u','u@test','User',0),('v','v@test','Vera',0);
   INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0);
   INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ApproveTransactions"]');
   INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'u',0),(2,1,'v',1,'v',0);
   INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
   INSERT INTO transactions(id,org_id,pocket_id,txn_date,amount_minor,status,approved_by_membership_id,approved_at,approval_note,created_at,updated_at) VALUES
    (1,1,1,'2026-01-01',-100,'approved',2,5000,'Fine',0,0),
    (2,1,1,'2026-01-02',-100,'changes_requested',NULL,NULL,'Need receipt',0,0),
    (3,1,1,'2026-01-03',-100,'pending',NULL,NULL,'',0,0),
    (4,1,1,'2026-01-04',-100,'pending',NULL,NULL,'',0,0);
   INSERT INTO purposes(id,org_id,name,kind,notes,status,approved_by_membership_id,approved_at,created_by_membership_id,created_at,updated_at) VALUES
    (1,1,'Done','expense','Ready','approved',2,7000,1,0,0),(2,1,'Half','expense','Ready','approved',2,7000,1,0,0),(3,1,'Open','expense','Ready','pending',NULL,NULL,1,0,0);
   INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,3,1,100,0),(1,4,2,50,0),(1,4,3,50,0);`);
  sqlite.exec(readFileSync(new URL('0023_expense_reviews.sql',directory),'utf8'));
  // Then the rest of the chain, so the service reads the current schema (0028: expense_review_claims).
  for(const file of readdirSync(directory).filter(f=>f.endsWith('.sql') && f>'0024').sort()) sqlite.exec(readFileSync(new URL(file,directory),'utf8'));
  return sqlite;
 }
 it('H2: legacy approved and changes_requested transactions keep their decision; fully approved allocated expenses derive approved',async()=>{
  const sqlite=legacyDecisions();const db=wrapSqlite(sqlite);
  expect(await expenseReview(db,1,1,[1])).toMatchObject({state:'approved',decision:{outcome:'approved',decidedAt:new Date(5000).toISOString(),decidedBy:{membershipId:2},note:'Fine'},viewerCanDecide:false});
  expect(await expenseReview(db,1,2,[1])).toMatchObject({state:'changes_requested',decision:{outcome:'changes_requested',note:'Need receipt'}});
  expect(await expenseReview(db,1,3,[1])).toMatchObject({state:'approved',decision:{outcome:'approved',decidedBy:{membershipId:2}}});
  // One purpose still pending: nothing to carry forward.
  expect(await expenseReview(db,1,4,[1])).toMatchObject({state:'needs_details',decision:null});
  const rows=await readListData(db,1,{membershipIds:[1]});
  expect(rows.entries.filter(e=>[1,2,3,4].includes(e.id)).sort((a,b)=>a.id-b.id).map(e=>e.status)).toEqual(['approved','changes_requested','approved','needs_details']);
  sqlite.close();
 });

 it('M3: re-saving identical allocations does not un-approve the expense',async()=>{
  const {db,ctx}=await approvedWorld();
  const t=await db.prepare('SELECT revision FROM transactions WHERE id=1').first<{revision:number}>();
  const form=new FormData();form.set('revision',String(t!.revision));form.set('responsible_member_id','1');
  for(const [purpose,minor,member] of [[1,50,''],[2,50,'']] as const){form.append('alloc_purpose[]',String(purpose));form.append('alloc_amount[]',String(minor/100));form.append('alloc_member[]',member);}
  expect(isRedirect(await saveAllocations(ctx(1),1,form).catch(e=>e))).toBe(true);
  expect((await expenseReview(db,1,1,[3])).state).toBe('approved');
  expect(await db.prepare("SELECT status FROM purposes WHERE id=1").first()).toEqual({status:'approved'});
 });
 it('M3: non-material allocation and evidence row updates keep the approval; material ones reopen it',async()=>{
  for(const [edit,stays] of [
   ['UPDATE allocations SET amount_minor=amount_minor,responsible_membership_id=responsible_membership_id',true],
   ["UPDATE documents SET purpose_id=1,transaction_id=NULL WHERE kind='evidence'",true],
   ["UPDATE documents SET superseded=1 WHERE kind='evidence'",false],
   ['UPDATE allocations SET amount_minor=49 WHERE purpose_id=1',false]
  ] as const) {
   const w=world();
   w.sqlite.exec("INSERT INTO documents(org_id,transaction_id,kind,r2_key,filename,size_bytes,uploaded_by_membership_id,created_at) VALUES(1,1,'evidence','proof','receipt.pdf',5,1,0)");
   const r=await w.submit();await decideExpense(w.ctx(3),1,r.revision!,'OK',false);
   w.sqlite.exec(edit);
   expect((await expenseReview(w.db,1,1,[3])).state==='approved',edit).toBe(stays);
  }
 });

 it('M4: approval rechecks that responsibles are still active; changes can still be requested',async()=>{
  const {db,sqlite,ctx,submit}=world();const r=await submit();
  sqlite.exec('UPDATE memberships SET removed_at=1 WHERE id=2');
  await expect(decideExpense(ctx(3),1,r.revision!,'OK',false)).rejects.toMatchObject({status:400});
  expect(await db.prepare("SELECT COUNT(*) AS n FROM transaction_audit WHERE action='approved'").first()).toEqual({n:0});
  expect((await decideExpense(ctx(3),1,r.revision!,'Reassign first',true)).decision?.outcome).toBe('changes_requested');
 });
 it('M4: the atomic guard rejects approval when a responsible is removed or the transaction suppressed mid-flight',async()=>{
  for(const change of ['UPDATE memberships SET removed_at=1 WHERE id=2','UPDATE transactions SET suppressed=1 WHERE id=1']) {
   const {db,sqlite,ctx,submit}=world();const r=await submit();const batch=db.batch.bind(db);
   db.batch=statements=>{sqlite.exec(change);return batch(statements);};
   await expect(decideExpense(ctx(3),1,r.revision!,'OK',false)).rejects.toMatchObject({status:409});
   expect(await db.prepare("SELECT COUNT(*) AS n FROM transaction_audit WHERE action='approved'").first()).toEqual({n:0});
  }
 });
 it('M4: a suppressed transaction cannot be decided even when its request is still open',async()=>{
  const {db,sqlite,ctx,submit}=world();const r=await submit();
  sqlite.exec('UPDATE transactions SET suppressed=1 WHERE id=1');
  for(const changes of [false,true]) await expect(decideExpense(ctx(3),1,r.revision!,'Note',changes)).rejects.toMatchObject({status:409});
  expect((await expenseReview(db,1,1,[3])).decision).toBeNull();
 });
});

describe('My work totals and viewer scoping',()=>{
 const tenantOf=(w:ReturnType<typeof world>,id=1)=>({...w.ctx(id),permissions:new Set<Permission>(),can:(p:Permission)=>['ViewTransactions','DocumentTransactions','ApproveTransactions','ImportStatements'].includes(p)});
 const total=(t:Awaited<ReturnType<typeof myWork>>)=>t.explain.length+t.ready.length+t.review.length+t.imports.length;
 it('layout count equals the My work page totals for every member across mixed fixtures',async()=>{
  const w=world();
  w.sqlite.exec(`INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES(10,1,1,'2026-02-01','Income A',500,NULL,0,0),(11,1,1,'2026-02-02','Income B',700,NULL,0,0),(12,1,1,'2026-02-03','Loose expense',-300,3,0,0);
  INSERT INTO import_batches(org_id,pocket_id,filename,status,created_by_membership_id,created_at) VALUES(1,1,'a.csv','parsed',1,0)`);
  const states=[await Promise.all([1,2,3,4].map(async id=>[await myWork(tenantOf(w,id)),await myWorkCount(tenantOf(w,id))] as const))];
  await w.submit(2);
  states.push(await Promise.all([1,2,3,4].map(async id=>[await myWork(tenantOf(w,id)),await myWorkCount(tenantOf(w,id))] as const)));
  for(const round of states) for(const [page,count] of round) expect(count).toBe(total(page));
  expect(states[1]!.map(([,count])=>count).some(count=>count>0)).toBe(true);
 });
 it('computes the count with a bounded number of queries regardless of income rows',async()=>{
  const w=world();
  const run=async()=>{ let n=0; const prepare=w.db.prepare; w.db.prepare=((sql:string)=>{n++;return prepare(sql);}) as typeof w.db.prepare; await myWorkCount(tenantOf(w)); w.db.prepare=prepare; return n; };
  const before=await run();
  for(let i=0;i<40;i++) w.sqlite.exec(`INSERT INTO transactions(org_id,pocket_id,txn_date,counterparty,amount_minor,created_at,updated_at) VALUES(1,1,'2026-03-01','Gift ${i}',100,0,0)`);
  expect(await run()).toBe(before);
  expect(before).toBeLessThanOrEqual(12);
 });
 it('only counts expenses the viewer submitted or is responsible for as awaiting review by someone else',async()=>{
  const w=world();
  w.sqlite.exec(`INSERT INTO roles(id,org_id,name,permissions) VALUES(2,1,'Viewer','["ViewTransactions"]'); UPDATE memberships SET role_id=2 WHERE id IN (3,4)`);
  await w.submit(2);
  const alice=await myWork(tenantOf(w,1)), budi=await myWork(tenantOf(w,2));
  expect(alice.waiting.map(t=>t.id)).toEqual([1]);
  expect(budi.waiting.map(t=>t.id)).toEqual([1]);
  expect((await myWork(tenantOf(w,3))).waiting).toEqual([]);
  expect((await myWork(tenantOf(w,4))).waiting).toEqual([]);
 });
});

describe('manual entry bank ID',()=>{
 const form=(extra:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries({pocket_id:'1',direction:'out',amount:'1000',date:'2026-04-01',counterparty:'Shop',responsible_member_id:'2',...extra}))f.set(k,v);return f;};
 it('inserts the bank ID with the row and answers a unique conflict without leaving a row behind',async()=>{
  const {db,ctx}=world();
  const created=await createTransaction(ctx(1),form({bank_id:'BANK-1'})).catch(e=>e);
  expect(isRedirect(created)).toBe(true);
  const row=await db.prepare("SELECT id,bank_id FROM transactions WHERE counterparty='Shop'").first<{id:number;bank_id:string}>();
  expect(row?.bank_id).toBe('BANK-1');
  expect(created.location).toContain(`/transactions/${row!.id}?tab=allocations`);
  expect((await db.prepare('SELECT COUNT(*) AS n FROM responsible_history WHERE transaction_id=?1').bind(row!.id).first<{n:number}>())?.n).toBe(1);
  const before=await db.prepare('SELECT COUNT(*) AS n FROM transactions').first<{n:number}>();
  await expect(createTransaction(ctx(1),form({bank_id:'BANK-1',counterparty:'Other'}))).rejects.toBeInstanceOf(DuplicateBankIdError);
  expect((await db.prepare('SELECT COUNT(*) AS n FROM transactions').first<{n:number}>())?.n).toBe(before?.n);
  const blank=await createTransaction(ctx(1),form({direction:'in',responsible_member_id:'',counterparty:'Gift'})).catch(e=>e);
  expect(blank.location).toContain('?msg=Created');
 });
});

/**
 * Rule 5 (ADR 0001 amendment): approval through approved reimbursement claims.
 * Alice (1) approved both claims, so she is responsible for both claim purposes, and she is also the
 * payout's responsible member and its submitter: accepted, still a claims round. Eka (5) is the claimant
 * and a member. Budi (2) and Citra (3) are independent reviewers.
 */
function claimsWorld(opts:{bankMinor?:number;allocations?:[number,number][]}={}) {
 const {db,sqlite}=testDatabase();
 const allocations=opts.allocations ?? [[11,100000],[12,50000]];
 sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('a','a@test','Alice',0),('b','b@test','Budi',0),('c','c@test','Citra',0),('d','d@test','Dewi',0),('e','e@test','Eka',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'demo','Demo',0),(2,'other','Other',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Reviewer','["ViewTransactions","DocumentTransactions","ApproveTransactions"]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'a',1,'alice',0),(2,1,'b',1,'budi',0),(3,1,'c',1,'citra',0),(5,1,'e',1,'eka',0);
 INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1);
 INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,amount_minor,responsible_membership_id,created_at,updated_at) VALUES
  (10,1,1,'2026-02-01','Eka payout',${-(opts.bankMinor ?? 150000)},1,0,0),(20,1,1,'2026-02-02','Other expense',-30000,1,0,0);
 INSERT INTO claims(id,claimant_user_id,amount_minor,purchase_date,description,status,org_id,purpose_id,decided_by_membership_id,submitted_at,created_at,updated_at) VALUES
  (1,'e',100000,'2026-01-20','Snacks','approved',1,NULL,1,0,0,0),(2,'e',50000,'2026-01-21','Banner','paid',1,NULL,1,0,0,0),(3,'e',40000,'2026-01-22','Taxi','declined',NULL,NULL,NULL,0,0,0);
 INSERT INTO purposes(id,org_id,name,kind,notes,created_by_membership_id,created_at,updated_at,claim_id) VALUES
  (11,1,'Reimburse: Snacks','expense','Snacks for the meetup',1,0,0,1),(12,1,'Reimburse: Banner','expense','Banner print',1,0,0,2),
  (13,1,'Supplies','expense','Printer paper',1,0,0,NULL),(14,1,'Reimburse: Taxi','expense','Taxi',1,0,0,3);
 UPDATE claims SET purpose_id=10+id WHERE id IN (1,2);
 INSERT INTO purpose_responsibles(purpose_id,membership_id,since) VALUES(11,1,0),(12,1,0),(13,1,0),(14,1,0);`);
 for(const [purposeId,amountMinor] of allocations) sqlite.prepare('INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,10,?,?,0)').run(purposeId,amountMinor);
 const members=([[1,'a','Alice'],[2,'b','Budi'],[3,'c','Citra'],[5,'e','Eka']] as const).map(([id,user_id,name])=>({id,org_id:1,user_id,name,email:user_id+'@test',role_id:1,handle:user_id,created_at:0,removed_at:null,invited:0}));
 const ctx=(id=1):TxnCtx=>{
  const member=members.find(m=>m.id===id)!;
  return {db,org:{id:1,slug:'demo',name:'Demo',is_synthetic:1,notification_cutoff_date:null,notification_revision:0,created_at:0,creator_membership_id:1,notifications_enabled:0,income_explanation_role_id:null,logo_key:null,logo_content_type:null,logo_filename:null,logo_size_bytes:null,logo_width:null,logo_height:null,logo_updated_at:null,logo_updated_by:null},
   user:{id:member.user_id,name:member.name,email:member.email,google_sub:null,picture:null,is_platform_admin:0,created_at:0},memberRows:members,
   roleRows:[{id:1,org_id:1,name:'Reviewer',permissions:'["ViewTransactions","DocumentTransactions","ApproveTransactions"]'}],can:()=>true,
   env:{DB:db,DOCUMENTS:{put:async()=>undefined,get:async()=>null,delete:async()=>undefined}},config:{secret:'test',localDev:true,googleClientId:null},session:{uid:member.user_id,csrf:'test',exp:9999999999}};
 };
 async function trySubmit(id=1):Promise<unknown> {
  const t=sqlite.prepare('SELECT revision FROM transactions WHERE id=10').get() as {revision:number};
  const form=new FormData();form.set('revision',String(t.revision));
  return submitDocumentation(ctx(id),10,form).catch(e=>e);
 }
 async function submit(id=1) {
  const result=await trySubmit(id);
  expect(isRedirect(result),JSON.stringify(result)).toBe(true);
  return expenseReview(db,1,10,[id]);
 }
 const request=()=>sqlite.prepare('SELECT basis,outcome,decided_by_membership_id,transfer_fee_minor,note FROM expense_review_requests WHERE transaction_id=10 AND invalidated_at IS NULL').get();
 const links=()=>sqlite.prepare('SELECT claim_id FROM expense_review_claims ORDER BY claim_id').all().map(r=>(r as {claim_id:number}).claim_id);
 return {db,sqlite,ctx,trySubmit,submit,request,links};
}
const expectSubmitRejected=(result:unknown,message:RegExp)=>{
 expect(isHttpError(result),JSON.stringify(result)).toBe(true);
 expect((result as {status:number}).status).toBe(400);
 expect((result as {body:{message:string}}).body.message).toMatch(message);
};

describe('approval through reimbursement claims (rule 5)',()=>{
 it('approves an exactly matching payout through its claims, with no reviewer decision, even when the claim approver submits and is responsible',async()=>{
  const w=claimsWorld();
  expect(await claimCoverage(w.db,1,10)).toEqual({covered:true,reason:'covered',claimIds:[1,2],transferFeeMinor:0});
  const review=await w.submit(1);
  expect(review).toMatchObject({state:'approved',viewerCanDecide:false,requestedBy:{membershipId:1},decision:{outcome:'approved',decidedBy:null,note:'',basis:'claims',claimIds:[1,2],transferFeeMinor:0}});
  expect(Date.parse(review.decision!.decidedAt)).toBeGreaterThan(0);
  expect(w.request()).toEqual({basis:'claims',outcome:'approved',decided_by_membership_id:null,transfer_fee_minor:0,note:''});
  expect(w.links()).toEqual([1,2]);
  expect(w.sqlite.prepare('SELECT status,approved_by_membership_id FROM transactions WHERE id=10').get()).toEqual({status:'approved',approved_by_membership_id:null});
  expect(w.sqlite.prepare('SELECT id,status FROM purposes WHERE id IN (11,12) ORDER BY id').all()).toEqual([{id:11,status:'approved'},{id:12,status:'approved'}]);
  expect(w.sqlite.prepare("SELECT COUNT(*) AS n FROM transaction_audit WHERE transaction_id=10 AND action='approved'").get()).toEqual({n:1});
  expect(w.sqlite.prepare("SELECT action FROM audit_events WHERE target='transaction:10' ORDER BY id").all().map(r=>(r as {action:string}).action)).toContain('transaction.approved_through_claims');
  // One decision per expense: nobody can decide it again.
  await expect(decideExpense(w.ctx(2),10,review.revision!,'again',false)).rejects.toMatchObject({status:409});
  // Approved claims are in the queue of nobody.
  expect(await expenseReviewQueue(w.db,1,[2])).toEqual([]);
 });
 it('accepts a transfer fee from 0 up to exactly Rp 6,500 and records it',async()=>{
  const w=claimsWorld({bankMinor:150000+650000});
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:true,transferFeeMinor:650000});
  expect((await w.submit()).decision).toMatchObject({basis:'claims',transferFeeMinor:650000,decidedBy:null});
  expect(w.request()).toMatchObject({basis:'claims',transfer_fee_minor:650000});
  const small=claimsWorld({bankMinor:150001});
  expect((await small.submit()).decision).toMatchObject({basis:'claims',transferFeeMinor:1});
 });
 it('rejects submission when the remainder is one minor unit above the fee allowance (exactness applies again)',async()=>{
  const w=claimsWorld({bankMinor:150000+650001});
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'fee_too_high',transferFeeMinor:650001});
  expectSubmitRejected(await w.trySubmit(),/must add up to/);
  expect(w.request()).toBeUndefined();
 });
 it('does not cover a payout below the claims total',async()=>{
  const w=claimsWorld({bankMinor:149999});
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'below_claims_total',transferFeeMinor:-1});
  expectSubmitRejected(await w.trySubmit(),/must add up to/);
 });
 it('partial coverage (allocation below its claim amount) falls back to a normal review excluding the claim approver and the claimant',async()=>{
  const w=claimsWorld({bankMinor:90000,allocations:[[11,90000]]});
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'amount_mismatch',claimIds:[1]});
  const review=await w.submit(2);
  expect(review).toMatchObject({state:'pending_review',decision:null});
  expect(w.request()).toMatchObject({basis:'reviewer',outcome:null});
  expect(w.links()).toEqual([]);
  expect(review.eligibleReviewers.map(r=>r.membershipId)).toEqual([2,3]);
  expect(review.excludedReviewers).toEqual([
   {membershipId:1,displayName:'Alice',excludedReason:'responsible_for_purpose',purposeIds:[11]},
   {membershipId:5,displayName:'Eka',excludedReason:'claimant_of_claim_purpose',purposeIds:[11]}
  ]);
  expect((await expenseReview(w.db,1,10,[5])).viewerIneligibleReason).toBe('claimant_of_claim_purpose');
  await expect(decideExpense(w.ctx(5),10,review.revision!,'mine',false)).rejects.toMatchObject({status:403});
  expect((await decideExpense(w.ctx(3),10,review.revision!,'OK',false)).decision).toMatchObject({basis:'reviewer',decidedBy:{membershipId:3},claimIds:[],transferFeeMinor:0});
 });
 it('only one of two claims allocated, remainder above the fee: rejected, not covered',async()=>{
  const w=claimsWorld({bankMinor:100000+700000,allocations:[[11,100000]]});
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'fee_too_high',transferFeeMinor:700000});
  expectSubmitRejected(await w.trySubmit(),/must add up to/);
 });
 it('mixed claim and non-claim purposes get a normal review, and never the fee allowance',async()=>{
  const exact=claimsWorld({bankMinor:130000,allocations:[[11,100000],[13,30000]]});
  expect(await claimCoverage(exact.db,1,10)).toMatchObject({covered:false,reason:'non_claim_purpose',claimIds:[1]});
  const review=await exact.submit();
  expect(review).toMatchObject({state:'pending_review'});
  expect(review.excludedReviewers.find(r=>r.membershipId===5)).toMatchObject({excludedReason:'claimant_of_claim_purpose',purposeIds:[11]});
  const fee=claimsWorld({bankMinor:131000,allocations:[[11,100000],[13,30000]]});
  expectSubmitRejected(await fee.trySubmit(),/must add up to/);
 });
 it('a claim that is not approved, or owned by another organization, does not cover',async()=>{
  const declined=claimsWorld({bankMinor:40000,allocations:[[14,40000]]});
  expect(await claimCoverage(declined.db,1,10)).toMatchObject({covered:false,reason:'claim_not_approved'});
  expect(await declined.submit()).toMatchObject({state:'pending_review'});
  const foreign=claimsWorld();
  foreign.sqlite.exec('UPDATE claims SET org_id=2 WHERE id=2');
  expect(await claimCoverage(foreign.db,1,10)).toMatchObject({covered:false,reason:'claim_not_approved'});
  expect(await foreign.submit()).toMatchObject({state:'pending_review'});
 });
 it('a claim purpose also fed by another expense does not cover',async()=>{
  const w=claimsWorld();
  w.sqlite.exec('UPDATE transactions SET amount_minor=-1 WHERE id=20; INSERT INTO allocations(org_id,transaction_id,purpose_id,amount_minor,created_at) VALUES(1,20,12,1,0)');
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'purpose_shared'});
  expect(await w.submit()).toMatchObject({state:'pending_review'});
 });
 it('suppressed payouts and responsibility gaps do not cover',async()=>{
  const w=claimsWorld();
  w.sqlite.exec('UPDATE transactions SET suppressed=1 WHERE id=10');
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'suppressed'});
  const g=claimsWorld();
  g.sqlite.exec('UPDATE pockets SET owner_membership_id=2; UPDATE memberships SET removed_at=1 WHERE id=1');
  expect(await claimCoverage(g.db,1,10)).toMatchObject({covered:false,reason:'responsibility_gap'});
  expect(await claimCoverage(g.db,1,999)).toMatchObject({covered:false,reason:'not_expense'});
  const none=claimsWorld({allocations:[]});
  expect(await claimCoverage(none.db,1,10)).toMatchObject({covered:false,reason:'no_allocations'});
 });
 it('a material edit reopens a claims round; resubmission re-approves only while still covered',async()=>{
  const w=claimsWorld({bankMinor:150500});
  const first=await w.submit();
  expect(first.decision).toMatchObject({basis:'claims',transferFeeMinor:500});
  w.sqlite.exec("UPDATE purposes SET notes='Snacks for the meetup (edited)' WHERE id=11");
  expect(await expenseReview(w.db,1,10,[1])).toMatchObject({state:'needs_details',decision:null,requestId:null});
  expect(w.sqlite.prepare('SELECT status FROM transactions WHERE id=10').get()).toEqual({status:'pending'});
  const second=await w.submit();
  expect(second).toMatchObject({state:'approved',decision:{basis:'claims',transferFeeMinor:500}});
  expect(second.requestId).not.toBe(first.requestId);
  // Re-pointing an allocation's amount breaks coverage: the round reopens and the next one is a normal review.
  w.sqlite.exec('UPDATE allocations SET amount_minor=50500 WHERE purpose_id=12');
  expect((await expenseReview(w.db,1,10,[1])).decision).toBeNull();
  expect(await claimCoverage(w.db,1,10)).toMatchObject({covered:false,reason:'amount_mismatch'});
  const third=await w.submit(2);
  expect(third).toMatchObject({state:'pending_review',decision:null});
  expect(third.excludedReviewers.map(r=>[r.membershipId,r.excludedReason])).toEqual([[1,'responsible_for_purpose'],[5,'claimant_of_claim_purpose']]);
  // The earlier claims rounds stay in history with their links.
  expect(w.sqlite.prepare("SELECT COUNT(*) AS n FROM expense_review_requests WHERE transaction_id=10 AND basis='claims' AND invalidated_at IS NOT NULL").get()).toEqual({n:2});
 });
 it('re-checks coverage inside the write: a fee-bearing submission aborts, an exact one falls back to a normal round',async()=>{
  for(const [bankMinor,expectApproved] of [[150300,false],[150000,true]] as const) {
   const w=claimsWorld({bankMinor});
   const batch=w.db.batch.bind(w.db);let raced=false;
   w.db.batch=async statements=>{ if(!raced){raced=true;w.sqlite.exec("UPDATE claims SET status='declined',purpose_id=NULL WHERE id=2");} return batch(statements); };
   const result=await w.trySubmit();
   if(!expectApproved) {
    expect(isHttpError(result) && (result as {status:number}).status).toBe(409);
    expect(w.request()).toBeUndefined();
    expect(w.sqlite.prepare("SELECT status FROM purposes WHERE id=11").get()).toEqual({status:'pending'});
   } else {
    expect(isRedirect(result)).toBe(true);
    expect(w.request()).toMatchObject({basis:'reviewer',outcome:null});
    expect(w.links()).toEqual([]);
   }
  }
 });
 it('the transaction page allows submitting a covered payout with a fee remainder, and not an uncovered one',async()=>{
  const covered=claimsWorld({bankMinor:150000+650000});
  expect((await txnDetail(covered.ctx(1),10)).can.submit).toBe(true);
  const over=claimsWorld({bankMinor:150000+650001});
  expect((await txnDetail(over.ctx(1),10)).can.submit).toBe(false);
 });
 it('the claims decision and the claimant exclusion satisfy the MCP review contract',async()=>{
  const w=claimsWorld({bankMinor:150200});
  expect(validate(reviewSchema,await w.submit())).toEqual([]);
  const n=claimsWorld({bankMinor:90000,allocations:[[11,90000]]});
  const pending=await n.submit();
  expect(validate(reviewSchema,await expenseReview(n.db,1,10,[5]))).toEqual([]);
  expect(validate(reviewSchema,await decideExpense(n.ctx(2),10,pending.revision!,'OK',false))).toEqual([]);
 });
});
