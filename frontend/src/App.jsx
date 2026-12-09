import { useEffect, useState } from 'react';
import AuthForm from './components/AuthForm';
import Dashboard from './components/Dashboard';
import { fetchCurrentUser } from './api/authApi';

const TOKEN_STORAGE_KEY = 'auth_portal_token';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  );

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) return;

    fetchCurrentUser(token)
      .then((data) => {
        setUser(data.user);
      })
      .catch(() => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        setUser(null);
      })
      .finally(() => {
        setCheckingSession(false);
      });
  }, []);

  function handleAuthenticated(authenticatedUser, token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    setUser(authenticatedUser);
  }

  function handleLogout() {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    setUser(null);
  }

  return (
    <main className="page-shell">
      {checkingSession ? (
        <div className="auth-card loading-card">Restoring your session...</div>
      ) : user ? (
        <Dashboard user={user} onLogout={handleLogout} />
      ) : (
        <AuthForm onAuthenticated={handleAuthenticated} />
      )}
    </main>
  );
}
