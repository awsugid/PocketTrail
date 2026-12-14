# 0016: Paired zero-sum ignore for offsetting transfers

## Status

Accepted. Migration: `0035_transaction_offsets.sql`.

## Context

Bank statements occasionally include test transfers, mistransfers that were immediately returned, or internal bounces (for example `+Rp 90.999.999` and `-Rp 90.999.999` on the same day). Because these movements have zero net financial impact on the community, keeping them in the active ledger inflates `Money in` and `Money out`, creates bogus documentation/review work in **My work**, and clutters the Project **Link bank transaction** picker.

At the same time, deleting bank rows would break statement import deduplication (`bank_id`), and allowing arbitrary single-row hiding could mask missing money.

## Decision

1. **Zero-sum group invariant.** Transactions can only be ignored as a paired group (`transaction_offset_groups`) of two or more unallocated, unpooled, non-approved transactions in the same organization whose signed `amount_minor` values sum to `0` (with at least one positive and one negative entry), accompanied by a required reason.
2. **Permission & audit.** Ignoring or restoring a group requires `ApproveTransactions`. Both operations record per-transaction `transaction_audit` rows and an organization `audit_events` row, and ignoring cancels undelivered notifications for the affected transactions.
3. **Whole-group reversibility.** Restoring clears `offset_group_id` on every transaction in the group together so a group can never become half-ignored.
4. **Effect across surfaces.** Ignored transactions remain in `transactions` (preserving Jago `bank_id` deduplication and bank closing balance), are excluded from default Ledger rows, `Money in` / `Money out` / `Net`, **My work**, review queues, notifications/digests, and Project linkable transactions, and remain inspectable via the Ledger `Ignored` (`status=ignored`) filter.
