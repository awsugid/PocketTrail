// What the claim services need from the runtime, so they run against SQLite in
// tests and against D1/R2 in the Worker without a SvelteKit event.

import type { D1Database, R2Bucket } from '#lib/d1.ts';
import { nowMs } from '../db';

/** Database, private document bucket (receipts and transfer proof) and an injectable clock. */
export interface ClaimsEnv {
	db: D1Database;
	/** The `DOCUMENTS` bucket; null when not configured (uploads then fail with 503). */
	documents: R2Bucket | null;
	/** Epoch ms; defaults to the runtime clock. Tests inject a fixed one. */
	now?: () => number;
}

/** Who is acting. MCP passes `actorType: 'AI'` and the OAuth client id so history says so. */
export interface ClaimActor {
	userId: string;
	actorType?: 'human' | 'AI';
	clientId?: string | null;
}

export const clockOf = (env: ClaimsEnv): number => (env.now ?? nowMs)();
export const actorTypeOf = (actor: ClaimActor): 'human' | 'AI' => actor.actorType ?? 'human';
