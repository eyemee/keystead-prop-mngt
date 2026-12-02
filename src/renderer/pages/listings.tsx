import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Async, Badge, Card, DataTable, Dropdown, Empty, Money, PageHeader, Tabs, useAction, useConfirm, useData, useToast } from '../components/ui';
import { EntitySelect, FormFields, useForm } from '../components/forms';
import { uploadFiles } from '../components/panels';
import { bridge } from '../platform';
import { useSession } from '../session';
import { fmtDate, today } from '../../core/util';
import { Icon } from '../components/Icon';

type View = 'Listed' | 'Unlisted';
const VIEWS: View[] = ['Listed', 'Unlisted'];
const unitName = (r: any) => `${r.property_name}${r.property_type ? ` (${r.property_type})` : ''} - ${r.unit_number}`;
const beds = (n: number | null) => (n == null ? '' : `${n} Bed`);
const baths = (n: number | null) => (n == null ? '' : `${n} Bath`);

async function exportListing(unitId: number) {
  const r = await api.listings.getHtml(unitId);
  const bytes = new TextEncoder().encode(r.html);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return bridge.saveFile({ name: r.file_name, data_base64: btoa(bin) });
}

/* ---------------------------------------------------------------- list */

export function Listings() {
  const [sp, setSp] = useSearchParams();
  const view: View = sp.get('view') === 'Unlisted' ? 'Unlisted' : 'Listed';
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const state = useData(() => api.listings.list({ view, property_id: propertyId ?? undefined }), [view, propertyId]);
  const nav = useNavigate();
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const { open } = useSession();
  const toast = useToast();

  // legacy deep link: /leasing/listings?unit=12
  useEffect(() => { const u = Number(sp.get('unit')); if (u) nav(`/leasing/listings/${u}`, { replace: true }); }, [sp]);
  useEffect(() => setSelected(new Set()), [view, propertyId]);

  const ids = [...selected];
  const bulk = async () => {
    if (view === 'Listed') {
      if (!(await confirm(`Delist ${ids.length} unit${ids.length === 1 ? '' : 's'}? They move to Unlisted units.`, { ok: 'Delist' }))) return;
      if (await run(() => api.listings.unpublishMany({ unit_ids: ids }), `${ids.length} unit${ids.length === 1 ? '' : 's'} delisted`)) setSelected(new Set());
    } else {
      const r = await run(() => api.listings.publishMany({ unit_ids: ids }));
      if (r) {
        toast(`${r.listed} unit${r.listed === 1 ? '' : 's'} listed${r.skipped.length ? `. Set a rent first for: ${r.skipped.join(', ')}` : ''}`, r.skipped.length ? 'error' : 'ok');
        setSelected(new Set());
      }
    }
  };
  const go = (r: any) => nav(`/leasing/listings/${r.unit_id}?view=${view}`);

  return (
    <>
      <PageHeader title="Listings" sub="Units on the market, and vacant units you have not listed yet" />
      <Tabs tabs={VIEWS.map((v) => ({ id: v, label: `${v} units` }))} value={view} onChange={(v) => setSp({ view: v })} />
      <Card tight>
        <Async state={state}>
          {(rows) => (
            <DataTable exportName={`${view.toLowerCase()}-units`} rows={rows} rowKey="unit_id" onRowClick={go}
              selectable selected={selected} onSelect={(s) => setSelected(s as Set<number>)} openLabel={view === 'Listed' ? 'View listing' : 'View unit'}
              rowLabel={(r: any) => `Actions for ${unitName(r)}`}
              rowMenu={(r: any) => [view === 'Listed'
                ? { label: 'Delist unit', onClick: () => run(() => api.listings.unlist(r.unit_id), 'Unit delisted') }
                : { label: 'List unit…', to: `/leasing/listings/${r.unit_id}?view=Unlisted&edit=listing` },
                { label: 'Export to HTML', disabled: !r.listing_id, onClick: () => run(() => exportListing(r.unit_id), 'Listing exported') },
                'sep',
                { label: 'New application', onClick: () => open('applicant', { unit_id: r.unit_id }) },
                { label: 'New lease', onClick: () => open('lease', { unit_id: r.unit_id, property_id: r.property_id }) }]}
              toolbar={
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <div style={{ width: 240 }}><EntitySelect source="rentalProperty" value={propertyId} onChange={setPropertyId} placeholder="All rentals" /></div>
                  <span className="muted small">{rows.length} match{rows.length === 1 ? '' : 'es'}</span>
                  {ids.length > 0 && <>
                    <span className="small"><b>{ids.length}</b> selected</span>
                    <button className={`btn sm ${view === 'Listed' ? '' : 'primary'}`} disabled={busy} onClick={bulk}>{view === 'Listed' ? 'Delist selected' : 'List selected'}</button>
                    <button className="btn sm ghost" onClick={() => setSelected(new Set())}>Clear</button>
                  </>}
                </div>
              }
              empty={<Empty icon="key" title={view === 'Listed' ? 'No units are listed' : 'Every vacant unit is listed'}>{view === 'Listed' ? <button className="btn sm" onClick={() => setSp({ view: 'Unlisted' })}>See unlisted units</button> : null}</Empty>}
              initialSort={{ key: view === 'Listed' ? 'listed_date' : 'unit', dir: 1 }}
              columns={[
                ...(view === 'Listed' ? [{ key: 'listed_date', label: 'Listed', type: 'date' as const, render: (r: any) => <Link to={`/leasing/listings/${r.unit_id}?view=${view}`} onClick={(e) => e.stopPropagation()}>{fmtDate(r.listed_date)}</Link> }] : []),
                { key: 'available_date', label: 'Available', type: 'date' },
                { key: 'unit', label: 'Unit', value: unitName, render: (r: any) => <>{unitName(r)}{r.occupied && <> <Badge tone="warn">Notice given</Badge></>}</> },
                { key: 'beds', label: 'Beds', value: (r: any) => r.beds, render: (r: any) => beds(r.beds) },
                { key: 'baths', label: 'Baths', value: (r: any) => r.baths, render: (r: any) => baths(r.baths) },
                { key: 'sqft', label: 'Size', type: 'number' },
                ...(view === 'Unlisted' ? [{ key: 'days_vacant', label: 'Days vacant', type: 'number' as const }] : []),
                { key: 'rent', label: view === 'Listed' ? 'Listing rent' : 'Market rent', type: 'money', value: (r: any) => r.rent_cents ?? r.market_rent_cents },
              ]} />
          )}
        </Async>
      </Card>
    </>
  );
}

/* ---------------------------------------------------------------- detail */

function Section({ title, editing, onEdit, children }: { title: string; editing?: boolean; onEdit?: () => void; children: React.ReactNode }) {
  return (
    <section className="ls-sec">
      <h2>{title} {onEdit && !editing && <button className="btn link" onClick={onEdit}>Edit</button>}</h2>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="ls-fact"><div className="k">{label}</div><div className="v">{children || '—'}</div></div>;
}

function InlineForm({ initial, fields, onSave, onCancel, cols = 3, submitLabel = 'Save', children }: { initial: any; fields: any[]; onSave: (v: any) => Promise<any>; onCancel: () => void; cols?: 2 | 3; submitLabel?: string; children?: (v: any) => React.ReactNode }) {
  const { values, set } = useForm(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    for (const f of fields) if (f.required && (values[f.name] === undefined || values[f.name] === null || values[f.name] === '')) { setErr(`${f.label.replace(/ \(required\)$/i, '')} is required`); return; }
    setBusy(true); setErr(null);
    try { await onSave(values); toast('Saved'); onCancel(); } catch (ex: any) { setErr(ex?.message || String(ex)); } finally { setBusy(false); }
  };
  return (
    <form className="ls-edit" onSubmit={submit}>
      {err && <div className="alert">{err}</div>}
      <FormFields fields={fields} values={values} set={set} cols={cols} />
      {children?.(values)}
      <div className="row" style={{ marginTop: 16 }}>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function UnitImage({ id, alt, className }: { id: number; alt: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.files.download(id).then((f) => { if (live) setSrc(`data:${f.mime_type};base64,${f.data_base64}`); }).catch(() => undefined);
    return () => { live = false; };
  }, [id]);
  return src ? <img className={className} src={src} alt={alt} /> : <div className={`${className} ls-img-ph`} aria-hidden="true" />;
}

export function ListingDetail() {
  const unitId = Number(useParams().unitId);
  const [sp, setSp] = useSearchParams();
  const view = (sp.get('view') === 'Unlisted' ? 'Unlisted' : sp.get('view') === 'Listed' ? 'Listed' : undefined) as View | undefined;
  const state = useData(() => api.listings.getDetail({ unit_id: unitId, view }), [unitId, view]);
  const [editing, setEditing] = useState<string | null>(sp.get('edit'));
  const nav = useNavigate();
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const { user } = useSession();

  useEffect(() => setEditing(sp.get('edit')), [unitId]);
  const stopEdit = () => { setEditing(null); if (sp.get('edit')) { sp.delete('edit'); setSp(sp, { replace: true }); } };
  const goto = (id: number | null, v: string) => id && nav(`/leasing/listings/${id}?view=${v}`);

  return (
    <Async state={state}>
      {(d) => {
        const l = d.listing;
        const listingInitial = {
          unit_id: unitId,
          rent_cents: l?.rent_cents ?? d.unit.market_rent_cents ?? null,
          deposit_cents: l?.deposit_cents ?? l?.rent_cents ?? d.unit.market_rent_cents ?? null,
          available_date: l?.available_date ?? today(),
          contact_name: l?.contact_name ?? `${user.first_name} ${user.last_name}`.trim(),
          contact_phone: l?.contact_phone ?? '',
          contact_email: l?.contact_email ?? user.email ?? '',
          title: l?.title ?? '',
          pets_allowed: l?.pets_allowed ?? '',
        };
        const exportHtml = () => exportListing(unitId);
        return (
          <>
            <PageHeader title={d.label} sub={d.address}
              crumbs={[{ label: 'Listings', to: `/leasing/listings?view=${d.view}` }, { label: `${d.view} units`, to: `/leasing/listings?view=${d.view}` }, { label: d.unit.unit_number }]}
              actions={<>
                {d.is_listed
                  ? <button className="btn" disabled={busy} onClick={async () => { if (await confirm('Delist this unit? It moves to Unlisted units.', { ok: 'Delist' })) run(() => api.listings.unlist(unitId), 'Unit delisted'); }}>Delist unit</button>
                  : <button className="btn primary" onClick={() => setEditing('listing')}>List unit</button>}
                <div className="btn-group" role="group" aria-label={`${d.view} units, ${d.position ?? '–'} of ${d.count}`}>
                  <button className="btn" disabled={!d.prev_id} onClick={() => goto(d.prev_id, d.view)} aria-label="Previous unit"><Icon name="chevron" size={16} className="flip" /></button>
                  <Link className="btn" to={`/leasing/listings?view=${d.view}`} aria-label="Back to list"><Icon name="menu" size={16} /></Link>
                  <button className="btn" disabled={!d.next_id} onClick={() => goto(d.next_id, d.view)} aria-label="Next unit"><Icon name="chevron" size={16} /></button>
                </div>
              </>} />

            <div className="ls-grid">
              <Card className="ls-main">
                <div className="ls-top">
                  {d.images[0] ? <UnitImage id={d.images[0].id} alt={d.images[0].title || d.label} className="ls-hero" /> : <div className="ls-hero ls-img-ph"><Icon name="building" size={32} /><span>No photo yet</span></div>}
                  <Section title="Listing details" editing={editing === 'listing'} onEdit={() => setEditing('listing')}>
                    {editing === 'listing' ? (
                      <InlineForm initial={listingInitial} onCancel={stopEdit} submitLabel={d.is_listed ? 'Update listing' : 'Post listing'}
                        onSave={(v) => api.listings.save({ ...v, is_published: 1 })}
                        fields={[
                          { name: 'rent_cents', label: 'Rent (required)', type: 'money', required: true },
                          { name: 'deposit_cents', label: 'Deposit', type: 'money' },
                          { name: 'available_date', label: 'Available (required)', type: 'date', required: true },
                          { name: 'contact_name', label: 'Contact (required)', required: true },
                          { name: 'contact_phone', label: 'Contact phone', type: 'tel' },
                          { name: 'contact_email', label: 'Contact email', type: 'email' },
                          { name: 'title', label: 'Headline', span: 2 },
                          { name: 'pets_allowed', label: 'Pet policy' },
                        ]} />
                    ) : l ? (
                      <>
                        <div className="ls-facts">
                          <Fact label="Rent"><Money cents={l.rent_cents} /></Fact>
                          <Fact label="Deposit">{l.deposit_cents != null ? <Money cents={l.deposit_cents} /> : null}</Fact>
                          <Fact label="Available">{fmtDate(l.available_date)}</Fact>
                        </div>
                        <div className="ls-facts one">
                          <Fact label="Contact">{[l.contact_name, l.contact_phone, l.contact_email].filter(Boolean).join(', ')}</Fact>
                          {l.title && <Fact label="Headline">{l.title}</Fact>}
                          {l.pets_allowed && <Fact label="Pet policy">{l.pets_allowed}</Fact>}
                        </div>
                      </>
                    ) : <p className="muted"><i>This unit has not been listed. Add a rent and an available date to list it.</i></p>}
                  </Section>
                </div>

                <Section title="Unit details" editing={editing === 'unit'} onEdit={() => setEditing('unit')}>
                  {editing === 'unit' ? (
                    <InlineForm cols={3} onCancel={stopEdit} onSave={(v) => api.listings.saveUnitDetails({ ...v, unit_id: unitId, beds: v.beds === '' ? null : v.beds, baths: v.baths === '' ? null : v.baths, sqft: v.sqft === '' ? null : v.sqft })}
                      initial={{ description: d.unit.description ?? '', beds: d.unit.beds ?? '', baths: d.unit.baths ?? '', sqft: d.unit.sqft ?? '', features: d.unit.features ?? '' }}
                      fields={[
                        { name: 'description', label: 'Description', type: 'textarea', span: 3 },
                        { name: 'beds', label: 'Bedrooms', type: 'select', options: ['', '0', '1', '2', '3', '4', '5', '6'].map((n) => ({ value: n === '' ? '' : Number(n), label: n === '' ? '—' : n === '0' ? 'Studio' : `${n} Bed` })) },
                        { name: 'baths', label: 'Bathrooms', type: 'select', options: ['', '1', '1.5', '2', '2.5', '3', '3.5', '4'].map((n) => ({ value: n === '' ? '' : Number(n), label: n === '' ? '—' : `${n} Bath` })) },
                        { name: 'sqft', label: 'Size (sq ft)', type: 'number' },
                        { name: 'features', label: 'Unit amenities', span: 3, placeholder: 'In-unit laundry, dishwasher, balcony' },
                      ]}>
                      {(v) => <div className="small muted" style={{ marginTop: -6 }}>{2000 - (v.description?.length ?? 0)} characters remaining</div>}
                    </InlineForm>
                  ) : (
                    <>
                      <div className="ls-facts">
                        <Fact label="Bedrooms">{d.unit.beds === 0 ? 'Studio' : beds(d.unit.beds)}</Fact>
                        <Fact label="Bathrooms">{baths(d.unit.baths)}</Fact>
                        <Fact label="Size">{d.unit.sqft ? `${d.unit.sqft} sq ft` : null}</Fact>
                      </div>
                      <div className="ls-facts one">
                        <Fact label="Description">{d.unit.description ? <span className="pre">{d.unit.description}</span> : null}</Fact>
                        <Fact label="Unit amenities">{d.unit.features}</Fact>
                      </div>
                    </>
                  )}
                </Section>

                <Section title="Unit images">
                  <div className="ls-thumbs">
                    {d.images.map((img: any) => <UnitImage key={img.id} id={img.id} alt={img.title || 'Unit photo'} className="ls-thumb" />)}
                    <button className="ls-thumb ls-add" disabled={busy} onClick={() => run(async () => { const n = await uploadFiles({ entity_type: 'unit', entity_id: unitId, category: 'Photo' }); return n || undefined; }, 'Photos added')}>
                      <Icon name="plus" size={18} /><span>Add photos</span>
                    </button>
                  </div>
                  <p className="small muted" style={{ marginTop: 8 }}>The first photo is used as the listing photo. Photos are also kept in the unit's files.</p>
                </Section>

                <Section title="Property details">
                  <div className="ls-facts">
                    <Fact label="Property"><Link to={`/rentals/properties/${d.property.id}`}>{d.property.name}</Link></Fact>
                    <Fact label="Type">{d.property.subtype}</Fact>
                    <Fact label="Year built">{d.property.year_built}</Fact>
                  </div>
                  <div className="ls-facts one">
                    {d.property.description && <Fact label="Description"><span className="pre">{d.property.description}</span></Fact>}
                    {d.property.amenities && <Fact label="Property amenities">{d.property.amenities}</Fact>}
                  </div>
                </Section>
              </Card>

              <aside className="ls-side">
                <div className="ls-box">
                  <div className="ls-k">Status</div>
                  <div className="ls-v">{d.is_listed ? <>Listed {fmtDate(l.listed_date)}</> : 'Not listed'}{d.occupied && <> <Badge tone="warn">Notice given</Badge></>}</div>
                  <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} disabled={!l} onClick={() => run(exportHtml, 'Listing exported')}>Export to HTML</button>
                  <Link className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} to={`/leasing/applicants?status=Active`}>Applications</Link>
                </div>
                <div className="ls-box">
                  <h3>Lease terms {editing !== 'terms' && <button className="btn link" onClick={() => setEditing('terms')} disabled={!l}>Edit</button>}</h3>
                  {editing === 'terms' && l ? (
                    <InlineForm cols={2} initial={{ lease_terms: l.lease_terms ?? '' }} onCancel={stopEdit} onSave={(v) => api.listings.save({ unit_id: unitId, lease_terms: v.lease_terms })}
                      fields={[{ name: 'lease_terms', label: 'Lease terms', type: 'textarea', span: 2 }]} />
                  ) : <p className={l?.lease_terms ? '' : 'muted'}>{l?.lease_terms || (l ? 'No lease terms yet.' : 'List the unit first.')}</p>}
                </div>
              </aside>
            </div>
          </>
        );
      }}
    </Async>
  );
}
