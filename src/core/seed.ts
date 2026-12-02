import type { Ctx } from './context';
import { addDays, addMonths, today as realToday } from './util';
import * as L from './ledger';
import { properties, units, owners, leases } from './services/rentals';
import { listings, applicants } from './services/leasing';
import { ownershipAccounts, violations } from './services/associations';
import { vendors, workOrders, tasks, inspections } from './services/maintenance';
import { announcements } from './services/communication';
import { runDaily } from './services/engine';
import { budgets } from './services/accounting';
import { hashPassword } from './services/auth';
import { insurance } from './services/insurance';
import { bankFeed } from './services/bankfeed';
import { files } from './services/files';

/** Deterministic PRNG so sample data is stable. */
function rng(seed = 42) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

const FIRST = ['James', 'Maria', 'Robert', 'Linda', 'Michael', 'Aisha', 'David', 'Sofia', 'Daniel', 'Grace', 'Kevin', 'Priya', 'Marcus', 'Elena', 'Tyler', 'Hannah', 'Omar', 'Chloe', 'Andre', 'Naomi', 'Luis', 'Emily', 'Samuel', 'Zoe', 'Victor', 'Olivia', 'Jamal', 'Megan', 'Ethan', 'Leah'];
const LAST = ['Johnson', 'Garcia', 'Smith', 'Nguyen', 'Brown', 'Patel', 'Martinez', 'Lee', 'Wilson', 'Clark', 'Lopez', 'Harris', 'Young', 'Walker', 'Allen', 'King', 'Wright', 'Scott', 'Hill', 'Green', 'Adams', 'Baker', 'Nelson', 'Carter', 'Mitchell', 'Perez', 'Roberts', 'Turner', 'Phillips', 'Campbell'];

/**
 * Builds a realistic demo portfolio with ~9 months of history by replaying the
 * daily engine (rent charges, late fees) and simulated tenant payments.
 */
export async function seedDemo(ctx: Ctx) {
  const rand = rng(7);
  const t0 = realToday();
  const start = addMonths(t0.slice(0, 8) + '01', -9);
  const saveNow = ctx.now;
  ctx.now = () => start;

  // staff
  const staff: number[] = [];
  for (const [f, l, role, email] of [['Taylor', 'Reed', 'Property manager', 'taylor@example.com'], ['Jordan', 'Blake', 'Maintenance', 'jordan@example.com'], ['Casey', 'Morgan', 'Accountant', 'casey@example.com']] as const) {
    const { hash, salt } = await hashPassword('password123');
    staff.push(ctx.db.insert('users', { first_name: f, last_name: l, role, email, password_hash: hash, password_salt: salt }));
  }
  const me = ctx.userId ?? staff[0];

  // vendors
  const vdefs = [
    ['Rapid Rooter Plumbing', 'Plumbing', 'Mike', 'Rossi', 1], ['BrightSpark Electric', 'Electrical', 'Dana', 'Kim', 1], ['GreenLeaf Landscaping', 'Landscaping', 'Paul', 'Ortiz', 1],
    ['CoolAir HVAC Services', 'HVAC', 'Sam', 'Fischer', 1], ['SparkleClean Janitorial', 'Cleaning', 'Ana', 'Diaz', 1], ['City Water & Power', 'Utilities', null, null, 0],
    ['Shield Pest Control', 'Pest control', 'Ray', 'Coleman', 1], ['Allstate Property Insurance', 'Other', null, null, 0], ['Handy Fix General Contracting', 'General contractor', 'Lou', 'Becker', 1],
  ] as const;
  const glByNum = (n: string) => ctx.db.value<number>('SELECT id FROM gl_accounts WHERE number=?', [n]);
  const vendorGl: Record<string, string> = { Plumbing: '5000', Electrical: '5000', Landscaping: '5500', HVAC: '5000', Cleaning: '5600', Utilities: '5100', 'Pest control': '6200', Other: '5200', 'General contractor': '5000' };
  const vIds = vdefs.map(([company, cat, f, l, is1099], i) =>
    vendors.save(ctx, { company_name: company, category: cat, first_name: f, last_name: l, is_1099: is1099, email: `office${i}@vendor-example.com`, phone: `(555) 01${String(i).padStart(2, '0')}-2${i}00`, address1: `${100 + i * 17} Commerce Way`, city: 'Springfield', state: 'IL', zip: '62701', tax_id: is1099 ? `12-34567${i}${i}` : null, insurance_provider: 'Liberty Mutual', insurance_policy: `POL-${4400 + i}`, insurance_expiration: addDays(t0, i === 3 ? 12 : i === 6 ? -5 : 120 + i * 30), default_gl_account_id: glByNum(vendorGl[cat]) }),
  );

  // owners
  const oIds = [
    owners.save(ctx, { first_name: 'Richard', last_name: 'Hale', email: 'rhale@example.com', phone: '(555) 210-3344', address1: '18 Lakeview Dr', city: 'Springfield', state: 'IL', zip: '62704', tax_id: '987-65-4321', management_agreement_start: start }),
    owners.save(ctx, { company_name: 'Maple Holdings LLC', is_company: 1, first_name: 'Susan', last_name: 'Park', email: 'susan@mapleholdings.example', phone: '(555) 210-7788', address1: '400 Market St Ste 12', city: 'Springfield', state: 'IL', zip: '62701', tax_id: '45-1239876', management_agreement_start: start }),
    owners.save(ctx, { first_name: 'Elaine', last_name: 'Cho', email: 'echo@example.com', phone: '(555) 210-9911', address1: '7 Birch Ct', city: 'Chatham', state: 'IL', zip: '62629', management_agreement_start: start }),
  ];

  // rental properties
  const pdefs = [
    { name: 'Oakwood Apartments', subtype: 'Multi-Family', address1: '1200 Oakwood Ave', city: 'Springfield', state: 'IL', zip: '62702', year_built: 1998, units: 8, rent: 1250, owner: 1, fee: 8, reserve: 150000 },
    { name: 'Riverside Townhomes', subtype: 'Townhome', address1: '45 Riverside Ln', city: 'Springfield', state: 'IL', zip: '62703', year_built: 2008, units: 6, rent: 1650, owner: 1, fee: 8, reserve: 100000 },
    { name: '22 Elm Street', subtype: 'Single-Family', address1: '22 Elm St', city: 'Chatham', state: 'IL', zip: '62629', year_built: 1985, units: 1, rent: 1895, owner: 0, fee: 10, reserve: 50000 },
    { name: 'Maple Court Duplex', subtype: 'Duplex', address1: '310 Maple Ct', city: 'Springfield', state: 'IL', zip: '62704', year_built: 1972, units: 2, rent: 1100, owner: 2, fee: 10, reserve: 50000 },
    { name: 'Downtown Commerce Center', subtype: 'Office', category: 'Commercial', address1: '88 Main St', city: 'Springfield', state: 'IL', zip: '62701', year_built: 2001, units: 3, rent: 2800, owner: 1, fee: 6, reserve: 200000 },
  ];
  const propIds: number[] = [];
  const allUnits: { id: number; property_id: number; rent: number }[] = [];
  for (const d of pdefs) {
    const pid = properties.save(ctx, { name: d.name, category: (d as any).category ?? 'Residential', subtype: d.subtype, address1: d.address1, city: d.city, state: d.state, zip: d.zip, year_built: d.year_built, management_fee_pct: d.fee, reserve_cents: d.reserve, manager_user_id: me, owner_id: oIds[d.owner] });
    propIds.push(pid);
    for (let i = 0; i < d.units; i++) {
      const num = d.units === 1 ? 'Main' : (d as any).category === 'Commercial' ? `Suite ${100 + i * 10}` : d.units <= 2 ? (i === 0 ? 'A' : 'B') : String(101 + (i % 4) + Math.floor(i / 4) * 100);
      const beds = (d as any).category === 'Commercial' ? null : 1 + (i % 3);
      const rent = Math.round((d.rent + (beds ? (beds - 1) * 150 : i * 200)) / 5) * 5;
      const uid = units.save(ctx, { property_id: pid, unit_number: num, beds, baths: beds ? Math.max(1, beds - 0.5) : 1, sqft: (d as any).category === 'Commercial' ? 1400 + i * 300 : 650 + (beds || 1) * 250, market_rent_cents: rent * 100 });
      allUnits.push({ id: uid, property_id: pid, rent: rent * 100 });
    }
  }

  // leases: most units occupied; a couple vacant
  let ni = 0;
  const leaseIds: number[] = [];
  const payerProfile = new Map<number, 'good' | 'late' | 'delinquent'>();
  allUnits.forEach((u, idx) => {
    if (idx === 3 || idx === 11 || idx === 17) return; // vacant units
    const tenantsN = rand() > 0.6 ? 2 : 1;
    const nts = [];
    for (let k = 0; k < tenantsN; k++) {
      const f = FIRST[ni % FIRST.length], l = LAST[(ni * 7) % LAST.length];
      ni++;
      nts.push({ first_name: f, last_name: l, email: `${f}.${l}${ni}@example.com`.toLowerCase(), phone: `(555) 3${String(ni).padStart(2, '0')}-${1000 + ni * 37}`, emergency_name: `${FIRST[(ni + 5) % 30]} ${l}`, emergency_phone: `(555) 900-${2000 + ni}` });
    }
    const monthsAgo = 9 - Math.floor(rand() * 4);
    const s = addMonths(t0.slice(0, 8) + '01', -monthsAgo);
    const termMonths = idx % 5 === 0 ? 10 : 12;
    const end = addDays(addMonths(s, termMonths), -1);
    const id = leases.create(ctx, { unit_id: u.id, lease_type: 'Fixed w/rollover', start_date: s, end_date: end, rent_cents: u.rent, deposit_cents: u.rent, rent_due_day: 1, new_tenants: nts, signed: 1 });
    leaseIds.push(id);
    payerProfile.set(id, idx % 9 === 4 ? 'delinquent' : idx % 4 === 1 ? 'late' : 'good');
  });

  // association
  const assoc = properties.save(ctx, { name: 'Willow Creek HOA', category: 'Association', subtype: 'Homeowners association', address1: '1 Willow Creek Blvd', city: 'Springfield', state: 'IL', zip: '62711', dues_cents: 25000, fiscal_year_end: '12-31', reserve_cents: 2500000, manager_user_id: me });
  const oaIds: number[] = [];
  for (let i = 0; i < 8; i++) {
    const uid = units.save(ctx, { property_id: assoc, unit_number: `${10 + i * 2} Willow Creek Blvd`, beds: 3, baths: 2, sqft: 1800 + i * 50 });
    const f = FIRST[(i + 11) % 30], l = LAST[(i + 13) % 30];
    oaIds.push(ownershipAccounts.create(ctx, { unit_id: uid, dues_cents: 25000, date_of_purchase: addMonths(start, -24 - i), dues_start: start, new_owners: [{ first_name: f, last_name: l, email: `${f}.${l}.hoa@example.com`.toLowerCase(), phone: `(555) 44${i}-${3000 + i}` }] }));
  }
  ctx.db.run("UPDATE ownership_account_owners SET is_board_member=1, board_position='President' WHERE ownership_account_id=?", [oaIds[0]]);
  ctx.db.run("UPDATE ownership_account_owners SET is_board_member=1, board_position='Treasurer' WHERE ownership_account_id=?", [oaIds[1]]);

  // recurring bills
  const recurringBills = [
    { vendor: 5, prop: 0, gl: '5100', amt: 42000, memo: 'Water & sewer' },
    { vendor: 2, prop: 0, gl: '5500', amt: 35000, memo: 'Monthly landscaping' },
    { vendor: 2, prop: 1, gl: '5500', amt: 28000, memo: 'Monthly landscaping' },
    { vendor: 6, prop: 0, gl: '6200', amt: 9500, memo: 'Pest control service' },
    { vendor: 2, prop: propIds.length, gl: '5500', amt: 60000, memo: 'Common area landscaping' },
  ];
  for (const b of recurringBills) {
    const pid = b.prop === propIds.length ? assoc : propIds[b.prop];
    ctx.db.insert('recurring', { kind: 'Bill', vendor_id: vIds[b.vendor], property_id: pid, gl_account_id: glByNum(b.gl), amount_cents: b.amt, memo: b.memo, frequency: 'Monthly', next_date: addDays(start, 9) });
  }

  // Replay history month by month
  const opBank = L.sysAccount(ctx, 'OPERATING_BANK');
  let cursor = start;
  while (cursor <= t0) {
    ctx.now = () => cursor;
    runDaily(ctx, cursor);
    const day = Number(cursor.slice(8, 10));
    if (day === 1 || day === 3 || day === 9 || day === 15) {
      for (const id of leaseIds) {
        const l = ctx.db.get('SELECT status, rent_cents FROM leases WHERE id=?', [id]);
        if (!l || l.status !== 'Active') continue;
        const prof = payerProfile.get(id)!;
        const bal = L.residentBalance(ctx, { lease_id: id });
        if (bal <= 0) continue;
        const payDay = prof === 'good' ? (id % 2 ? 1 : 3) : prof === 'late' ? 9 : 15;
        if (day !== payDay) continue;
        if (prof === 'delinquent' && cursor > addMonths(t0, -3)) continue; // stops paying
        const amount = prof === 'delinquent' ? Math.min(bal, l.rent_cents) : bal;
        L.postPayment(ctx, { lease_id: id }, { date: cursor, amount_cents: amount, payment_method: ['Check', 'ACH', 'Credit card', 'Money order'][id % 4], reference: String(2000 + Math.floor(rand() * 7000)) });
      }
      for (const oa of oaIds) {
        const bal = L.residentBalance(ctx, { ownership_account_id: oa });
        if (bal > 0 && day === 3 && !(oa === oaIds[5] && cursor > addMonths(t0, -2))) L.postPayment(ctx, { ownership_account_id: oa }, { date: cursor, amount_cents: bal, payment_method: 'ACH' });
      }
    }
    // weekly deposits of undeposited funds (except the last few days so some stay undeposited)
    if (new Date(cursor).getDay() === 5 && cursor < addDays(t0, -4)) {
      const und = ctx.db.all("SELECT t.id FROM transactions t JOIN transaction_lines l ON l.transaction_id=t.id WHERE l.gl_account_id=? AND t.deposit_id IS NULL AND t.is_void=0 AND l.amount_cents>0 AND t.type<>'Deposit' GROUP BY t.id", [L.sysAccount(ctx, 'UNDEPOSITED')]);
      if (und.length) L.createDeposit(ctx, { bank_account_id: opBank, date: cursor, payment_ids: und.map((r) => r.id) });
    }
    // pay bills on the 20th
    if (day === 20) {
      const open = ctx.db.all("SELECT id, total_cents FROM transactions WHERE type='Bill' AND is_void=0 AND date<?", [cursor]).filter((b) => L.billPaid(ctx, b.id) < b.total_cents);
      if (open.length) L.payBills(ctx, { bank_account_id: opBank, date: cursor, items: open.map((b) => ({ bill_id: b.id, amount_cents: b.total_cents - L.billPaid(ctx, b.id) })) });
    }
    // monthly owner distributions & management fees on the 28th
    if (day === 28) {
      for (const [i, pid] of propIds.entries()) {
        const ar = L.sysAccount(ctx, 'AR');
        const ms = cursor.slice(0, 8) + '01';
        const collected = -ctx.db.value<number>("SELECT COALESCE(SUM(l.amount_cents),0) FROM transaction_lines l JOIN transactions t ON t.id=l.transaction_id WHERE t.is_void=0 AND t.type='Payment' AND l.gl_account_id=? AND l.property_id=? AND t.date BETWEEN ? AND ?", [ar, pid, ms, cursor]);
        const pct = pdefs[i].fee;
        const fee = Math.round((collected * pct) / 100);
        if (fee > 0) L.postTransaction(ctx, { type: 'Management fee', date: cursor, reference: `MF-${cursor.slice(0, 7)}`, memo: `Management fee ${pct}%`, bank_account_id: opBank }, [{ gl_account_id: L.sysAccount(ctx, 'MGMT_FEE_EXPENSE'), amount_cents: fee, property_id: pid }, { gl_account_id: opBank, amount_cents: -fee, property_id: pid }]);
        const cash = L.propertyCash(ctx, pid);
        const held = -L.accountBalance(ctx, L.sysAccount(ctx, 'DEPOSIT_LIABILITY'), undefined, pid);
        const avail = cash - pdefs[i].reserve * 100 / 100 - held - 0;
        if (avail > 50000 && cursor < addDays(t0, -10)) L.postOwnerDistribution(ctx, { owner_id: oIds[pdefs[i].owner], property_id: pid, bank_account_id: opBank, date: cursor, amount_cents: Math.floor(avail * 0.8 / 100) * 100, payment_method: 'ACH' });
      }
    }
    cursor = addDays(cursor, 1);
  }

  ctx.now = () => t0;
  // one-off bills incl. a current unpaid one
  L.createBill(ctx, { vendor_id: vIds[7], date: addDays(t0, -20), due_date: addDays(t0, 10), reference: 'INS-2291', memo: 'Annual property insurance', lines: [{ gl_account_id: glByNum('5200'), property_id: propIds[0], amount_cents: 240000 }, { gl_account_id: glByNum('5200'), property_id: propIds[1], amount_cents: 185000 }] });
  L.createBill(ctx, { vendor_id: vIds[3], date: addDays(t0, -40), due_date: addDays(t0, -10), reference: 'CA-1187', memo: 'Rooftop unit service', lines: [{ gl_account_id: glByNum('5000'), property_id: propIds[4], amount_cents: 68500 }] });

  // work orders & tasks
  const woDefs = [
    { u: 0, v: 0, title: 'Kitchen sink leaking under cabinet', status: 'Completed', pr: 'High', parts: [{ description: 'Replace P-trap & supply lines', quantity: 1, unit_price_cents: 18500 }] },
    { u: 5, v: 3, title: 'AC not cooling', status: 'In progress', pr: 'High', parts: [{ description: 'Diagnostic visit', quantity: 1, unit_price_cents: 9500 }] },
    { u: 9, v: 1, title: 'Bathroom outlet not working', status: 'New', pr: 'Normal', parts: [] },
    { u: 12, v: 8, title: 'Replace damaged fence panel', status: 'New', pr: 'Low', parts: [] },
    { u: 2, v: 6, title: 'Ant problem in kitchen', status: 'Completed', pr: 'Normal', parts: [{ description: 'Interior treatment', quantity: 1, unit_price_cents: 12000 }] },
  ];
  for (const [i, w] of woDefs.entries()) {
    const u = allUnits[w.u];
    const taskId = tasks.save(ctx, { task_type: 'Resident request', category: 'Maintenance', subject: w.title, description: `Resident reported: ${w.title.toLowerCase()}.`, property_id: u.property_id, unit_id: u.id, priority: w.pr, status: 'In progress', assigned_user_id: staff[1], due_date: addDays(t0, i - 2), entry_permission: 'Entry allowed', requested_by_contact_id: ctx.db.value("SELECT lt.contact_id FROM leases l JOIN lease_tenants lt ON lt.lease_id=l.id WHERE l.unit_id=? AND l.status='Active' LIMIT 1", [u.id]) });
    const woId = workOrders.save(ctx, { task_id: taskId, vendor_id: vIds[w.v], property_id: u.property_id, unit_id: u.id, title: w.title, status: w.status, priority: w.pr, due_date: addDays(t0, i * 2 - 3), entry_allowed: 'Yes', parts: w.parts });
    if (w.status === 'Completed') {
      workOrders.createBill(ctx, { id: woId, date: addDays(t0, -6) });
      tasks.save(ctx, { id: taskId, subject: w.title, status: 'Completed' });
    }
  }
  const tdefs = [
    { type: 'To do', subject: 'Schedule annual fire extinguisher inspection', prop: 0, due: 5, pr: 'Normal', user: me },
    { type: 'To do', subject: 'Send renewal offers for expiring leases', prop: null, due: 2, pr: 'High', user: me },
    { type: 'Rental owner request', subject: 'Owner asks for Q3 expense breakdown', prop: 1, due: 3, pr: 'Normal', user: staff[2], owner: oIds[0] },
    { type: 'Contact request', subject: 'Prospect asking about pet policy', prop: 3, due: 1, pr: 'Low', user: null },
    { type: 'Resident request', subject: 'Request for additional parking permit', prop: 0, due: -2, pr: 'Normal', user: me },
    { type: 'To do', subject: 'Order replacement smoke detectors', prop: 1, due: -4, pr: 'High', user: staff[1] },
  ];
  for (const d of tdefs) tasks.save(ctx, { task_type: d.type, category: 'General', subject: d.subject, property_id: d.prop === null ? null : propIds[d.prop], priority: d.pr, assigned_user_id: d.user, due_date: addDays(t0, d.due), status: 'New', requested_by_owner_id: (d as any).owner });

  // listings for vacant units + applicants
  const vacantUnits = [allUnits[3], allUnits[11], allUnits[17]].filter(Boolean);
  const LEASE_TERMS = '12-month lease. First month\'s rent and the security deposit are due at signing. Renter\'s insurance required.';
  const CONTACT = { contact_name: 'Leasing office', contact_phone: '(555) 123-4567', contact_email: 'leasing@example.com' };
  listings.save(ctx, { unit_id: allUnits[3].id, rent_cents: allUnits[3].rent, deposit_cents: allUnits[3].rent, available_date: addDays(t0, 7), title: 'Sunny one-bedroom with in-unit laundry', description: 'Freshly painted one-bedroom with new plank flooring, a full-size washer and dryer, and one reserved parking space. Short walk to the bus line and Washington Park.', pets_allowed: 'Cats and dogs under 40 lb, $35/month pet rent', lease_terms: LEASE_TERMS, ...CONTACT });
  listings.save(ctx, { unit_id: allUnits[11].id, rent_cents: allUnits[11].rent, deposit_cents: allUnits[11].rent, available_date: addDays(t0, 14), title: 'End-unit townhome by the river trail', description: 'Two-level end unit with an open living and dining room, updated kitchen, half bath downstairs and a private patio that backs onto the river trail.', pets_allowed: 'Cats only', lease_terms: LEASE_TERMS, ...CONTACT });
  // allUnits[17] (Downtown Commerce Center - Suite 100) is vacant but deliberately left unlisted
  const apps = [
    { f: 'Nina', l: 'Hart', status: 'New', score: null, income: 520000 },
    { f: 'Leo', l: 'Fischer', status: 'Undecided', score: 712, income: 610000 },
    { f: 'Ivy', l: 'Santos', status: 'Approved', score: 745, income: 700000 },
  ];
  for (const [i, a] of apps.entries()) {
    const id = applicants.save(ctx, { unit_id: vacantUnits[i % vacantUnits.length]?.id, status: a.status, application_date: addDays(t0, -i - 1), desired_move_in: addDays(t0, 14), employer: ['Springfield General Hospital', 'State of Illinois', 'Midwest Logistics'][i], monthly_income_cents: a.income, current_address: `${30 + i} Pine St, Springfield, IL`, current_landlord: 'Prior Realty', current_rent_cents: 110000, application_fee_cents: 4500, application_fee_paid: 1, contact: { first_name: a.f, last_name: a.l, email: `${a.f}.${a.l}@example.com`.toLowerCase(), phone: `(555) 77${i}-1200` } });
    if (a.score) applicants.screen(ctx, { id, credit_score: a.score, background_result: 'No records found' });
  }

  // association violations
  violations.save(ctx, { kind: 'Violation', property_id: assoc, unit_id: ctx.db.value('SELECT unit_id FROM ownership_accounts WHERE id=?', [oaIds[3]]), category: 'Landscaping', title: 'Overgrown lawn', description: 'Lawn exceeds 6 inches in violation of section 4.2 of the CC&Rs.', status: 'Open', stage: 'First notice', due_date: addDays(t0, 14) });
  violations.save(ctx, { kind: 'Violation', property_id: assoc, unit_id: ctx.db.value('SELECT unit_id FROM ownership_accounts WHERE id=?', [oaIds[6]]), category: 'Trash', title: 'Trash cans visible from street', status: 'Open', stage: 'Second notice', due_date: addDays(t0, 7), fine_cents: 5000, charge_fine: true });
  violations.save(ctx, { kind: 'Architectural request', property_id: assoc, unit_id: ctx.db.value('SELECT unit_id FROM ownership_accounts WHERE id=?', [oaIds[2]]), category: 'Exterior', title: 'Install backyard deck', description: '12x16 composite deck, see attached plans.', status: 'Pending review', due_date: addDays(t0, 21) });

  // inspections, announcements, budget
  inspections.save(ctx, { property_id: propIds[0], unit_id: allUnits[3].id, inspection_type: 'Move-out', status: 'Completed', scheduled_date: addDays(t0, -12), completed_date: addDays(t0, -12), inspector_user_id: staff[1], summary: 'Unit in good condition; minor wall scuffs in bedroom.' });
  inspections.save(ctx, { property_id: propIds[1], unit_id: allUnits[9].id, inspection_type: 'Routine', status: 'Scheduled', scheduled_date: addDays(t0, 6), inspector_user_id: staff[1] });
  announcements.save(ctx, { subject: 'Annual fire alarm testing', body: 'Fire alarms will be tested on the first Tuesday of next month between 9am and noon. Please expect brief alarm sounds.', property_ids: [propIds[0], propIds[1]], posted_date: addDays(t0, -3), expiration_date: addDays(t0, 30) });
  announcements.save(ctx, { subject: 'Holiday office hours', body: 'Our office will be closed for the upcoming holiday. For emergencies call the maintenance line.', property_ids: [], posted_date: addDays(t0, -1), expiration_date: addDays(t0, 20) });
  const year = Number(t0.slice(0, 4));
  const grid: Record<string, number[]> = {};
  grid[glByNum('4000')] = Array(12).fill(1250000);
  grid[glByNum('5000')] = Array(12).fill(80000);
  grid[glByNum('5100')] = Array(12).fill(45000);
  grid[glByNum('5500')] = Array(12).fill(35000);
  budgets.save(ctx, { name: `Oakwood Apartments ${year} operating budget`, property_id: propIds[0], fiscal_year: year, grid });

  // renters insurance: required on most leases; a mix of MSI, third-party and uninsured
  leaseIds.forEach((id, i) => {
    const required = i % 5 !== 4;
    insurance.setRequired(ctx, { lease_id: id, required });
    if (i % 3 === 0) insurance.savePolicy(ctx, { lease_id: id, source: 'MSI', provider: 'MSI', policy_number: `MSI-${30100 + i}`, liability_cents: 10000000, effective_date: addMonths(t0, -6), expiration_date: addDays(addMonths(t0, 6), i) });
    else if (i % 3 === 1 && i % 2 === 0) insurance.savePolicy(ctx, { lease_id: id, source: 'Third party', provider: ['State Farm', 'Lemonade', 'Allstate'][i % 3], policy_number: `TP-${7700 + i}`, liability_cents: 30000000, effective_date: addMonths(t0, -10), expiration_date: addDays(t0, 20 + i * 3) });
  });

  // one occupied unit with notice given is listed ahead of move-out
  const noticeLease = leaseIds[leaseIds.length - 1];
  const noticeUnit = ctx.db.value<number>('SELECT unit_id FROM leases WHERE id=?', [noticeLease]);
  ctx.db.update('leases', noticeLease, { notice_date: addDays(t0, -10), move_out_date: addDays(t0, 25) });
  const nu = allUnits.find((u) => u.id === noticeUnit);
  if (nu) listings.save(ctx, { unit_id: nu.id, rent_cents: nu.rent, deposit_cents: nu.rent, available_date: addDays(t0, 30), title: 'Corner office suite, available next month', description: 'Current tenant moves out at the end of their term. Corner suite with windows on two sides, a private conference room and kitchenette. Showings by appointment.', lease_terms: '3- or 5-year commercial lease. Tenant improvements negotiable.', contact_name: 'Leasing office', contact_phone: '(555) 123-4567', contact_email: 'leasing@example.com' });

  // unit descriptions and amenities for every rental unit
  const DESC: Record<string, (u: any) => [string, string]> = {
    'Multi-Family': (u) => [`${u.beds}-bedroom apartment on the ${Number(u.unit_number) >= 200 ? 'second' : 'first'} floor with hardwood floors throughout the living areas, a tiled kitchen and plenty of closet space.`, u.beds > 1 ? 'In-unit washer/dryer, dishwasher, central air, reserved parking' : 'Shared laundry, dishwasher, central air, reserved parking'],
    Townhome: (u) => [`Two-level townhome with ${u.beds} bedroom${u.beds > 1 ? 's' : ''} upstairs, an open living and dining room, and a private patio.`, 'Attached garage, in-unit washer/dryer, patio, gas fireplace'],
    'Single-Family': () => ['Detached three-bedroom house with a fenced back yard, updated kitchen and a finished basement.', 'Fenced yard, two-car driveway, washer/dryer hookups, finished basement'],
    Duplex: (u) => [`Side-by-side duplex unit with its own entrance, ${u.beds} bedroom${u.beds > 1 ? 's' : ''} and a shared back yard.`, 'Private entrance, shared yard, off-street parking'],
    Office: (u) => [`Office suite of ${u.sqft} sq ft with open workspace, a private office and a kitchenette.`, 'Kitchenette, conference room access, after-hours HVAC, fiber internet'],
  };
  for (const u of ctx.db.all("SELECT u.id, u.unit_number, u.beds, u.sqft, p.subtype FROM units u JOIN properties p ON p.id=u.property_id WHERE p.category<>'Association'")) {
    const f = DESC[u.subtype];
    if (f) { const [description, features] = f(u); ctx.db.update('units', u.id, { description, features }); }
  }

  // a vacant single-family home that has not been listed yet (shows on the Unlisted tab)
  const linden = properties.save(ctx, { name: '18 Linden Lane', category: 'Residential', subtype: 'Single-Family', address1: '18 Linden Ln', city: 'Springfield', state: 'IL', zip: '62704', year_built: 1994, management_fee_pct: 9, manager_user_id: me, owner_id: oIds[2], description: 'Colonial-style house on a quiet cul-de-sac, five minutes from schools and shopping.', amenities: 'Cul-de-sac, mature trees, two-car garage' });
  const lindenUnit = units.save(ctx, { property_id: linden, unit_number: '1', beds: 3, baths: 2.5, sqft: 1850, market_rent_cents: 215000, description: 'Three-bedroom, two-and-a-half-bath colonial with an attached two-car garage, eat-in kitchen, family room with fireplace and a large back deck.', features: 'Two-car garage, fireplace, back deck, central air, washer/dryer included' });

  // free sample photos (Pexels licence), loaded lazily so they stay out of the main bundle
  const { SAMPLE_PHOTOS } = await import('./sample-photos');
  const photo = (k: string) => SAMPLE_PHOTOS.find((x) => x.key === k)!;
  const attach = async (unitId: number, keys: string[]) => {
    for (const k of keys) {
      const ph = photo(k);
      await files.upload(ctx, { title: ph.title, file_name: `${k}.jpg`, mime_type: 'image/jpeg', data_base64: ph.data_base64, category: 'Photo', entity_type: 'unit', entity_id: unitId, description: `${ph.credit} — ${ph.source}` });
    }
  };
  await attach(allUnits[3].id, ['living', 'kitchen', 'bedroom']);
  await attach(allUnits[11].id, ['living-empty', 'kitchen']);
  await attach(allUnits[17].id, ['office']);
  if (nu) await attach(nu.id, ['office']);
  await attach(lindenUnit, ['house', 'room-empty']);

  // bank feed: recent operating bank activity, mostly matched, a few left for review
  const recentBank = ctx.db.all("SELECT t.id, t.date, t.type, t.reference, SUM(l.amount_cents) amt FROM transactions t JOIN transaction_lines l ON l.transaction_id=t.id WHERE t.is_void=0 AND l.gl_account_id=? GROUP BY t.id HAVING amt<>0 ORDER BY t.date DESC, t.id DESC LIMIT 6", [opBank]);
  const feedLines = recentBank.map((r) => ({ date: addDays(r.date, 1), description: `${r.type.toUpperCase()}${r.reference ? ' ' + r.reference : ''}`, reference: r.reference ?? null, amount_cents: r.amt }));
  feedLines.push({ date: addDays(t0, -2), description: 'MONTHLY SERVICE FEE', reference: null, amount_cents: -1500 });
  feedLines.push({ date: addDays(t0, -1), description: 'INTEREST PAYMENT', reference: null, amount_cents: 312 });
  bankFeed.importLines(ctx, { bank_account_id: opBank, lines: feedLines });
  const feedRows = ctx.db.all('SELECT id FROM bank_transactions WHERE bank_account_id=? ORDER BY id', [opBank]);
  recentBank.slice(2).forEach((r, i) => bankFeed.match(ctx, { id: feedRows[i + 2].id, transaction_id: r.id }));

  ctx.now = saveNow;
  return { properties: propIds.length + 1, units: allUnits.length + 8, leases: leaseIds.length };
}
