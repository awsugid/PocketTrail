<script lang="ts">
	import { Label } from '#lib/components/ui/label/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import { Button } from '#lib/components/ui/button/index.ts';
	import OrgShell from '#lib/components/OrgShell.svelte';
	import PageHead from '#lib/components/PageHead.svelte';
	import { fmtDate } from '#lib/fmt.ts';
	import { submit } from '#lib/forms.ts';
	import * as m from '#lib/paraglide/messages.js';
	import type { PageData } from './$types';
	let { data }: { data: PageData } = $props();
</script>
<svelte:head><title>{m.actions_explain_title()} · {data.shell.org.name}</title></svelte:head>
<OrgShell {...data.shell} active="actions">
	<PageHead title={m.actions_explain_title()} icon="comment" />
	<section class="panel">
		<h2>{data.task.counterparty}</h2>
		<p>{fmtDate(data.task.txn_date)}</p>
		<form method="POST" class="stack" use:submit>
			<input type="hidden" name="csrf_token" value={data.shell.csrfToken} />
			<input type="hidden" name="revision" value={data.task.revision} />
			<div class="field">
				<Label for="explanation">{m.actions_explain_label()}</Label>
				<Textarea id="explanation" name="explanation" required maxlength={10000} rows={6} value={data.task.explanation} />
			</div>
			<div class="form-actions"><Button type="submit" variant="outline">{m.actions_explain_save()}</Button></div>
		</form>
	</section>
</OrgShell>
