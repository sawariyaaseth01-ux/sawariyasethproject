import React, { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';

const REMEMBER_ME_KEY = 'sstt_remember_me';
const SAVED_USER_KEY = 'sstt_saved_userid';
const SAVED_PASS_KEY = 'sstt_saved_password';

const checkIsAdminRoute = () =>
  typeof window !== 'undefined' &&
  window.location.pathname.replace(/\/+$/, '').toLowerCase() === '/admin';

export function AuthGate({
  onClientLogin,
  onAdminLogin,
  firstSetupClient,
  onCompleteFirstSetup,
  onLogout,
  onOpenAppDownload,
  showToast,
}) {
  const [isAdminRoute, setIsAdminRoute] = useState(checkIsAdminRoute);

  useEffect(() => {
    const syncRoute = () => setIsAdminRoute(checkIsAdminRoute());
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  const tab = isAdminRoute ? 'admin' : 'client';
  const [rememberMe, setRememberMe] = useState(
    () => typeof window !== 'undefined' && localStorage.getItem(REMEMBER_ME_KEY) === '1'
  );
  const [username, setUsername] = useState(() =>
    typeof window !== 'undefined' && !checkIsAdminRoute() && localStorage.getItem(REMEMBER_ME_KEY) === '1'
      ? localStorage.getItem(SAVED_USER_KEY) || ''
      : ''
  );
  const [password, setPassword] = useState(() =>
    typeof window !== 'undefined' && !checkIsAdminRoute() && localStorage.getItem(REMEMBER_ME_KEY) === '1'
      ? localStorage.getItem(SAVED_PASS_KEY) || ''
      : ''
  );
  const [loading, setLoading] = useState(false);

  // Switch between Client and Admin login without an address bar (installed PWA / home-screen app).
  const switchMode = (toAdmin) => {
    const nextPath = toAdmin ? '/admin' : '/';
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setIsAdminRoute(toAdmin);
    if (toAdmin) {
      setUsername('');
      setPassword('');
    } else {
      const remembered = typeof window !== 'undefined' && localStorage.getItem(REMEMBER_ME_KEY) === '1';
      setUsername(remembered ? localStorage.getItem(SAVED_USER_KEY) || '' : '');
      setPassword(remembered ? localStorage.getItem(SAVED_PASS_KEY) || '' : '');
    }
  };

  // Hidden entry point: tap the brand logo 5 times quickly to reveal Admin login.
  const logoTapRef = React.useRef({ count: 0, last: 0 });
  const handleLogoTap = () => {
    if (isAdminRoute) return;
    const now = Date.now();
    const state = logoTapRef.current;
    state.count = now - state.last > 1500 ? 1 : state.count + 1;
    state.last = now;
    if (state.count >= 5) {
      state.count = 0;
      switchMode(true);
      showToast('Admin Control Login unlocked.', 'success');
    }
  };

  // First-time mandatory change of Password + PIN
  const [oldPass, setOldPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confPass, setConfPass] = useState('');
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');

  if (firstSetupClient) {
    const handleFirstSetupSave = async (e) => {
      e.preventDefault();
      if (!oldPass) {
        showToast('Please enter your old password.', 'error');
        return;
      }
      if (!newPass || newPass.length < 4 || newPass !== confPass) {
        showToast('New Password and Confirm New Password must match (min 4 characters).', 'error');
        return;
      }
      if (!/^\d{4}$/.test(oldPin)) {
        showToast('Please enter your old / issued 4-digit PIN.', 'error');
        return;
      }
      if (!/^\d{4}$/.test(newPin)) {
        showToast('New PIN must be exactly 4 numeric digits.', 'error');
        return;
      }
      if (newPin === oldPin) {
        showToast('New 4-Digit PIN must be different from your old PIN.', 'error');
        return;
      }
      setLoading(true);
      try {
        await onCompleteFirstSetup({
          old_password: oldPass,
          new_password: newPass,
          old_pin: oldPin,
          new_pin: newPin,
        });
      } finally {
        setLoading(false);
      }
    };

    return (
      <div className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border-2 border-gold-500/60 p-6 space-y-5">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <div className="bg-navy-950 px-4 py-2 rounded-2xl border border-gold-500/40">
                <BrandLogo compact />
              </div>
            </div>
            <h2 className="text-lg font-extrabold text-navy-900">
              Change Password &amp; PIN (First-Time Setup)
            </h2>
            <p className="text-xs text-slate-600">
              Welcome, <strong>{firstSetupClient.username}</strong> ({firstSetupClient.id}). Verify your issued credentials and set your permanent{' '}
              <strong>Password</strong> &amp; <strong>4-Digit PIN</strong>.
            </p>
          </div>
          <form onSubmit={handleFirstSetupSave} className="space-y-2.5 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-navy-900">1. Enter Old Password</label>
              <input
                type="password"
                value={oldPass}
                onChange={(e) => setOldPass(e.target.value)}
                required
                className="w-full px-3.5 py-2 border rounded-xl"
                placeholder="Enter old password..."
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-navy-900">2. Enter New Password</label>
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                required
                className="w-full px-3.5 py-2 border rounded-xl"
                placeholder="Enter new password..."
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-navy-900">3. Confirm New Password</label>
              <input
                type="password"
                value={confPass}
                onChange={(e) => setConfPass(e.target.value)}
                required
                className="w-full px-3.5 py-2 border rounded-xl"
                placeholder="Confirm new password..."
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold mb-1 text-navy-900">4. Enter Old / Issued PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={oldPin}
                  onChange={(e) => setOldPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  className="w-full px-3 py-2 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                  placeholder="••••"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-navy-900">5. Enter New PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  className="w-full px-3 py-2 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                  placeholder="••••"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl gold-gradient text-navy-950 font-extrabold text-sm shadow mt-1"
            >
              {loading ? 'Saving...' : 'Save & Return to Login →'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full py-2 rounded-xl bg-slate-100 text-slate-700 font-semibold"
            >
              Cancel &amp; Back to Login
            </button>
          </form>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (tab === 'admin') {
      if (!username.trim() || !password) {
        showToast('Please enter admin username and password.', 'error');
        return;
      }
      setLoading(true);
      try {
        await onAdminLogin({ username: username.trim(), password });
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!username.trim() || !password) {
      showToast('Please enter your User ID / Username and Password.', 'error');
      return;
    }
    if (rememberMe) {
      localStorage.setItem(REMEMBER_ME_KEY, '1');
      localStorage.setItem(SAVED_USER_KEY, username.trim());
      localStorage.setItem(SAVED_PASS_KEY, password);
    } else {
      localStorage.removeItem(REMEMBER_ME_KEY);
      localStorage.removeItem(SAVED_USER_KEY);
      localStorage.removeItem(SAVED_PASS_KEY);
    }

    setLoading(true);
    try {
      await onClientLogin({ username: username.trim(), password });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border-2 border-gold-500/60 overflow-hidden">
        <div className="bg-navy-900 text-white p-6 text-center border-b border-gold-500/30 space-y-2">
          <div
            className="flex justify-center cursor-pointer select-none"
            onClick={handleLogoTap}
            title="S$TT"
          >
            <BrandLogo />
          </div>
          <div className="text-xs uppercase tracking-widest text-gold-300 font-semibold">
            Sanwariya Seth Trust Trade
          </div>
        </div>

        <div className="p-6 space-y-5">
          {tab === 'admin' && (
            <div className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-navy-900 text-gold-300 text-xs font-extrabold uppercase tracking-wider shadow">
              <span>🛡️</span>
              <span>Admin Control Login</span>
            </div>
          )}

          {tab === 'admin' && (
            <button
              type="button"
              onClick={() => switchMode(false)}
              className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs transition"
            >
              ← Back to Client Login
            </button>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-bold text-navy-900 mb-1">
                {tab === 'client' ? 'User ID / Username' : 'Admin Username'}
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={tab === 'client' ? 'Enter Username or Client ID (e.g., CL-101)' : 'admin'}
                required
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:border-gold-500"
              />
            </div>

            <div>
              <label className="block font-bold text-navy-900 mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password..."
                required
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:border-gold-500"
              />
            </div>

            {tab === 'client' && (
              <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 font-semibold">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-navy-900 accent-amber-600"
                />
                <span>Remember Me (Save User ID &amp; Password)</span>
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl gold-gradient text-navy-950 font-extrabold text-sm shadow-lg hover:opacity-95 disabled:opacity-60"
            >
              {loading
                ? 'Signing In...'
                : tab === 'admin'
                ? 'Sign In to Admin Panel →'
                : 'Sign In →'}
            </button>

            {tab === 'client' && onOpenAppDownload && (
              <div className="pt-2 border-t border-slate-200 text-center">
                <button
                  type="button"
                  onClick={onOpenAppDownload}
                  className="w-full py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-gold-300 font-bold text-xs border border-gold-500/30 transition"
                >
                  📱 Download Mobile Application (Android &amp; iOS)
                </button>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
