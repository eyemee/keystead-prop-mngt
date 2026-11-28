import type { Ctx } from './context';
import { AppError, assert, today } from './util';

/** Keys for accounts the engine needs. Stored in gl_accounts.is_system. */
export type SysKey =
  | 'OPERATING_BANK' | 'DEPOSIT_BANK' | 'UNDEPOSITED' | 'AR' | 'AP'
  | 'DEPOSIT_LIABILITY' | 'PREPAID_RENT' | 'OWNER_CONTRIB' | 'OWNER_DIST' | 'RETAINED_EARNINGS'
  | 'RENT_INCOME' | 'LATE_FEE_INCOME' | 'APP_FEE_INCOME' | 'DUES_INCOME' | 'CONCESSIONS' | 'MGMT_FEE_EXPENSE'
  | 'REPAIRS' | 'OTHER_INCOME';

export function sysAccount(ctx: Ctx, key: SysKey): number {
  const id = ctx.db.value<number>('SELECT id FROM gl_accounts WHERE is_system=?', [key]);
  if (!id) throw new AppError(`System account ${key} is missing from the chart of accounts`);
  return id;
}

export interface LineInput {
  gl_account_id: number;
  amount_cents: number; // debit +, credit -
  property_id?: number | null;
  unit_id?: number | null;
  memo?: string | null;
}

export interface TxnHeader {
  type: string;
  date: string;
  due_date?: string | null;
  memo?: string | null;
  reference?: string | null;
  lease_id?: number | null;
  ownership_account_id?: number | null;
  vendor_id?: number | null;
  owner_id?: number | null;
  contact_id?: number | null;
  bank_account_id?: number | null;
  payment_method?: string | null;
  status?: string | null;
  work_order_id?: number | null;
  recurring_id?: number | null;
  total_cents?: number;
}

export function postTransaction(ctx: Ctx, header: TxnHeader, lines: LineInput[]): number {
  assert(header.date && /^\d{4}-\d{2}-\d{2}$/.test(header.date), 'A valid date is required');
  const clean = lines.filter((l) => l.amount_cents !== 0);
  assert(clean.length >= 2, 'A transaction needs at least two non-zero lines');
  for (const l of clean) {
    assert(Number.isInteger(l.amount_cents), 'Amounts must be whole cents');
    assert(l.gl_account_id, 'Every line needs a GL account');
  }
  const sum = clean.reduce((s, l) => s + l.amount_cents, 0);
  if (sum !== 0) throw new AppError(`Transaction is out of balance by ${(sum / 100).toFixed(2)}`);
  const total = header.total_cents ?? clean.filter((l) => l.amount_cents > 0).reduce((s, l) => s + l.amount_cents, 0);
  return ctx.db.tx(() => {
    const id = ctx.db.insert('transactions', { ...header, total_cents: total, created_by: ctx.userId });
    for (const l of clean) {
      ctx.db.insert('transaction_lines', {
        transaction_id: id,
        gl_account_id: l.gl_account_id,
        amount_cents: l.amount_cents,
        property_id: l.property_id ?? null,
        unit_id: l.unit_id ?? null,
        memo: l.memo ?? null,
      });
    }
    return id;
  });
}

export function voidTransaction(ctx: Ctx, id: number) {
  const t = ctx.db.get('SELECT * FROM transactions WHERE id=?', [id]);
  assert(t, 'Transaction not found');
  assert(!t.is_void, 'Transaction is already void');
  const reconciled = ctx.db.value<number>(
    "SELECT COUNT(*) FROM transaction_lines l JOIN reconciliations r ON r.id=l.reconciliation_id WHERE l.transaction_id=? AND r.status='Finished'",
    [id],
  );
  assert(!reconciled, 'This transaction is part of a finished bank reconciliation and cannot be voided');
  if (t.type === 'Payment' && t.deposit_id) {
    const dep = ctx.db.get('SELECT is_void FROM transactions WHERE id=?', [t.deposit_id]);
    assert(dep?.is_void, 'This payment has been deposited. Void the bank deposit first.');
  }
  const paid = ctx.db.value<number>(
    'SELECT COUNT(*) FROM bill_payments bp JOIN transactions p ON p.id=bp.payment_id WHERE bp.bill_id=? AND p.is_void=0',
    [id],
  );
  assert(!(t.type === 'Bill' && paid), 'This bill has payments. Void the payments first.');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE transactions SET is_void=1 WHERE id=?', [id]);
    if (t.type === 'Deposit') ctx.db.run('UPDATE transactions SET deposit_id=NULL WHERE deposit_id=?', [id]);
    if (t.type === 'Bill payment') ctx.db.run('DELETE FROM bill_payments WHERE payment_id=?', [id]);
    if (t.type === 'Late fee') ctx.db.run('DELETE FROM late_fee_log WHERE transaction_id=?', [id]);
  });
}

// ---------- resident (lease / ownership account) ledgers ----------

export interface ResidentRef {
  lease_id?: number | null;
  ownership_account_id?: number | null;
}

export function resolveResident(ctx: Ctx, ref: ResidentRef) {
  if (ref.lease_id) {
    const r = ctx.db.get(
      'SELECT l.id, u.id AS unit_id, u.property_id FROM leases l JOIN units u ON u.id=l.unit_id WHERE l.id=?',
      [ref.lease_id],
    );
    assert(r, 'Lease not found');
    return { lease_id: r.id as number, ownership_account_id: null, unit_id: r.unit_id as number, property_id: r.property_id as number };
  }
  if (ref.ownership_account_id) {
    const r = ctx.db.get(
      'SELECT o.id, u.id AS unit_id, u.property_id FROM ownership_accounts o JOIN units u ON u.id=o.unit_id WHERE o.id=?',
      [ref.ownership_account_id],
    );
    assert(r, 'Ownership account not found');
    return { lease_id: null, ownership_account_id: r.id as number, unit_id: r.unit_id as number, property_id: r.property_id as number };
  }
  throw new AppError('A lease or ownership account is required');
}

function refWhere(ref: ResidentRef): [string, number] {
  return ref.lease_id ? ['t.lease_id=?', ref.lease_id] : ['t.ownership_account_id=?', ref.ownership_account_id!];
}

export function residentBalance(ctx: Ctx, ref: ResidentRef, asOf?: string): number {
  const ar = sysAccount(ctx, 'AR');
  const [w, v] = refWhere(ref);
  return ctx.db.value<number>(
    `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
     WHERE ${w} AND t.is_void=0 AND l.gl_account_id=? ${asOf ? 'AND t.date<=?' : ''}`,
    asOf ? [v, ar, asOf] : [v, ar],
  );
}

export function depositsHeld(ctx: Ctx, ref: ResidentRef): number {
  const liab = sysAccount(ctx, 'DEPOSIT_LIABILITY');
  const [w, v] = refWhere(ref);
  return -ctx.db.value<number>(
    `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
     WHERE ${w} AND t.is_void=0 AND l.gl_account_id=?`,
    [v, liab],
  );
}

export function postCharge(ctx: Ctx, ref: ResidentRef, p: { date: string; gl_account_id: number; amount_cents: number; memo?: string; reference?: string; due_date?: string; type?: string; recurring_id?: number }) {
  assert(p.amount_cents > 0, 'Charge amount must be greater than zero');
  const r = resolveResident(ctx, ref);
  const ar = sysAccount(ctx, 'AR');
  return postTransaction(
    ctx,
    { type: p.type ?? 'Charge', date: p.date, due_date: p.due_date ?? p.date, memo: p.memo, reference: p.reference, lease_id: r.lease_id, ownership_account_id: r.ownership_account_id, recurring_id: p.recurring_id },
    [
      { gl_account_id: ar, amount_cents: p.amount_cents, property_id: r.property_id, unit_id: r.unit_id, memo: p.memo },
      { gl_account_id: p.gl_account_id, amount_cents: -p.amount_cents, property_id: r.property_id, unit_id: r.unit_id, memo: p.memo },
    ],
  );
}

export function postPayment(ctx: Ctx, ref: ResidentRef, p: { date: string; amount_cents: number; payment_method?: string; reference?: string; memo?: string; contact_id?: number; deposit_to_account_id?: number | null }) {
  assert(p.amount_cents > 0, 'Payment amount must be greater than zero');
  const r = resolveResident(ctx, ref);
  const ar = sysAccount(ctx, 'AR');
  const cashAcct = p.deposit_to_account_id || sysAccount(ctx, 'UNDEPOSITED');
  const isBank = !!ctx.db.value('SELECT is_bank FROM gl_accounts WHERE id=?', [cashAcct]);
  return postTransaction(
    ctx,
    {
      type: 'Payment', date: p.date, memo: p.memo ?? 'Payment', reference: p.reference, payment_method: p.payment_method ?? 'Check',
      lease_id: r.lease_id, ownership_account_id: r.ownership_account_id, contact_id: p.contact_id,
      bank_account_id: isBank ? cashAcct : null,
    },
    [
      { gl_account_id: cashAcct, amount_cents: p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
      { gl_account_id: ar, amount_cents: -p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
    ],
  );
}

export function postCredit(ctx: Ctx, ref: ResidentRef, p: { date: string; gl_account_id: number; amount_cents: number; memo?: string }) {
  assert(p.amount_cents > 0, 'Credit amount must be greater than zero');
  const r = resolveResident(ctx, ref);
  const ar = sysAccount(ctx, 'AR');
  return postTransaction(
    ctx,
    { type: 'Credit', date: p.date, memo: p.memo ?? 'Credit', lease_id: r.lease_id, ownership_account_id: r.ownership_account_id },
    [
      { gl_account_id: p.gl_account_id, amount_cents: p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
      { gl_account_id: ar, amount_cents: -p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
    ],
  );
}

/** Apply held security deposit against the outstanding balance. */
export function applyDeposit(ctx: Ctx, ref: ResidentRef, p: { date: string; amount_cents: number; memo?: string }) {
  const held = depositsHeld(ctx, ref);
  assert(p.amount_cents > 0 && p.amount_cents <= held, `Amount must be between $0.01 and the deposit held (${(held / 100).toFixed(2)})`);
  const r = resolveResident(ctx, ref);
  return postTransaction(
    ctx,
    { type: 'Applied deposit', date: p.date, memo: p.memo ?? 'Security deposit applied to balance', lease_id: r.lease_id, ownership_account_id: r.ownership_account_id },
    [
      { gl_account_id: sysAccount(ctx, 'DEPOSIT_LIABILITY'), amount_cents: p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
      { gl_account_id: sysAccount(ctx, 'AR'), amount_cents: -p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
    ],
  );
}

/** Refund a credit balance or held deposit to the resident from a bank account. */
export function postRefund(ctx: Ctx, ref: ResidentRef, p: { date: string; amount_cents: number; bank_account_id: number; source: 'Deposit' | 'Balance'; reference?: string; memo?: string }) {
  assert(p.amount_cents > 0, 'Refund amount must be greater than zero');
  const r = resolveResident(ctx, ref);
  if (p.source === 'Deposit') {
    const held = depositsHeld(ctx, ref);
    assert(p.amount_cents <= held, 'Refund exceeds the deposit held');
  } else {
    const bal = residentBalance(ctx, ref);
    assert(-bal >= p.amount_cents, 'Refund exceeds the credit balance (prepayments) on the account');
  }
  const debit = p.source === 'Deposit' ? sysAccount(ctx, 'DEPOSIT_LIABILITY') : sysAccount(ctx, 'AR');
  return postTransaction(
    ctx,
    { type: 'Refund', date: p.date, memo: p.memo ?? (p.source === 'Deposit' ? 'Security deposit refund' : 'Refund of credit balance'), reference: p.reference, lease_id: r.lease_id, ownership_account_id: r.ownership_account_id, bank_account_id: p.bank_account_id },
    [
      { gl_account_id: debit, amount_cents: p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
      { gl_account_id: p.bank_account_id, amount_cents: -p.amount_cents, property_id: r.property_id, unit_id: r.unit_id },
    ],
  );
}

// ---------- bills / payables ----------

export interface BillLine { gl_account_id: number; property_id: number | null; unit_id?: number | null; amount_cents: number; memo?: string }

export function createBill(ctx: Ctx, p: { vendor_id: number; date: string; due_date: string; reference?: string; memo?: string; lines: BillLine[]; work_order_id?: number; recurring_id?: number }) {
  assert(p.vendor_id, 'Vendor is required');
  const lines = p.lines.filter((l) => l.amount_cents);
  assert(lines.length, 'Add at least one line item');
  const ap = sysAccount(ctx, 'AP');
  const out: LineInput[] = [];
  for (const l of lines) {
    out.push({ gl_account_id: l.gl_account_id, amount_cents: l.amount_cents, property_id: l.property_id, unit_id: l.unit_id, memo: l.memo });
    out.push({ gl_account_id: ap, amount_cents: -l.amount_cents, property_id: l.property_id, unit_id: l.unit_id, memo: l.memo });
  }
  const total = lines.reduce((s, l) => s + l.amount_cents, 0);
  assert(total > 0, 'Bill total must be greater than zero');
  return postTransaction(ctx, { type: 'Bill', date: p.date, due_date: p.due_date, reference: p.reference, memo: p.memo, vendor_id: p.vendor_id, work_order_id: p.work_order_id, recurring_id: p.recurring_id, total_cents: total }, out);
}

export function billPaid(ctx: Ctx, billId: number): number {
  return ctx.db.value<number>(
    'SELECT COALESCE(SUM(bp.amount_cents),0) FROM bill_payments bp JOIN transactions p ON p.id=bp.payment_id WHERE bp.bill_id=? AND p.is_void=0',
    [billId],
  );
}

export function payBills(ctx: Ctx, p: { bank_account_id: number; date: string; payment_method?: string; reference?: string; memo?: string; items: { bill_id: number; amount_cents: number }[] }) {
  assert(p.bank_account_id, 'Choose a bank account');
  const items = p.items.filter((i) => i.amount_cents > 0);
  assert(items.length, 'Select at least one bill to pay');
  const ap = sysAccount(ctx, 'AP');
  const byVendor = new Map<number, { bill: any; amount: number }[]>();
  for (const it of items) {
    const bill = ctx.db.get("SELECT * FROM transactions WHERE id=? AND type='Bill' AND is_void=0", [it.bill_id]);
    assert(bill, `Bill ${it.bill_id} not found`);
    const remaining = bill.total_cents - billPaid(ctx, bill.id);
    assert(it.amount_cents <= remaining, `Payment exceeds the remaining balance on bill ${bill.reference || bill.id}`);
    if (!byVendor.has(bill.vendor_id)) byVendor.set(bill.vendor_id, []);
    byVendor.get(bill.vendor_id)!.push({ bill, amount: it.amount_cents });
  }
  const ids: number[] = [];
  ctx.db.tx(() => {
    let checkNo = p.reference;
    for (const [vendorId, list] of byVendor) {
      const lines: LineInput[] = [];
      for (const { bill, amount } of list) {
        // allocate across the bill's property lines proportionally
        const bl = ctx.db.all('SELECT property_id, unit_id, amount_cents FROM transaction_lines WHERE transaction_id=? AND gl_account_id=?', [bill.id, ap]);
        const tot = bl.reduce((s, x) => s - x.amount_cents, 0);
        let allocated = 0;
        bl.forEach((x, i) => {
          const share = i === bl.length - 1 ? amount - allocated : Math.round((amount * -x.amount_cents) / tot);
          allocated += share;
          lines.push({ gl_account_id: ap, amount_cents: share, property_id: x.property_id, unit_id: x.unit_id });
          lines.push({ gl_account_id: p.bank_account_id, amount_cents: -share, property_id: x.property_id, unit_id: x.unit_id });
        });
      }
      if (!checkNo && (p.payment_method ?? 'Check') === 'Check') {
        const next = ctx.db.value<number>('SELECT check_next FROM gl_accounts WHERE id=?', [p.bank_account_id]) || 1001;
        checkNo = String(next);
        ctx.db.run('UPDATE gl_accounts SET check_next=? WHERE id=?', [next + 1, p.bank_account_id]);
      }
      const payId = postTransaction(
        ctx,
        { type: 'Bill payment', date: p.date, vendor_id: vendorId, bank_account_id: p.bank_account_id, payment_method: p.payment_method ?? 'Check', reference: checkNo, memo: p.memo ?? 'Bill payment' },
        lines,
      );
      checkNo = undefined;
      for (const { bill, amount } of list) ctx.db.insert('bill_payments', { bill_id: bill.id, payment_id: payId, amount_cents: amount });
      ids.push(payId);
    }
  });
  return ids;
}

// ---------- banking ----------

export function createDeposit(ctx: Ctx, p: { bank_account_id: number; date: string; payment_ids: number[]; memo?: string }) {
  assert(p.payment_ids.length, 'Select at least one payment to deposit');
  const und = sysAccount(ctx, 'UNDEPOSITED');
  const lines: LineInput[] = [];
  for (const pid of p.payment_ids) {
    const pay = ctx.db.get('SELECT * FROM transactions WHERE id=? AND is_void=0', [pid]);
    assert(pay && !pay.deposit_id, `Payment ${pid} is unavailable for deposit`);
    const pl = ctx.db.all('SELECT property_id, unit_id, amount_cents FROM transaction_lines WHERE transaction_id=? AND gl_account_id=?', [pid, und]);
    assert(pl.length, `Payment ${pid} was not recorded to undeposited funds`);
    for (const x of pl) {
      lines.push({ gl_account_id: p.bank_account_id, amount_cents: x.amount_cents, property_id: x.property_id, unit_id: x.unit_id });
      lines.push({ gl_account_id: und, amount_cents: -x.amount_cents, property_id: x.property_id, unit_id: x.unit_id });
    }
  }
  return ctx.db.tx(() => {
    const id = postTransaction(ctx, { type: 'Deposit', date: p.date, bank_account_id: p.bank_account_id, memo: p.memo ?? 'Bank deposit' }, lines);
    for (const pid of p.payment_ids) ctx.db.run('UPDATE transactions SET deposit_id=? WHERE id=?', [id, pid]);
    return id;
  });
}

export function postCheck(ctx: Ctx, p: { bank_account_id: number; date: string; vendor_id?: number; owner_id?: number; payee?: string; reference?: string; memo?: string; lines: BillLine[] }) {
  const lines = p.lines.filter((l) => l.amount_cents);
  assert(lines.length, 'Add at least one line item');
  const out: LineInput[] = [];
  for (const l of lines) {
    out.push({ gl_account_id: l.gl_account_id, amount_cents: l.amount_cents, property_id: l.property_id, unit_id: l.unit_id, memo: l.memo });
    out.push({ gl_account_id: p.bank_account_id, amount_cents: -l.amount_cents, property_id: l.property_id, unit_id: l.unit_id, memo: l.memo });
  }
  let ref = p.reference;
  if (!ref) {
    const next = ctx.db.value<number>('SELECT check_next FROM gl_accounts WHERE id=?', [p.bank_account_id]) || 1001;
    ref = String(next);
    ctx.db.run('UPDATE gl_accounts SET check_next=? WHERE id=?', [next + 1, p.bank_account_id]);
  }
  return postTransaction(ctx, { type: 'Check', date: p.date, bank_account_id: p.bank_account_id, vendor_id: p.vendor_id, owner_id: p.owner_id, reference: ref, memo: p.memo ?? p.payee }, out);
}

export function postTransfer(ctx: Ctx, p: { from_account_id: number; to_account_id: number; date: string; amount_cents: number; property_id?: number | null; memo?: string }) {
  assert(p.from_account_id !== p.to_account_id, 'Choose two different bank accounts');
  assert(p.amount_cents > 0, 'Amount must be greater than zero');
  return postTransaction(ctx, { type: 'Transfer', date: p.date, bank_account_id: p.from_account_id, memo: p.memo ?? 'Bank transfer' }, [
    { gl_account_id: p.to_account_id, amount_cents: p.amount_cents, property_id: p.property_id ?? null },
    { gl_account_id: p.from_account_id, amount_cents: -p.amount_cents, property_id: p.property_id ?? null },
  ]);
}

export function postOwnerContribution(ctx: Ctx, p: { owner_id: number; property_id: number; bank_account_id: number; date: string; amount_cents: number; reference?: string; memo?: string }) {
  assert(p.amount_cents > 0, 'Amount must be greater than zero');
  return postTransaction(ctx, { type: 'Owner contribution', date: p.date, owner_id: p.owner_id, bank_account_id: p.bank_account_id, reference: p.reference, memo: p.memo ?? 'Owner contribution' }, [
    { gl_account_id: p.bank_account_id, amount_cents: p.amount_cents, property_id: p.property_id },
    { gl_account_id: sysAccount(ctx, 'OWNER_CONTRIB'), amount_cents: -p.amount_cents, property_id: p.property_id },
  ]);
}

export function postOwnerDistribution(ctx: Ctx, p: { owner_id: number; property_id: number; bank_account_id: number; date: string; amount_cents: number; reference?: string; memo?: string; payment_method?: string }) {
  assert(p.amount_cents > 0, 'Amount must be greater than zero');
  return postTransaction(ctx, { type: 'Owner distribution', date: p.date, owner_id: p.owner_id, bank_account_id: p.bank_account_id, reference: p.reference, payment_method: p.payment_method ?? 'Check', memo: p.memo ?? 'Owner distribution' }, [
    { gl_account_id: sysAccount(ctx, 'OWNER_DIST'), amount_cents: p.amount_cents, property_id: p.property_id },
    { gl_account_id: p.bank_account_id, amount_cents: -p.amount_cents, property_id: p.property_id },
  ]);
}

export function postJournalEntry(ctx: Ctx, p: { date: string; memo?: string; reference?: string; lines: LineInput[] }) {
  return postTransaction(ctx, { type: 'Journal entry', date: p.date || today(), memo: p.memo, reference: p.reference }, p.lines);
}

/** Cash available for a property = bank + undeposited balances attributed to the property. */
export function propertyCash(ctx: Ctx, propertyId: number, asOf?: string) {
  return ctx.db.value<number>(
    `SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id
     JOIN gl_accounts a ON a.id=l.gl_account_id
     WHERE t.is_void=0 AND l.property_id=? AND (a.is_bank=1 OR a.is_system='UNDEPOSITED') ${asOf ? 'AND t.date<=?' : ''}`,
    asOf ? [propertyId, asOf] : [propertyId],
  );
}

export function accountBalance(ctx: Ctx, accountId: number, asOf?: string, propertyId?: number) {
  const where = ['t.is_void=0', 'l.gl_account_id=?'];
  const params: any[] = [accountId];
  if (asOf) { where.push('t.date<=?'); params.push(asOf); }
  if (propertyId) { where.push('l.property_id=?'); params.push(propertyId); }
  return ctx.db.value<number>(`SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE ${where.join(' AND ')}`, params);
}
