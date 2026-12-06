<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { enhanced } from '#lib/controls.svelte.ts';
	import { leaveGuard } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';

	let { children } = $props();
	leaveGuard();
	onMount(() => (enhanced.on = true));
</script>

<svelte:head>
	<!-- Link previews need an absolute image URL; generic brand only, never organization data. -->
	<meta property="og:image" content="{page.url.origin}/og-image.png" />
	<meta name="twitter:image" content="{page.url.origin}/og-image.png" />
</svelte:head>

<a class="skip-link" href="#main">{m.shell_skip_to_content()}</a>
{@render children()}
