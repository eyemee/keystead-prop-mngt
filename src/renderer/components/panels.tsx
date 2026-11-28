import { useState } from 'react';
import { api } from '../api';
import { bridge } from '../platform';
import { Card, DataTable, Empty, useAction, useConfirm, useData } from './ui';
import { Icon } from './Icon';
import { useSession } from '../session';
import { fmtDate } from '../../core/util';

export function NotesPanel({ entity_type, entity_id }: { entity_type: string; entity_id: number }) {
  const notes = useData(() => api.notes.list({ entity_type, entity_id }), [entity_type, entity_id]);
  const [text, setText] = useState('');
  const { run, busy } = useAction();
  const confirm = useConfirm();
  return (
    <Card title="Notes">
      <div className="row" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
        <textarea style={{ flex: 1, minHeight: 60 }} placeholder="Add a note…" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" disabled={busy || !text.trim()} onClick={() => run(async () => { await api.notes.add({ entity_type, entity_id, body: text }); setText(''); }, 'Note added')}>Add</button>
      </div>
      {notes.data?.length === 0 && <div className="muted small">No notes yet.</div>}
      <ul className="timeline">
        {notes.data?.map((n: any) => (
          <li key={n.id}>
            <div className="row"><b className="small">{n.author || 'System'}</b><span className="small muted">{new Date(n.created_at + 'Z').toLocaleString()}</span><div className="spacer" /><button className="btn link small" onClick={async () => { if (await confirm('Delete this note?', { danger: true, ok: 'Delete' })) run(() => api.notes.remove(n.id)); }}>Delete</button></div>
            <div className="pre">{n.body}</div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export async function openStoredFile(id: number) {
  const f = await api.files.download(id);
  return bridge.openFile({ name: f.file_name, data_base64: f.data_base64 });
}

export async function uploadFiles(opts: { entity_type?: string; entity_id?: number; category?: string }) {
  const picked = await bridge.pickFiles();
  for (const f of picked) await api.files.upload({ file_name: f.name, mime_type: f.mime_type, data_base64: f.data_base64, ...opts });
  return picked.length;
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function FilesPanel({ entity_type, entity_id, title = 'Files' }: { entity_type: string; entity_id: number; title?: string }) {
  const files = useData(() => api.files.list({ entity_type, entity_id }), [entity_type, entity_id]);
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const { settings } = useSession();
  return (
    <Card title={title} tight actions={<button className="btn sm" disabled={busy} onClick={() => run(async () => { const n = await uploadFiles({ entity_type, entity_id }); if (n) return n; }, undefined)}><Icon name="upload" size={14} /> Upload</button>}>
      {files.data?.length === 0 ? <Empty icon="file" title="No files attached" /> : (
        <DataTable search={false} rows={files.data || []} columns={[
          { key: 'title', label: 'Title', render: (f) => <button className="btn link" onClick={() => run(() => openStoredFile(f.id))}>{f.title}</button> },
          { key: 'category', label: 'Category', render: (f) => <select value={f.category} onChange={(e) => run(() => api.files.update({ id: f.id, category: e.target.value }))}>{(settings.file_categories || ['Uncategorized']).map((c: string) => <option key={c}>{c}</option>)}</select> },
          { key: 'size_bytes', label: 'Size', render: (f) => fmtBytes(f.size_bytes) },
          { key: 'created_at', label: 'Uploaded', render: (f) => fmtDate(f.created_at) },
          { key: 'x', label: '', sortable: false, render: (f) => <button className="icon-btn" title="Delete" onClick={async () => { if (await confirm(`Delete ${f.title}?`, { danger: true, ok: 'Delete' })) run(() => api.files.remove(f.id), 'File deleted'); }}><Icon name="trash" size={16} /></button> },
        ]} />
      )}
    </Card>
  );
}
