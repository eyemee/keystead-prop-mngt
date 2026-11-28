import { useState } from 'react';
import { api } from '../api';
import { Async, Card, DataTable, Empty, PageHeader, Select, useAction, useConfirm, useData } from '../components/ui';
import { fmtBytes, openStoredFile, uploadFiles } from '../components/panels';
import { useSession } from '../session';
import { fmtDate } from '../../core/util';
import { Icon } from '../components/Icon';
import { FormModal } from '../components/forms';

export function FilesPage() {
  const { settings } = useSession();
  const [cat, setCat] = useState<string | null>(null);
  const state = useData(() => api.files.list({ category: cat || undefined }), [cat]);
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<any>(null);
  return (
    <>
      <PageHeader title="Files" sub="Every document stored in Keystead" actions={<button className="btn primary" disabled={busy} onClick={() => run(() => uploadFiles({ category: cat || 'Uncategorized' }), 'Upload complete')}><Icon name="upload" size={16} /> Upload files</button>} />
      <Card tight>
        <Async state={state}>
          {(rows: any[]) => <DataTable exportName="files" rows={rows} toolbar={<Select value={cat} onChange={setCat} placeholder="All categories" options={settings.file_categories || []} />} empty={<Empty icon="folder" title="No files yet">Upload leases, insurance certificates, photos and more.</Empty>} columns={[
            { key: 'title', label: 'Title', render: (f) => <button className="btn link" onClick={() => run(() => openStoredFile(f.id))}><Icon name="file" size={14} /> {f.title}</button> },
            { key: 'file_name', label: 'File name' }, { key: 'category', label: 'Category' },
            { key: 'entity_label', label: 'Linked to', value: (f) => (f.entity_type ? `${f.entity_type.replace('_', ' ')}: ${f.entity_label}` : '—') },
            { key: 'size_bytes', label: 'Size', value: (f) => f.size_bytes, render: (f) => fmtBytes(f.size_bytes) },
            { key: 'uploaded_by_name', label: 'Uploaded by' }, { key: 'created_at', label: 'Date', type: 'date' },
            { key: 'x', label: '', sortable: false, render: (f) => <><button className="icon-btn" title="Edit" onClick={() => setEdit(f)}><Icon name="edit" size={16} /></button><button className="icon-btn" title="Delete" onClick={async () => { if (await confirm(`Delete ${f.title}?`, { danger: true, ok: 'Delete' })) run(() => api.files.remove(f.id), 'File deleted'); }}><Icon name="trash" size={16} /></button></> },
          ]} />}
        </Async>
      </Card>
      {edit && <FormModal title="Edit file" onClose={() => setEdit(null)} initial={edit} fields={[{ name: 'title', label: 'Title', required: true, span: 2 }, { name: 'category', label: 'Category', type: 'select', options: settings.file_categories || [] }, { name: 'description', label: 'Description', type: 'textarea' }]} onSubmit={(v) => api.files.update({ id: v.id, title: v.title, category: v.category, description: v.description })} />}
    </>
  );
}

export { fmtDate };
