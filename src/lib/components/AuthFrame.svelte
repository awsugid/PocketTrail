<script lang="ts">
	// Shared frame for every page seen before (or instead of) the app shell:
	// sign-in, invitations, AI-client consent and error states.
	// Desktop (≥1024px): an ink brand plane on the left, the content column on
	// paper. Narrower: an ink top band with the lockup, then the column.
	// The frame never names an organization; pages decide what they may show.
	import type { Snippet } from 'svelte';
	import BrandLockup from './BrandLockup.svelte';
	import TrustPoints from './TrustPoints.svelte';
	import * as m from '#lib/paraglide/messages.js';

	interface Props {
		/** Wider content column (consent page). */
		wide?: boolean;
		children: Snippet;
	}

	let { wide = false, children }: Props = $props();
</script>

<div class="auth">
	<aside class="auth-plane" aria-label={m.auth_plane_label()}>
		<div class="auth-plane__inner">
			<BrandLockup href="/" onInk size={36} class="auth-plane__lockup" />
			<div class="auth-plane__trail" aria-hidden="true"></div>
			<div class="auth-plane__story">
				<p class="auth-plane__title">{m.auth_plane_title()}</p>
				<p class="auth-plane__lede">{m.auth_plane_lede()}</p>
				<TrustPoints class="trust--ink" />
			</div>
		</div>
	</aside>
	<main class="auth-main" id="main" tabindex="-1">
		<div class="auth-col" class:auth-col--wide={wide}>
			{@render children()}
		</div>
		<footer class="auth-foot">
			<span>PocketTrail</span><span>{m.auth_foot_invite_only()}</span><span>{m.auth_foot_google()}</span>
		</footer>
	</main>
</div>
