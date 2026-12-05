<script lang="ts">
	let { data } = $props();
</script>

<svelte:head><title>My work · PocketTrail</title></svelte:head>

<main id="main">
	<h1>My work across organizations ({data.total})</h1>
	<nav aria-label="Organizations">
		<ul>
			{#each data.orgSwitcher as org (org.id)}
				<li><a href="/org/{org.slug}/actions">{org.name}</a> ({org.myWorkCount})</li>
			{/each}
		</ul>
	</nav>
	{#each data.groups as group (group.org.id)}
		<section aria-labelledby="org-{group.org.id}">
			<h2 id="org-{group.org.id}">{group.org.name} ({group.myWorkCount})</h2>
			<ul>
				{#each group.items as item (item.href + item.kind)}
					<li><a href={item.href}>{item.title}</a> — {item.kind}{item.subtitle ? ` · ${item.subtitle}` : ''}</li>
				{:else}
					<li>Nothing waiting here</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p>You are not a member of any organization.</p>
	{/each}
</main>
