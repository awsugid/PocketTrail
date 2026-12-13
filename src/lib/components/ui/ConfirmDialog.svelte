<script lang="ts">
 // Modal confirmation on the alert-dialog primitive: focus is trapped, Esc and
 // Cancel close it, and focus starts on Cancel (the safe choice).
 //
 //   <ConfirmDialog bind:open title="Delete project?" description="Purposes stay." confirmLabel="Delete" tone="danger" onconfirm={remove} />
 //
 // Forms and buttons that only need "ask, then submit" use `use:submit={{ confirm }}`
 // from `#lib/forms.ts`, which opens this through `confirmDialog()` (`#lib/confirm.ts`).
 import * as AlertDialog from './alert-dialog';
 import * as m from '#lib/paraglide/messages.js';

 interface Props {
  open?: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** Called when the person confirms. */
  onconfirm?: () => void;
  /** Called when the dialog is dismissed any other way (Cancel, Esc, overlay). */
  oncancel?: () => void;
  /** Called after the closing animation, for imperative callers that unmount. */
  onclosed?: () => void;
 }
 let {
  open = $bindable(false),
  title,
  description,
  confirmLabel = m.confirm_yes(),
  cancelLabel = m.confirm_cancel(),
  tone = 'default',
  onconfirm,
  oncancel,
  onclosed
 }: Props = $props();
 let confirmed = false;
 let cancel = $state<HTMLElement | null>(null);
 function openChange(next: boolean) {
  if (next) { confirmed = false; return; }
  if (!confirmed) oncancel?.();
 }
</script>
<AlertDialog.Root bind:open onOpenChange={openChange} onOpenChangeComplete={next => { if (!next) onclosed?.(); }}>
 <AlertDialog.Content
  data-confirm-dialog
  data-tone={tone}
  onOpenAutoFocus={event => { event.preventDefault(); cancel?.focus(); }}
 >
  <AlertDialog.Header>
   <AlertDialog.Title>{title}</AlertDialog.Title>
   {#if description}<AlertDialog.Description>{description}</AlertDialog.Description>{/if}
  </AlertDialog.Header>
  <AlertDialog.Footer>
   <AlertDialog.Cancel bind:ref={cancel} data-confirm-cancel>{cancelLabel}</AlertDialog.Cancel>
   <AlertDialog.Action data-confirm-accept variant={tone === 'danger' ? 'destructive' : 'default'} onclick={() => { confirmed = true; onconfirm?.(); open = false; }}>{confirmLabel}</AlertDialog.Action>
  </AlertDialog.Footer>
 </AlertDialog.Content>
</AlertDialog.Root>
