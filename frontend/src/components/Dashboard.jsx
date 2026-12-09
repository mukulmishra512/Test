import { useEffect, useState } from 'react';
import { fetchHealthStatus } from '../api/authApi';

export default function Dashboard({ user, onLogout }) {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');

  useEffect(() => {
    let active = true;
    fetchHealthStatus()
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err) => {
        if (active) setHealthError(err.message);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="dashboard-card">
      <div className="dashboard-header">
        <div>
          <span className="status-pill">Authenticated Session</span>
          <h1>Hello, {user.name}</h1>
          <p className="subtitle">{user.email}</p>
        </div>
        <button type="button" className="logout-btn" onClick={onLogout}>
          Log Out
        </button>
      </div>

      <div className="info-grid">
        <div className="info-tile">
          <span className="tile-label">User ID</span>
          <strong className="tile-value">#{user.id}</strong>
        </div>
        <div className="info-tile">
          <span className="tile-label">API &amp; MySQL Health</span>
          <strong className="tile-value">
            {health
              ? `${health.status.toUpperCase()} (${health.database})`
              : healthError
                ? 'Unavailable'
                : 'Checking...'}
          </strong>
        </div>
        <div className="info-tile">
          <span className="tile-label">Environment</span>
          <strong className="tile-value">{health?.environment || 'production'}</strong>
        </div>
        <div className="info-tile">
          <span className="tile-label">Version</span>
          <strong className="tile-value">{health?.version || '1.0.0'}</strong>
        </div>
      </div>
    </div>
  );
}
