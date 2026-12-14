import type { Bindings, ExecutionContextLike } from '#lib/d1.ts';


declare global {
	namespace App {
		// Populated by hooks.server.ts from cloudflare:workers bindings.
		interface Platform {
			env: Bindings;
			ctx?: ExecutionContextLike;
		}
		interface Error {
			message: string;
			/** Selects a dedicated error state in +error.svelte. */
			kind?: 'no-access' | 'no-permission' | 'invite-invalid' | 'oauth-invalid';
			/** Signed-in email, shown on the no-access state (never the org's name). */
			email?: string;
			/** Session CSRF token for the "Switch account" form. */
			csrf?: string;
			/** Set when a Pretix call failed, so the page can show a translated message. */
			pretixKind?: 'unauthorized' | 'forbidden' | 'not_found' | 'rate_limited' | 'bad_response' | 'network' | 'currency' | 'token_required' | 'token_required_changed';
		}
	}
}

export {};
