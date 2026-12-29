'use client';

import { appPath } from '@/lib/app-path';
import { CircleAlert, Eye, EyeOff, LockKeyhole, LogIn, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Account } from '@/lib/auth';
import { APP_FULL_NAME, APP_NAME } from '@/lib/branding';
import { AppLogo } from './AppLogo';

export function AdminLogin({ onLogin, initialError = '' }: { onLogin: (account: Account) => void; initialError?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(appPath('/api/auth/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
      });
      const result = await response.json();
      if (!response.ok || !result.account) {
        setError(result.error || 'Sign-in failed.');
        return;
      }
      onLogin(result.account);
    } catch {
      setError('Could not reach the sign-in service. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-login">
      <div className="admin-login-layout">
        <div className="admin-login-brand-panel">
          <AppLogo variant="login" />
          <div>
            <p className="core-wordmark admin-login-brand">{APP_NAME}</p>
            <p className="admin-login-brand-description">{APP_FULL_NAME}</p>
          </div>
        </div>
        <form className="admin-login-form admin-form" aria-labelledby="sign-in-title" onSubmit={submit}>
          <header className="admin-login-heading">
            <h1 id="sign-in-title">Sign in</h1>
          </header>
          <div className="admin-login-field">
            <label htmlFor="sign-in-username">Username</label>
            <div className="admin-login-input">
              <UserRound size={18} aria-hidden="true" />
              <input id="sign-in-username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required />
            </div>
          </div>
          <div className="admin-login-field">
            <label htmlFor="sign-in-password">Password</label>
            <div className="admin-login-input admin-login-password">
              <LockKeyhole size={18} aria-hidden="true" />
              <input id="sign-in-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" spellCheck={false} maxLength={256} required />
              <button
                className="admin-login-visibility"
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-controls="sign-in-password"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
          </div>
          {error && (
            <p className="admin-error" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <button className="admin-primary" type="submit" disabled={busy}>
            <LogIn size={18} aria-hidden="true" /> {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  );
}
