import { useState } from 'react';
import { authApi } from '../services/api';
import Button from './Button';
import AuthBlackHole from './AuthBlackHole';

export default function AuthPanel({ initialMode = 'login', onAuthenticated, onBack }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const data =
        mode === 'signup'
          ? await authApi.signup({ username, email, password })
          : await authApi.login({ email, password });
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="auth-page">
      <AuthBlackHole />
      <div className="container auth-split">
        <div className="auth-copy">
          <h1 className="auth-heading">Welcome to CodeSangam</h1>
          <p className="auth-subtitle">Code together. Run safely. Learn with AI.</p>
          <div className="auth-chips" aria-label="Platform highlights">
            <span className="auth-chip">Live editing</span>
            <span className="auth-chip">Private rooms</span>
            <span className="auth-chip">AI help</span>
          </div>
        </div>

        <div className="panel auth-wrap auth-card-glass">
          <div className="tab-row" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`tab-btn ${mode === 'login' ? 'active' : ''}`}
              onClick={() => {
                setMode('login');
                setError('');
              }}
            >
              Log in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`tab-btn ${mode === 'signup' ? 'active' : ''}`}
              onClick={() => {
                setMode('signup');
                setError('');
              }}
            >
              Sign up
            </button>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            {mode === 'signup' ? (
              <label className="field-label">
                <span>Username</span>
                <input
                  className="field-input"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  minLength={3}
                  maxLength={30}
                  autoComplete="username"
                />
              </label>
            ) : null}

            <label className="field-label">
              <span>Email</span>
              <input
                className="field-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </label>

            <label className="field-label">
              <span>Password</span>
              <input
                className="field-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={mode === 'signup' ? 8 : 1}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              />
            </label>

            {error ? (
              <div className="alert-warning" role="alert">
                {error}
              </div>
            ) : null}

            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting
                ? 'Please wait...'
                : mode === 'signup'
                  ? 'Create account'
                  : 'Log in'}
            </Button>

            {onBack ? (
              <Button type="button" variant="secondary" onClick={onBack}>
                Back to landing
              </Button>
            ) : null}
          </form>
        </div>
      </div>
    </section>
  );
}
