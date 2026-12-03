import { useState, type FormEvent } from 'react';
import { useCreateSegment, useDeleteSegment, useRenameSegment, useSegments } from '../api/queries';
import { SegmentChannels } from './SegmentChannels';

export function SegmentsPage() {
  const { data: segments, isLoading, error } = useSegments();
  const create = useCreateSegment();
  const rename = useRenameSegment();
  const del = useDeleteSegment();

  const [selected, setSelected] = useState<string | null>(null);
  const [type, setType] = useState('national');
  const [title, setTitle] = useState('');
  const [cityKey, setCityKey] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      { type, countryCode: 'UA', title, cityKey: type === 'city' ? cityKey || null : null },
      {
        onSuccess: () => {
          setTitle('');
          setCityKey('');
        },
      },
    );
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Segments</h1>
          <div className="sub">{segments ? `${segments.length} total` : 'Loading…'}</div>
        </div>
      </div>

      {isLoading ? (
        <p className="hint">Loading…</p>
      ) : error ? (
        <p className="error">{error.message}</p>
      ) : (
        <div className="cols">
          <div className="stack">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Country</th>
                    <th>Channels</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {(segments ?? []).map((s) => (
                    <tr key={s.id} className={selected === s.id ? 'sel' : ''}>
                      <td>
                        <button className="btn-link" onClick={() => setSelected(s.id)}>
                          {s.title}
                        </button>
                      </td>
                      <td>
                        <span className="badge">
                          {s.type}
                          {s.cityKey ? `:${s.cityKey}` : ''}
                        </span>
                      </td>
                      <td>{s.countryCode}</td>
                      <td>{s.channelCount}</td>
                      <td className="row">
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            const next = window.prompt('New segment name', s.title);
                            if (next && next.trim()) rename.mutate({ id: s.id, title: next.trim() });
                          }}
                        >
                          Rename
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => {
                            if (window.confirm(`Delete segment "${s.title}"?`)) {
                              if (selected === s.id) setSelected(null);
                              del.mutate(s.id);
                            }
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {segments?.length === 0 && (
                    <tr>
                      <td colSpan={5} className="hint">
                        No segments yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <form className="card" onSubmit={submit}>
              <h3>New segment</h3>
              <div className="row">
                <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="national">national</option>
                  <option value="city">city</option>
                </select>
                {type === 'city' && (
                  <input
                    className="input"
                    placeholder="cityKey (e.g. kyiv)"
                    value={cityKey}
                    onChange={(e) => setCityKey(e.target.value)}
                  />
                )}
              </div>
              <input
                className="input"
                placeholder="Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button className="btn btn-primary" disabled={create.isPending || !title.trim()}>
                Create segment
              </button>
              {create.error && <div className="error">{create.error.message}</div>}
            </form>
          </div>

          <div>
            {selected ? (
              <SegmentChannels segmentId={selected} />
            ) : (
              <div className="card">
                <p className="hint">Select a segment to manage its channels.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
