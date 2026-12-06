<script lang="ts" module>
	// Cloudflare Turnstile, rendered explicitly so it survives client-side
	// navigation and can be reset after each submit (a token is single-use).
	// The script loads once per page from challenges.cloudflare.com.
	interface TurnstileApi {
		render(element: HTMLElement, options: Record<string, unknown>): string | undefined;
		reset(widgetId?: string): void;
		remove(widgetId?: string): void;
	}
	declare global {
		interface Window {
			turnstile?: TurnstileApi;
		}
	}

	const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
	let loading: Promise<TurnstileApi> | null = null;

	function loadTurnstile(): Promise<TurnstileApi> {
		if (window.turnstile) return Promise.resolve(window.turnstile);
		loading ??= new Promise<TurnstileApi>((resolve, reject) => {
			const script = document.createElement('script');
			script.src = SCRIPT_URL;
			script.async = true;
			script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
			script.onerror = () => {
				loading = null;
				reject(new Error('turnstile unavailable'));
			};
			document.head.append(script);
		});
		return loading;
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		siteKey: string;
		/** Must match TURNSTILE_ACTION on the server. */
		action?: string;
		/** The current token ('' until solved, again after reset or expiry). */
		token?: string;
	}

	let { siteKey, action = 'claim_submit', token = $bindable('') }: Props = $props();

	let host: HTMLDivElement;
	let widgetId: string | undefined;
	let failed = $state(false);

	/** Fresh check after a submit: tokens are single-use. */
	export function reset() {
		token = '';
		if (widgetId !== undefined) window.turnstile?.reset(widgetId);
	}

	onMount(() => {
		let gone = false;
		loadTurnstile()
			.then((api) => {
				if (gone) return;
				widgetId = api.render(host, {
					sitekey: siteKey,
					action,
					theme: 'auto',
					size: 'flexible',
					appearance: 'interaction-only',
					language: document.documentElement.lang || 'auto',
					'response-field': false,
					callback: (value: string) => {
						token = value;
						failed = false;
					},
					'expired-callback': () => (token = ''),
					'error-callback': () => {
						token = '';
						failed = true;
					}
				});
			})
			.catch(() => (failed = true));
		return () => {
			gone = true;
			if (widgetId !== undefined) window.turnstile?.remove(widgetId);
		};
	});
</script>

<div class="turnstile" bind:this={host}></div>
<input type="hidden" name="cf-turnstile-response" value={token} />
{#if failed}<p class="hint turnstile__hint" role="status">{m.claim_turnstile_failed_hint()}</p>{/if}
<noscript><p class="hint">{m.claim_turnstile_noscript()}</p></noscript>

<style>
	.turnstile:empty {
		display: none;
	}
	.turnstile__hint {
		color: var(--warning-text);
	}
</style>
