<script lang="ts">
	// The Google Identity Services button, shared by the login and invitation
	// pages. The script loads on demand (the page never blocks on a third
	// party); a blocked or slow script, or no JavaScript, shows a plain
	// explanation with a reload button instead of an empty box. The button
	// is always English (PRODUCT.md) and as wide as its column.
	import { GIS_LOAD_TIMEOUT_MS, gisButtonWidth } from '#lib/gis.ts';
	import * as m from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import Icon from './Icon.svelte';
	import { Button } from '#lib/components/ui/button/index.ts';

	interface Props {
		clientId: string;
		/** Challenge CSRF token; doubles as the ID-token nonce. */
		csrfToken: string;
		/** GIS button text. */
		text?: 'continue_with' | 'signin_with' | 'signin';
	}

	let { clientId, csrfToken, text = 'continue_with' }: Props = $props();

	let host: HTMLDivElement | undefined = $state();
	let status: 'loading' | 'ready' | 'failed' = $state('loading');
	let sent = false;

	function submitCredential(credential: string) {
		if (sent) return;
		sent = true;
		const form = document.createElement('form');
		form.method = 'POST';
		form.action = '/login?/google';
		for (const [name, value] of [['csrf_token', csrfToken], ['credential', credential]] as const) {
			const input = document.createElement('input');
			input.type = 'hidden';
			input.name = name;
			input.value = value;
			form.appendChild(input);
		}
		document.body.appendChild(form);
		form.submit();
	}

	interface GoogleIdentity {
		accounts: {
			id: {
				initialize(config: unknown): void;
				renderButton(host: HTMLElement, options?: Record<string, unknown>): void;
			};
		};
	}

	const loaded = (): GoogleIdentity | null => (window as unknown as { google?: GoogleIdentity }).google ?? null;

	let loadPromise: Promise<GoogleIdentity | null> | null = null;
	function ensureGis(): Promise<GoogleIdentity | null> {
		const ready = loaded();
		if (ready) return Promise.resolve(ready);
		if (loadPromise) return loadPromise;
		loadPromise = new Promise((resolve) => {
			const script = document.createElement('script');
			script.src = 'https://accounts.google.com/gsi/client';
			script.async = true;
			// A content blocker can stall the request without an error event, so
			// give up after a while and show the fallback instead of an empty box.
			const timer = setTimeout(() => resolve(null), GIS_LOAD_TIMEOUT_MS);
			script.onload = () => {
				clearTimeout(timer);
				resolve(loaded());
			};
			script.onerror = () => {
				clearTimeout(timer);
				resolve(null);
			};
			document.head.appendChild(script);
		});
		return loadPromise;
	}

	$effect(() => {
		if (!host) return;
		const target = host;
		let cancelled = false;
		void ensureGis().then((google) => {
			if (cancelled) return;
			if (!google) {
				status = 'failed';
				return;
			}
			// Default popup mode: the credential comes back through the callback
			// and this page posts it. `ux_mode: 'redirect'` would POST from
			// accounts.google.com, which the cross-site form guard rejects.
			// `nonce` binds the ID token to this session's challenge.
			google.accounts.id.initialize({
				client_id: clientId,
				callback: (response: { credential?: string }) => {
					if (typeof response.credential === 'string') submitCredential(response.credential);
				},
				nonce: csrfToken
			});
			google.accounts.id.renderButton(target, {
				theme: 'outline',
				size: 'large',
				shape: 'rectangular',
				text,
				locale: getLocale(),
				width: gisButtonWidth(target.getBoundingClientRect().width)
			});
			status = 'ready';
		});
		return () => {
			cancelled = true;
		};
	});
</script>

<div class="gsi">
	{#if status === 'failed'}
		<div class="notice notice--warning gis-fallback" role="alert">
			<Icon name="alert" size={16} />
			<div>
				<strong>{m.gis_failed_title()}</strong>
				<p>{m.gis_blocked_body()}</p>
				<Button variant="outline" size="sm" class="gsi__reload" onclick={() => location.reload()}><Icon name="refresh" size={16} />{m.gis_reload()}</Button>
			</div>
		</div>
		<p class="gsi__unavailable" aria-hidden="true">{m.gis_unavailable()}</p>
	{/if}
	<div class="gsi__host" class:gsi__host--loading={status === 'loading'} hidden={status === 'failed'} bind:this={host}>
		{#if status === 'loading'}<span class="visually-hidden">{m.gis_loading()}</span>{/if}
	</div>
	<noscript>
		<style>.gsi__host { display: none; }</style>
		<div class="notice notice--warning gis-fallback">
			<div>
				<strong>{m.gis_needs_js_title()}</strong>
				<p>{m.gis_blocked_body()}</p>
			</div>
		</div>
	</noscript>
</div>
