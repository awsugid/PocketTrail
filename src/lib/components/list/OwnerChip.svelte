<script lang="ts">
 /** Props: members is the complete list of responsible members, with id, name and optional picture. */
 import { initials } from './helpers';
 let { members }: { members: { id: number; name: string; picture: string | null }[] } = $props();
 let failed = $state(false);
</script>
{#if members[0]}
 <span class="owner-chip" title={members.map(m => m.name).join(', ')} aria-label={members.map(m => m.name).join(', ')}>
  <span class="member-avatar" aria-hidden="true">{#if members[0].picture && !failed}<img src={members[0].picture} alt="" referrerpolicy="no-referrer" onerror={() => failed = true} />{:else}{initials(members[0].name)}{/if}</span>
  <span>{members[0].name.trim().split(/\s+/)[0]}</span>{#if members.length > 1}<span class="muted">+{members.length - 1}</span>{/if}
 </span>
{:else}<span class="muted">—</span>{/if}
