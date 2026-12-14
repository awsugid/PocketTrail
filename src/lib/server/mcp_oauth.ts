import { error } from '@sveltejs/kit';
import { createHash } from 'node:crypto';
import { bindings, requireMember, requireLogin, type CtxEvent, type TenantContext } from './auth';
import { userTenantContexts } from './cross_org_work';
import { hashToken, encodeToken } from './tokens';
import { qAll, qOne, nowMs } from './db';
import * as m from '#lib/paraglide/messages.js';
export const MCP_SCOPES=['finance:read','purposes:read','income:write','tags:write','purposes:write','claims:read','claims:write','projects:read','projects:write'] as const;
/** What the 401 challenge asks for: every supported scope, including the reimbursement-claim scopes (`claims:read`, `claims:write`) and the project scopes (`projects:read`, `projects:write`), so a new connection offers those tools by default. The consent screen lists each scope and the user can still decline them; none of them can approve, decline or pay a claim. Existing grants keep the scopes they were consented with. */
export const MCP_CHALLENGE_SCOPES=MCP_SCOPES;
export interface OAuthClient {clientId:string;name:string;redirectUris:string[];scopes:string[]}
export function oauthClients(config:string|undefined):OAuthClient[]{
 // Private administrator trust config: all callbacks under one client ID must
  // belong to that client's trusted operator. Multiple exact callbacks are valid.
  try { const v=JSON.parse(config ?? '[]');return Array.isArray(v)?v.filter(c=>c && typeof c.clientId==='string' && c.clientId.length>0 && typeof c.name==='string' && c.name.length>0 && Array.isArray(c.redirectUris) && c.redirectUris.length>0 && c.redirectUris.every((u:unknown)=>typeof u==='string' && validRedirect(u)) && Array.isArray(c.scopes) && c.scopes.every((s:string)=>MCP_SCOPES.includes(s as any))):[];}catch{return [];}
}
function validRedirect(raw:string){try{const u=new URL(raw);return !u.hash && !u.username && !u.password && (u.protocol==='https:' || (u.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(u.hostname)));}catch{return false;}}
export async function authorizationRequest(event:CtxEvent){
 const p=event.url.searchParams,client=await resolveOAuthClient(p.get('client_id') ?? '',bindings(event.platform).MCP_OAUTH_CLIENTS);
 const redirectUri=p.get('redirect_uri') ?? '',resource=p.get('resource') ?? '',challenge=p.get('code_challenge') ?? '',state=p.get('state') ?? '';
 const scopes=(p.get('scope') ?? 'finance:read').split(' ').filter(Boolean);
 if(!client || !client.redirectUris.some(uri=>redirectMatches(uri,redirectUri)) || p.get('response_type')!=='code' || p.get('code_challenge_method')!=='S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || state.length<16 || state.length>2048 || resource!==event.url.origin+'/mcp' || !scopes.length || scopes.some(s=>!client.scopes.includes(s))) throw error(400,{message:m.oauth_error_invalid_request(),kind:'oauth-invalid'});
 if(event.url.protocol!=='https:' && !['localhost','127.0.0.1'].includes(event.url.hostname))throw error(403,m.oauth_error_https());
  return {client,redirectUri,resource,challenge,state,scopes:[...new Set(scopes)].sort()};
}
/** Consent covers every organization the user has joined (evaluated live per
 * request); `org_id` records only the organization the grant was created from.
 * `slug`, when given, must be an org where the user may view transactions. */
export async function issueCode(event:CtxEvent,slug?:string){
 const request=await authorizationRequest(event);
 let ctx:TenantContext;
 if(slug)ctx=await requireMember(event,slug,'ViewTransactions');
 else{
  const login=await requireLogin(event),usable=(await userTenantContexts(login)).filter(c=>c.can('ViewTransactions') && !c.can('ExplainOwnActions'));
  if(!usable.length)throw error(403,m.oauth_error_no_membership());
  ctx=usable[0]!;
 }
 // Scopes describe consent, not authority: current member permissions gate each tool.
 const code=encodeToken(),grant=crypto.randomUUID(),now=nowMs();
 await ctx.db.batch([
 // Reconnecting replaces this user's same-client/scope delegation (all-org grants, and the org-bound grant of the anchor org).
 ctx.db.prepare('UPDATE mcp_grants SET revoked_at=?1 WHERE user_id=?2 AND (all_orgs=1 OR org_id=?3) AND client_id=?4 AND scope=?5 AND revoked_at IS NULL').bind(now,ctx.user.id,ctx.org.id,request.client.clientId,request.scopes.join(' ')),
 ctx.db.prepare('INSERT INTO mcp_grants(id,user_id,org_id,client_id,scope,scope_json,created_at,all_orgs) VALUES(?1,?2,?3,?4,?5,?6,?7,1)').bind(grant,ctx.user.id,ctx.org.id,request.client.clientId,request.scopes.join(' '),JSON.stringify(request.scopes),now),
 ctx.db.prepare('INSERT INTO mcp_codes(code_hash,grant_id,redirect_uri,challenge,resource,expires_at) VALUES(?1,?2,?3,?4,?5,?6)').bind(hashToken(code),grant,request.redirectUri,request.challenge,request.resource,now+120000)
 ]);
 const callback=new URL(request.redirectUri);callback.searchParams.set('code',code);callback.searchParams.set('state',request.state);return callback.href;
}
export function redirectMatches(registered:string,requested:string):boolean {
 if(!validRedirect(requested))return false;
 if(registered===requested)return true;
 const a=new URL(registered),b=new URL(requested);
 if(a.protocol!=='http:' || !['127.0.0.1','[::1]','localhost'].includes(a.hostname))return false;
 // Strip only port, preserving every other byte (including path/query encoding).
 const withoutPort=(raw:string)=>raw.replace(/^(http:\/\/(?:\[::1\]|127\.0\.0\.1|localhost))(?::\d+)?(?=\/|\?|$)/,'$1');
 return a.hostname===b.hostname && withoutPort(registered)===withoutPort(requested);
}
const clientCache=new Map<string,{client:OAuthClient;expires:number}>();
export function validMetadataUrl(raw:string):boolean {
 try {
 const u=new URL(raw),host=u.hostname.replace(/\.$/,'');
 if(u.protocol!=='https:' || u.pathname==='/' || u.hash || u.username || u.password || raw.includes('\\') || /(?:\/|%2f)(?:\.|%2e){1,2}(?:\/|%2f|$)/i.test(raw))return false;
 if(host==='localhost' || host.endsWith('.localhost') || !host.includes('.') || host.includes(':'))return false;
 if(/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
 const parts=host.split('.').map(Number),a=parts[0]!,b=parts[1]!;
 if(a===0 || a===10 || a===127 || a>=224 || a===169&&b===254 || a===172&&b>=16&&b<=31 || a===192&&b===168 || a===100&&b>=64&&b<=127)return false;
 }
 return true;
 }catch{return false;}
}
export async function resolveOAuthClient(id:string,config:string|undefined,fetcher:typeof fetch=fetch):Promise<OAuthClient|null> {
 const registered=oauthClients(config).find(c=>c.clientId===id);if(registered)return registered;
 if(!validMetadataUrl(id))return null;
 const cached=clientCache.get(id);if(cached && cached.expires>nowMs())return cached.client;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
 try {
 const response=await fetcher(id,{redirect:'manual',signal:controller.signal,headers:{accept:'application/json'}});
 if(!response.ok || Number(response.headers.get('content-length'))>5120 || !response.body)return null;
 const reader=response.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try {while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>5120){await reader.cancel();return null;}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 const doc=JSON.parse(new TextDecoder().decode(bytes));
 if(!doc || doc.client_id!==id || typeof doc.client_name!=='string' || !doc.client_name.trim() || doc.client_name.length>200 || doc.token_endpoint_auth_method!=='none' || 'client_secret' in doc || 'client_secret_expires_at' in doc || !Array.isArray(doc.redirect_uris) || !doc.redirect_uris.length || !doc.redirect_uris.every((uri:unknown)=>typeof uri==='string' && validRedirect(uri)))return null;
 const client={clientId:id,name:doc.client_name,redirectUris:doc.redirect_uris,scopes:[...MCP_SCOPES]};
 const control=response.headers.get('cache-control') ?? '',maxAge=Number(control.match(/max-age=(\d+)/i)?.[1] ?? 300);
 if(!/no-store|no-cache/i.test(control) && maxAge>0){if(clientCache.size>=100)clientCache.delete(clientCache.keys().next().value!);clientCache.set(id,{client,expires:nowMs()+Math.min(maxAge,300)*1000});}
 return client;
 }catch(err){console.warn('CIMD fetch failed',id,err instanceof Error?err.message:err);return null;}finally{clearTimeout(timer);}
}
export function pkce(verifier:string){return createHash('sha256').update(verifier).digest('base64url');}
export async function delegatedCredential(event:Pick<CtxEvent,'platform'|'request'|'url'>){
 const raw=event.request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
 if(!raw)return null;
 const env=bindings(event.platform),now=nowMs();
 const token=await qOne<{grant_id:string;user_id:string;org_slug:string;client_id:string;scope:string;expires_at:number;all_orgs:number}>(env.DB,`SELECT g.id AS grant_id,g.user_id,o.slug AS org_slug,g.client_id,g.scope,g.all_orgs,t.expires_at FROM mcp_tokens t JOIN mcp_grants g ON g.id=t.grant_id JOIN organizations o ON o.id=g.org_id WHERE t.token_hash=?1 AND t.resource=?2 AND t.expires_at>?3 AND g.revoked_at IS NULL`,[hashToken(raw),event.url.origin+'/mcp',now]);
 if(!token)return null;
 const client=await resolveOAuthClient(token.client_id,env.MCP_OAUTH_CLIENTS);
 if(!client || token.scope.split(' ').some(s=>!client.scopes.includes(s)))return null;
 const {permissionsFor}=await import('./permissions');
 // Live membership: legacy grants need the bound org; all-org grants need at least one usable org.
 const rows=await qAll<{org_slug:string;role_id:number;permissions:string}>(env.DB,`SELECT o.slug AS org_slug,m.role_id,r.permissions FROM memberships m JOIN roles r ON r.id=m.role_id AND r.org_id=m.org_id JOIN organizations o ON o.id=m.org_id WHERE m.user_id=?1 AND m.removed_at IS NULL AND m.invited=0${token.all_orgs?'':' AND o.slug=?2'}`,token.all_orgs?[token.user_id]:[token.user_id,token.org_slug]);
 const usable=rows.some(row=>{const permissions=permissionsFor([{userId:token.user_id,roleId:row.role_id,active:true}],[{id:row.role_id,permissions:row.permissions}],token.user_id);return permissions.has('ViewTransactions') && !permissions.has('ExplainOwnActions');});
 if(!usable)return null;
 return {tokenHash:hashToken(raw),orgSlug:token.org_slug,allOrgs:token.all_orgs===1,clientId:token.client_id,expiresAt:token.expires_at,audience:event.url.origin+'/mcp',userId:token.user_id,scopes:token.scope.split(' '),grantId:token.grant_id};
}
