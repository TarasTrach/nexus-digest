import { useUsers } from '../api/queries';

export function UsersPage() {
  const { data, isLoading, error } = useUsers();

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <div className="sub">{data ? `${data.length} total` : 'Loading…'}</div>
        </div>
      </div>

      {isLoading ? (
        <p className="hint">Loading…</p>
      ) : error ? (
        <p className="error">{error.message}</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Username</th>
                <th>Lang</th>
                <th>Country</th>
                <th>Tier</th>
                <th>Premium</th>
                <th>Onboarded</th>
                <th>Interests</th>
                <th>Channels</th>
                <th>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((u) => {
                const name = [u.firstName, u.lastName].filter(Boolean).join(' ');
                return (
                  <tr key={u.id}>
                    <td className="mono">{u.id}</td>
                    <td>{name || '—'}</td>
                    <td className="mono">{u.username ? `@${u.username}` : '—'}</td>
                    <td title={u.languageCode ?? undefined}>{u.language}</td>
                    <td>{u.country ?? '—'}</td>
                    <td>{u.tier ? <span className="badge badge-accent">{u.tier}</span> : '—'}</td>
                    <td>{u.isPremium ? <span className="badge badge-accent">Premium</span> : '—'}</td>
                    <td>{u.onboardedAt ? 'Yes' : '—'}</td>
                    <td>{u.interestCount}</td>
                    <td>{u.channelCount}</td>
                    <td className="muted">
                      {u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : '—'}
                    </td>
                  </tr>
                );
              })}
              {data?.length === 0 && (
                <tr>
                  <td colSpan={11} className="hint">
                    No users yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
