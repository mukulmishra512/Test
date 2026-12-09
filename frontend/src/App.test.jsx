import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

describe('App Authentication Flows', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders login form by default and toggles to signup', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /sign up/i }));
    expect(screen.getByRole('heading', { name: /create your account/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
  });

  it('validates mismatched passwords on signup without calling API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('tab', { name: /sign up/i }));
    await user.type(screen.getByLabelText(/full name/i), 'Alice Test');
    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await user.type(screen.getByLabelText(/confirm password/i), 'Different123!');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/passwords do not match/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('logs in user and renders dashboard', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/auth/login')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            token: 'fake-jwt-token',
            user: { id: 1, name: 'Bob', email: 'bob@example.com' },
          }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          status: 'ok',
          database: 'connected',
          environment: 'test',
          version: '1.0.0',
        }),
      });
    });

    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/email address/i), 'bob@example.com');
    await user.type(screen.getByLabelText(/^password$/i), 'Password123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /hello, bob/i })).toBeInTheDocument();
    });
    expect(localStorage.getItem('auth_portal_token')).toBe('fake-jwt-token');
  });
});
