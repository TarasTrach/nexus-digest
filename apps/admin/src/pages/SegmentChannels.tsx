import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdminImportJobDto } from '@nexus/shared';
import {
  useAddSegmentChannel,
  useBulkImport,
  useImportJob,
  useRemoveSegmentChannel,
  useSegmentChannels,
  useSegmentChannelSearch,
  useSetSegmentChannelActive,
} from '../api/queries';

function fmtCount(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function acronym(title: string): string {
  return (title.trim()[0] ?? '?').toUpperCase();
}

function ImportProgress({ job }: { job: AdminImportJobDto }) {
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  const tail =
    job.state === 'completed' ? ' · done' : job.state === 'failed' ? ' · failed' : '';
  return (
    <div className="progress">
      <div className="progress-bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="hint">
        {job.done}/{job.total} · +{job.added} added · {job.linked} linked · {job.skipped} skipped ·{' '}
        {job.failed} failed{tail}
      </div>
      {job.note && <div className="hint">⏳ {job.note}</div>}
      {job.failures.length > 0 && (
        <details>
          <summary className="hint">{job.failures.length} failures</summary>
          <ul className="fail-list">
            {job.failures.map((f, i) => (
              <li key={i}>
                <span className="mono">@{f.username}</span> — {f.error}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function SegmentChannels({ segmentId }: { segmentId: string }) {
  const qc = useQueryClient();
  const { data: channels, isLoading } = useSegmentChannels(segmentId);
  const add = useAddSegmentChannel(segmentId);
  const remove = useRemoveSegmentChannel(segmentId);
  const setActive = useSetSegmentChannelActive(segmentId);
  const bulk = useBulkImport(segmentId);

  const [bulkText, setBulkText] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [channelsOpen, setChannelsOpen] = useState(true);
  const results = useSegmentChannelSearch(segmentId, searchQuery);

  const job = useImportJob(segmentId, jobId);
  const jobState = job.data?.state;
  // Treat the pre-first-poll gap as importing too (jobState undefined).
  const importing =
    !!jobId && jobState !== 'completed' && jobState !== 'failed' && jobState !== 'unknown';

  // When the import finishes, refresh the channel list and segment counts.
  useEffect(() => {
    if (jobState === 'completed' || jobState === 'failed') {
      qc.invalidateQueries({ queryKey: ['segment-channels', segmentId] });
      qc.invalidateQueries({ queryKey: ['segments'] });
    }
  }, [jobState, qc, segmentId]);

  const startImport = () => {
    if (!bulkText.trim()) return;
    bulk.mutate(bulkText, {
      onSuccess: (res) => {
        setJobId(res.jobId);
        setBulkText('');
      },
    });
  };

  const runFind = () => setSearchQuery(searchInput.trim());

  const addResult = (username: string) => {
    add.mutate(
      { username },
      {
        onSuccess: () =>
          qc.invalidateQueries({ queryKey: ['segment-channel-search', segmentId, searchQuery] }),
      },
    );
  };

  return (
    <div className="stack">
      <div className="card">
        <h3>Bulk import</h3>
        <p className="hint">One channel per line (or comma-separated). @name or t.me/name.</p>
        <textarea
          className="input textarea"
          rows={6}
          placeholder={'@channel1\n@channel2'}
          value={bulkText}
          onChange={(e) => setBulkText(e.target.value)}
          disabled={importing}
        />
        <div className="row">
          <button
            className="btn btn-primary"
            onClick={startImport}
            disabled={importing || bulk.isPending || !bulkText.trim()}
          >
            {importing ? 'Importing…' : 'Import list'}
          </button>
        </div>
        {bulk.error && <div className="error">{bulk.error.message}</div>}
        {jobId && job.data && <ImportProgress job={job.data} />}
      </div>

      <div className="card">
        <h3>Find channels</h3>
        <div className="row">
          <input
            className="input"
            placeholder="Search channels…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runFind();
            }}
          />
          <button className="btn" onClick={runFind} disabled={searchInput.trim().length < 2}>
            Find
          </button>
        </div>

        {searchQuery && (
          <div className="ch-list">
            {results.isLoading && <div className="hint pad">Searching…</div>}
            {results.error && <div className="error pad">{results.error.message}</div>}
            {results.data && results.data.length === 0 && (
              <div className="hint pad">Nothing found.</div>
            )}
            {results.data?.map((r) => (
              <div key={r.tgId} className="ch-row">
                {r.avatar ? (
                  <img className="avatar" src={r.avatar} alt="" />
                ) : (
                  <div className="avatar avatar-fallback">{acronym(r.title)}</div>
                )}
                <div className="ch-main">
                  <div className="ch-title">{r.title}</div>
                  <div className="ch-sub">
                    {r.username ? `@${r.username} · ` : ''}
                    {fmtCount(r.subscribers)} subscribers
                  </div>
                </div>
                {r.added ? (
                  <span className="hint">Added</span>
                ) : (
                  <button
                    className="btn btn-sm"
                    disabled={!r.username || add.isPending}
                    onClick={() => r.username && addResult(r.username)}
                  >
                    Add
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {add.error && <div className="error">{add.error.message}</div>}
      </div>

      <div className="collapse">
        <button className="collapse-head" onClick={() => setChannelsOpen((o) => !o)}>
          <svg
            className={`chevron${channelsOpen ? ' open' : ''}`}
            viewBox="0 0 16 16"
            width="14"
            height="14"
            aria-hidden
          >
            <path
              d="M5 3l5 5-5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>Segment channels{channels ? ` (${channels.length})` : ''}</span>
        </button>

        {channelsOpen && (
          <div className="ch-list">
            {isLoading && <div className="hint pad">Loading…</div>}
            {!isLoading && channels?.length === 0 && (
              <div className="hint pad">No channels yet.</div>
            )}
            {(channels ?? []).map((c) => (
              <div key={c.id} className={`ch-row${c.active ? '' : ' off'}`}>
                {c.avatar ? (
                  <img className="avatar" src={c.avatar} alt="" />
                ) : (
                  <div className="avatar avatar-fallback">{acronym(c.title)}</div>
                )}
                <div className="ch-main">
                  <div className="ch-title">{c.title}</div>
                  <div className="ch-sub">
                    {c.username ? `@${c.username} · ` : ''}
                    {fmtCount(c.subscribers)} subscribers
                  </div>
                </div>
                <label className="switch" title={c.active ? 'Enabled' : 'Disabled'}>
                  <input
                    type="checkbox"
                    checked={c.active}
                    disabled={setActive.isPending}
                    onChange={(e) => setActive.mutate({ channelId: c.id, active: e.target.checked })}
                  />
                  <span className="switch-track">
                    <span className="switch-thumb" />
                  </span>
                </label>
                <button className="btn btn-danger btn-sm" onClick={() => remove.mutate(c.id)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
