import type { DB } from './db';

type Acct = [number: string, name: string, type: string, subtype: string, sys?: string, bank?: boolean];

export const DEFAULT_CHART: Acct[] = [
  ['1000', 'Operating Bank Account', 'Asset', 'Cash', 'OPERATING_BANK', true],
  ['1010', 'Security Deposit Bank Account', 'Asset', 'Cash', 'DEPOSIT_BANK', true],
  ['1100', 'Undeposited Funds', 'Asset', 'Cash', 'UNDEPOSITED'],
  ['1200', 'Accounts Receivable', 'Asset', 'Accounts receivable', 'AR'],
  ['1300', 'Prepaid Expenses', 'Asset', 'Current asset'],
  ['1500', 'Buildings & Improvements', 'Asset', 'Fixed asset'],
  ['2000', 'Accounts Payable', 'Liability', 'Accounts payable', 'AP'],
  ['2100', 'Security Deposit Liability', 'Liability', 'Current liability', 'DEPOSIT_LIABILITY'],
  ['2200', 'Prepaid Rent', 'Liability', 'Current liability', 'PREPAID_RENT'],
  ['2300', 'Sales Tax Payable', 'Liability', 'Current liability'],
  ['2500', 'Mortgage Payable', 'Liability', 'Long-term liability'],
  ['3000', 'Owner Contributions', 'Equity', 'Equity', 'OWNER_CONTRIB'],
  ['3100', 'Owner Distributions', 'Equity', 'Equity', 'OWNER_DIST'],
  ['3900', 'Retained Earnings', 'Equity', 'Retained earnings', 'RETAINED_EARNINGS'],
  ['4000', 'Rent Income', 'Income', 'Rental income', 'RENT_INCOME'],
  ['4010', 'Concessions', 'Income', 'Rental income', 'CONCESSIONS'],
  ['4100', 'Late Fee Income', 'Income', 'Fee income', 'LATE_FEE_INCOME'],
  ['4200', 'Application Fee Income', 'Income', 'Fee income', 'APP_FEE_INCOME'],
  ['4300', 'Association Dues', 'Income', 'Association income', 'DUES_INCOME'],
  ['4400', 'Utility Reimbursement', 'Income', 'Other income'],
  ['4500', 'Parking Income', 'Income', 'Other income'],
  ['4600', 'Pet Fee Income', 'Income', 'Fee income'],
  ['4900', 'Other Income', 'Income', 'Other income', 'OTHER_INCOME'],
  ['5000', 'Repairs & Maintenance', 'Expense', 'Operating expense', 'REPAIRS'],
  ['5100', 'Utilities', 'Expense', 'Operating expense'],
  ['5200', 'Insurance', 'Expense', 'Operating expense'],
  ['5300', 'Property Taxes', 'Expense', 'Operating expense'],
  ['5400', 'Management Fees', 'Expense', 'Operating expense', 'MGMT_FEE_EXPENSE'],
  ['5500', 'Landscaping', 'Expense', 'Operating expense'],
  ['5600', 'Cleaning & Janitorial', 'Expense', 'Operating expense'],
  ['5700', 'Advertising', 'Expense', 'Operating expense'],
  ['5800', 'Legal & Professional Fees', 'Expense', 'Operating expense'],
  ['5900', 'Supplies', 'Expense', 'Operating expense'],
  ['6000', 'HOA Fees', 'Expense', 'Operating expense'],
  ['6100', 'Mortgage Interest', 'Expense', 'Non-operating expense'],
  ['6200', 'Pest Control', 'Expense', 'Operating expense'],
  ['6300', 'Trash Removal', 'Expense', 'Operating expense'],
  ['6400', 'Bank Fees', 'Expense', 'Operating expense'],
];

export const DEFAULT_SETTINGS: Record<string, any> = {
  company_name: 'My Property Management Co.',
  company_email: '',
  company_phone: '',
  company_address: '',
  late_fee_enabled: true,
  late_fee_type: 'Flat', // Flat | Percent
  late_fee_amount: 5000, // cents, or basis points*100 if percent
  late_fee_percent: 5,
  late_fee_grace_days: 5,
  late_fee_max_cents: 0,
  auto_post_recurring: true,
  rollover_to_month_to_month: true,
  fiscal_year_start_month: 1,
  default_payment_method: 'Check',
  smtp_host: '', smtp_port: 587, smtp_secure: false, smtp_user: '', smtp_pass: '', smtp_from: '',
  expiring_lease_window_days: 90,
  vendor_categories: ['Appliance repair', 'Cleaning', 'Electrical', 'General contractor', 'HVAC', 'Landscaping', 'Locksmith', 'Painting', 'Pest control', 'Plumbing', 'Roofing', 'Snow removal', 'Utilities', 'Other'],
  task_categories: ['General', 'Maintenance', 'Complaint', 'Feedback/suggestion', 'Lease', 'Move in/out', 'Payments', 'Other'],
  file_categories: ['Uncategorized', 'Lease', 'Application', 'Insurance', 'Inspection', 'Invoice', 'Notice', 'Photo', 'Tax', 'Other'],
};

export const DEFAULT_TEMPLATES = [
  {
    kind: 'Email', name: 'Rent reminder', category: 'Payments',
    subject: 'Rent reminder for {{unit}}',
    body: 'Hi {{first_name}},\n\nThis is a friendly reminder that your rent of {{rent}} for {{property}} {{unit}} is due on the {{due_day}}.\nYour current balance is {{balance}}.\n\nThank you,\n{{company_name}}',
  },
  {
    kind: 'Email', name: 'Past due balance', category: 'Payments',
    subject: 'Past due balance on your account',
    body: 'Hi {{first_name}},\n\nOur records show a past due balance of {{balance}} on your account for {{property}} {{unit}}. Please submit payment as soon as possible to avoid additional late fees.\n\n{{company_name}}\n{{company_phone}}',
  },
  {
    kind: 'Email', name: 'Lease renewal offer', category: 'Lease',
    subject: 'Your lease at {{property}} is up for renewal',
    body: 'Hi {{first_name}},\n\nYour lease for {{property}} {{unit}} ends on {{lease_end}}. We would love to have you stay! Please contact us to discuss renewal options.\n\n{{company_name}}',
  },
  {
    kind: 'Email', name: 'Maintenance scheduled', category: 'Maintenance',
    subject: 'Maintenance scheduled at {{property}}',
    body: 'Hi {{first_name}},\n\nWe have scheduled maintenance for your unit. A technician will be on site soon. Please contact us with any questions.\n\n{{company_name}}',
  },
  {
    kind: 'Letter', name: 'Notice to pay or quit', category: 'Notice',
    subject: 'NOTICE TO PAY RENT OR QUIT',
    body: '{{date}}\n\n{{full_name}}\n{{property}} {{unit}}\n{{address}}\n\nYou are hereby notified that you owe a balance of {{balance}} for the premises listed above. You are required to pay the full balance within the period required by law or vacate the premises.\n\nSincerely,\n\n{{company_name}}\n{{company_address}}',
  },
  {
    kind: 'Letter', name: 'Move-in welcome letter', category: 'Lease',
    subject: 'Welcome home!',
    body: '{{date}}\n\nDear {{full_name}},\n\nWelcome to {{property}}! Your lease begins on {{lease_start}} and monthly rent is {{rent}}, due on the {{due_day}} of each month.\n\nPlease reach out to us at {{company_phone}} with any questions.\n\nWarm regards,\n{{company_name}}',
  },
  {
    kind: 'Text', name: 'Rent due text', category: 'Payments',
    subject: '', body: '{{company_name}}: Hi {{first_name}}, rent of {{rent}} is due on the {{due_day}}. Balance: {{balance}}.',
  },
];

export function installDefaults(db: DB) {
  if (!db.value<number>('SELECT COUNT(*) FROM gl_accounts')) {
    for (const [number, name, type, subtype, sys, bank] of DEFAULT_CHART) {
      db.insert('gl_accounts', { number, name, type, subtype, is_system: sys ?? null, is_bank: bank ? 1 : 0, bank_name: bank ? 'First National Bank' : null, bank_account_type: bank ? 'Checking' : null });
    }
  }
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    db.run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', [k, JSON.stringify(v)]);
  }
  if (!db.value<number>('SELECT COUNT(*) FROM templates')) {
    for (const t of DEFAULT_TEMPLATES) db.insert('templates', t);
  }
}
