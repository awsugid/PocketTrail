import {it,expect} from 'vitest';
import {mcpMessage,mcpOutput,type Credential} from '../src/lib/server/mcp';
import {testDatabase} from './helpers/sqlite';
import {filteredLedgerPage} from '../src/lib/server/ledger';
import {parseListFilters} from '../src/lib/server/list_filters';
import {MCP_SCOPES} from '../src/lib/server/mcp_oauth';
import {GET as metadata} from '../src/routes/.well-known/[metadata]/+server';
import {GET as challenge} from '../src/routes/mcp/+server';

it('masks MCP account text recursively, preserves identifiers, numeric amounts and pagination count',()=>{
 const input={total:1,page:1,selection:{page:9999,minMinor:100,maxMinor:200},entries:[{id:123456789,bankId:'123456789012',amountMinor:-123456789,balanceMinor:200,amountLabel:'Rp 1',counterparty:{name:'Vendor 12345678',bankAccount:'123456789012'},notes:'1234567 12345678 987654321',allocations:[{amountMinor:20}]}],filterOptions:{actors:[{pattern:'123456789'}]}};
 const output=mcpOutput(input);
 expect(output).toMatchObject({total:1,page:1,selection:{page:1,minMinor:100,maxMinor:200},entries:[{id:123456789,bankId:'123456789012',amountMinor:123456789,direction:'out',counterparty:{name:'Vendor •••• 5678',bankAccount:'•••• 9012'},notes:'1234567 •••• 5678 •••• 4321'}],filterOptions:{actors:[{pattern:'•••• 6789'}]}});
 expect(output.entries[0]).not.toHaveProperty('amountLabel');
 expect(input.entries[0]!.counterparty.bankAccount).toBe('123456789012');
});

it('returns explicit missing/foreign transaction errors, derived detail status and common summary',async()=>{
 const {db,sqlite}=testDatabase();
 sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('u','u@test','User',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0),(2,'two','Two',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Member','[]'),(2,2,'Member','[]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'user',0),(2,2,'u',2,'user',0);
 INSERT INTO pockets(id,org_id,name,owner_membership_id) VALUES(1,1,'Main',1),(2,2,'Other',2);
 INSERT INTO transactions(id,org_id,pocket_id,txn_date,counterparty,bank_id,amount_minor,balance_minor,explanation,status,responsible_membership_id,created_at,updated_at) VALUES
 (1,1,1,'2026-01-01','Shop / Jago 1234567890','123456789012',-10000,20000,'Account 1234567890','pending',1,0,0),
 (2,1,1,'2026-01-02','Sponsor','B2',5000,25000,'Donation','pending',1,0,0),
 (3,2,2,'2026-01-03','Secret','B3',-999,0,'','pending',1,0,0);`);
 const credential:Credential={orgSlug:'one',clientId:'test',tokenHash:'',expiresAt:Date.now()+60000,audience:'https://test/mcp'};
 const call=async(name:string,args={})=>(await mcpMessage(db,credential,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}) as any).result;
 for(const id of [3,999999999])expect(await call('transaction_details',{id})).toEqual({isError:true,content:[{type:'text',text:'Transaction not found'}]});
 const detail=JSON.parse((await call('transaction_details',{id:1})).content[0].text).data;
 expect(detail).toMatchObject({amountMinor:10000,direction:'out',status:'needs_details',statusLabel:'Needs details',tone:'none',responsibles:[{id:1}],allocations:[],unallocatedMinor:10000,revision:0,tags:[],explanation:'Account •••• 7890',bankId:'123456789012',counterparty:{bankAccount:'•••• 7890'}});
 const summary=JSON.parse((await call('finance_summary')).content[0].text).data;
 const page=await filteredLedgerPage(db,1,parseListFilters(new URLSearchParams('page=9999')),{membershipIds:[]});
 expect(page.selection.page).toBe(page.page);
 expect(page.selection.page).toBe(1);
 expect(summary).toEqual(mcpOutput(page.summary));
 expect(summary).toMatchObject({incomeMinor:5000,expenseMinor:10000,netMinor:-5000,closingBalanceMinor:25000,needsActionAmountMinor:0});
 const filtered=await filteredLedgerPage(db,1,parseListFilters(new URLSearchParams('dir=out&page=2')),{membershipIds:[]});
 expect(filtered.selection.page).toBe(1);
 expect(mcpOutput(filtered.summary).closingBalanceMinor).toBe(20000);
});

it('advertises all scopes in metadata; the initial challenge asks only for the finance scopes (claim scopes are opt-in)',async()=>{
 const finance=['finance:read','purposes:read','income:write','tags:write','purposes:write'],scopes=[...finance,'claims:read','claims:write'];
 expect([...MCP_SCOPES].sort()).toEqual([...scopes].sort());
 for(const name of ['oauth-protected-resource','oauth-authorization-server']){
  const response=metadata({params:{metadata:name},url:new URL('https://test/.well-known/'+name)} as any) as Response;
  expect((await response.json()).scopes_supported.sort()).toEqual([...scopes].sort());
 }
 const {db}=testDatabase();
 const response=await challenge({url:new URL('https://test/mcp'),request:new Request('https://test/mcp'),platform:{env:{DB:db}}} as any);
 expect(response.status).toBe(401);
 expect(response.headers.get('www-authenticate')).toContain('scope="finance:read purposes:read income:write tags:write purposes:write"');
});

it('finance_summary pocket reports money in minor units and a human-readable as-of timestamp, never an epoch number in a money field',async()=>{
 const {db,sqlite}=testDatabase();
 sqlite.exec(`INSERT INTO users(id,email,name,created_at) VALUES('u','u@test','User',0);
 INSERT INTO organizations(id,slug,name,created_at) VALUES(1,'one','One',0);
 INSERT INTO roles(id,org_id,name,permissions) VALUES(1,1,'Member','[]');
 INSERT INTO memberships(id,org_id,user_id,role_id,handle,created_at) VALUES(1,1,'u',1,'user',0);
 INSERT INTO pockets(id,org_id,name,opening_balance_minor,owner_membership_id) VALUES(1,1,'Main',1000000,1);`);
 // 120 realistic bank rows over several months with a running balance in the large Rupiah range.
 let balance=1000000,income=0,expense=0;
 const stmt=sqlite.prepare("INSERT INTO transactions(id,org_id,pocket_id,txn_date,txn_time,counterparty,bank_id,amount_minor,balance_minor,explanation,status,responsible_membership_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
 let last='';
 for(let i=1;i<=120;i++){
  const amount=i%4===0?250000000+i*100:-(1500000+i*7300);
  balance+=amount;if(amount>0)income+=amount;else expense+=-amount;
  const day=String(1+Math.floor((i-1)/4)).padStart(2,'0'),month=String(1+Math.floor((i-1)/120*4)).padStart(2,'0');
  last=`2026-${month}-${day}T${String(8+(i-1)%4).padStart(2,'0')}:00:00+07:00`;
  stmt.run(i,1,1,`2026-${month}-${day}`,`${String(8+(i-1)%4).padStart(2,'0')}:00:00`,'Vendor '+i,'B'+i,amount,balance,'x','pending',1,0,0);
 }
 const credential:Credential={orgSlug:'one',clientId:'test',tokenHash:'',expiresAt:Date.now()+60000,audience:'https://test/mcp'};
 const call=async(name:string,args={})=>(await mcpMessage(db,credential,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}) as any).result;
 const summary=JSON.parse((await call('finance_summary')).content[0].text).data;
 // Money fields are plain integers in minor units and agree with each other.
 expect(summary).toMatchObject({incomeMinor:income,expenseMinor:expense,netMinor:income-expense,closingBalanceMinor:balance});
 expect(summary.pocket.balanceMinor).toBe(balance);
 expect(summary.pocket.balanceMinor).toBe(summary.closingBalanceMinor);
 // The as-of moment is an ISO instant naming the latest transaction, not a number that looks like money.
 expect(typeof summary.pocket.balanceReportedAt).toBe('string');
 expect(new Date(summary.pocket.balanceReportedAt).getTime()).toBe(Date.parse(last));
 expect(summary.pocket).not.toHaveProperty('balanceAfter');
 expect(summary.pocket).not.toHaveProperty('balance');
 // Filtered views: closing balance follows the latest matching row; pocket balance stays the pocket's current balance.
 const outOnly=mcpOutput((await filteredLedgerPage(db,1,parseListFilters(new URLSearchParams('dir=out')),{membershipIds:[]})).summary);
 expect(outOnly).toMatchObject({incomeMinor:0,expenseMinor:expense,netMinor:-expense,closingBalanceMinor:balance-(250000000+120*100)});
 expect(outOnly.pocket.balanceMinor).toBe(balance);
});
