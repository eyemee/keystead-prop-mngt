import type { Ctx } from '../context';
import { addDays, assert } from '../util';
import { parseBankCsv, type BankCsvLine } from '../bank-csv';
import { audit, requireRow } from './common';

/**
 * Bank feed: statement lines imported from the bank land here as `Unmatched`.
 * A person matches each one to an existing ledger transaction on the same bank
 * account (or excludes it). Nothing is ever matched automatically.
 */
export const bankFeed = {
  list(ctx: Ctx, p: { status?: string; bank_account_id?: number } = {}) {
    const where: string[] = [];
    const params: any[] = [];
    if (p.status && p.status !== 'All') { where.push('b.status=?'); params.push(p.status); }
    if (p.bank_account_id) { where.push('b.bank_account_id=?'); params.push(p.bank_account_id); }
    return ctx.db.all(
      `SELECT b.*, a.name bank_account_name, t.type matched_type, t.reference matched_reference, t.date matched_date
       FROM bank_transactions b JOIN gl_accounts a ON a.id=b.bank_account_id LEFT JOIN transactions t ON t.id=b.transaction_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.date DESC, b.id DESC`,
      params,
    );
  },

  importLines(ctx: Ctx, p: { bank_account_id: number; lines: BankCsvLine[] }) {
    const acct = requireRow(ctx, 'gl_accounts', p.bank_account_id, 'Bank account');
    assert(acct.is_bank, 'Choose a bank account');
    const seen = new Map<string, number>();
    let added = 0, skipped = 0;
    ctx.db.tx(() => {
      for (const l of p.lines) {
        assert(/^\d{4}-\d{2}-\d{2}$/.test(l.date), `Invalid date ${l.date}`);
        assert(Number.isInteger(l.amount_cents) && l.amount_cents !== 0, 'Each line needs a non-zero amount');
        const base = `${l.date}|${l.amount_cents}|${(l.reference || l.description || '').trim().toLowerCase()}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        const key = `${base}|${n}`;
        if (ctx.db.value('SELECT id FROM bank_transactions WHERE bank_account_id=? AND import_key=?', [p.bank_account_id, key])) { skipped++; continue; }
        ctx.db.insert('bank_transactions', { bank_account_id: p.bank_account_id, date: l.date, description: l.description || null, reference: l.reference || null, amount_cents: l.amount_cents, import_key: key });
        added++;
      }
      audit(ctx, 'import', 'bank_transactions', null, { bank_account_id: p.bank_account_id, added, skipped });
    });
    return { added, skipped };
  },

  importCsv(ctx: Ctx, p: { bank_account_id: number; csv: string }) {
    const lines = parseBankCsv(p.csv || '');
    assert(lines.length, 'No transactions found in the file');
    return bankFeed.importLines(ctx, { bank_account_id: p.bank_account_id, lines });
  },

  /** Ledger transactions on the same bank account with the same amount, within 10 days, not already matched. */
  suggestMatches(ctx: Ctx, id: number) {
    const b = requireRow(ctx, 'bank_transactions', id, 'Bank transaction');
    return ctx.db.all(
      `SELECT t.id, t.type, t.date, t.reference, t.memo, SUM(l.amount_cents) amount_cents
       FROM transactions t JOIN transaction_lines l ON l.transaction_id=t.id
       WHERE t.is_void=0 AND l.gl_account_id=? AND t.date BETWEEN ? AND ?
         AND NOT EXISTS(SELECT 1 FROM bank_transactions x WHERE x.transaction_id=t.id AND x.id<>?)
       GROUP BY t.id HAVING SUM(l.amount_cents)=?
       ORDER BY ABS(julianday(t.date)-julianday(?)), t.id`,
      [b.bank_account_id, addDays(b.date, -10), addDays(b.date, 10), id, b.amount_cents, b.date],
    );
  },

  match(ctx: Ctx, p: { id: number; transaction_id: number }) {
    const b = requireRow(ctx, 'bank_transactions', p.id, 'Bank transaction');
    const t = requireRow(ctx, 'transactions', p.transaction_id, 'Transaction');
    assert(!t.is_void, 'Cannot match a voided transaction');
    const amt = ctx.db.value<number>('SELECT COALESCE(SUM(amount_cents),0) FROM transaction_lines WHERE transaction_id=? AND gl_account_id=?', [t.id, b.bank_account_id]);
    assert(amt === b.amount_cents, 'The transaction amount on this bank account does not equal the bank line');
    assert(!ctx.db.value('SELECT id FROM bank_transactions WHERE transaction_id=? AND id<>?', [t.id, b.id]), 'That transaction is already matched to another bank line');
    ctx.db.update('bank_transactions', b.id, { status: 'Matched', transaction_id: t.id });
    audit(ctx, 'match', 'bank_transactions', b.id, { transaction_id: t.id });
    return true;
  },

  exclude(ctx: Ctx, id: number) {
    requireRow(ctx, 'bank_transactions', id, 'Bank transaction');
    ctx.db.update('bank_transactions', id, { status: 'Excluded', transaction_id: null });
    return true;
  },

  unmatch(ctx: Ctx, id: number) {
    requireRow(ctx, 'bank_transactions', id, 'Bank transaction');
    ctx.db.run("UPDATE bank_transactions SET status='Unmatched', transaction_id=NULL WHERE id=?", [id]);
    return true;
  },
};
