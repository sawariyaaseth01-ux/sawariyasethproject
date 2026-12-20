import React, { useState } from 'react';
import { BrandLogo } from './BrandLogo';

export function AuthGate({
  onClientLogin,
  onClientPinLogin,
  onAdminLogin,
  firstSetupClient,
  onCompleteFirstSetup,
  onLogout,
  showToast,
}) {
  const [tab, setTab] = useState('client'); // 'client' | 'admin'
  const [showCredentials, setShowCredentials] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);

  // First-time mandatory change of Password + PIN
  const [newPass, setNewPass] = useState('');
  const [confPass, setConfPass] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confPin, setConfPin] = useState('');

  if (firstSetupClient) {
    const handleFirstSetupSave = async (e) => {
      e.preventDefault();
      if (!newPass || newPass.length < 4 || newPass !== confPass) {
        showToast('New Password and Confirm Password must match (min 4 characters).', 'error');
        return;
      }
      if (!/^\d{4}$/.test(newPin) || newPin !== confPin) {
        showToast('New 4-Digit PIN and Confirm PIN must match (4 numeric digits).', 'error');
        return;
      }
      setLoading(true);
      try {
        await onCompleteFirstSetup({ new_password: newPass, new_pin: newPin });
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
              First-Login Security Setup
            </h2>
            <p className="text-xs text-slate-600">
              Welcome, <strong>{firstSetupClient.username}</strong>. Please set a new personal{' '}
              <strong>Password</strong> and a new unique <strong>4-Digit PIN</strong>. From your next login onward, you will only need your new 4-Digit PIN to sign in.
            </p>
          </div>
          <form onSubmit={handleFirstSetupSave} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-navy-900">New Personal Password</label>
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 border rounded-xl"
                placeholder="Enter new password..."
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-navy-900">Confirm New Password</label>
              <input
                type="password"
                value={confPass}
                onChange={(e) => setConfPass(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 border rounded-xl"
                placeholder="Confirm new password..."
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div>
                <label className="block font-semibold mb-1 text-navy-900">New 4-Digit PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  className="w-full px-3 py-2.5 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                  placeholder="••••"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-navy-900">Confirm 4-Digit PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={confPin}
                  onChange={(e) => setConfPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  required
                  className="w-full px-3 py-2.5 border rounded-xl font-mono text-center text-base tracking-[0.5em]"
                  placeholder="••••"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl gold-gradient text-navy-950 font-extrabold text-sm shadow"
            >
              {loading ? 'Saving...' : 'Save Password & PIN & Enter Portal →'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full py-2 rounded-xl bg-slate-100 text-slate-700 font-semibold"
            >
              Cancel & Back to Login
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

    if (!/^\d{4}$/.test(pin.trim())) {
      showToast('Please enter your 4-digit PIN.', 'error');
      return;
    }

    if (!showCredentials) {
      setLoading(true);
      try {
        const res = await onClientPinLogin(pin.trim());
        if (res?.requiresFirstLogin) {
          setShowCredentials(true);
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!username.trim() || !password) {
      showToast('First-time login requires Username, Password, and 4-Digit PIN.', 'error');
      return;
    }
    setLoading(true);
    try {
      await onClientLogin({ username: username.trim(), password, pin: pin.trim() });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border-2 border-gold-500/60 overflow-hidden">
        <div className="bg-navy-900 text-white p-6 text-center border-b border-gold-500/30 space-y-2">
          <div className="flex justify-center">
            <BrandLogo />
          </div>
          <div className="text-xs uppercase tracking-widest text-gold-300 font-semibold">
            Sanwariya Seth Trust Wallets
          </div>
          <div className="text-[11px] text-slate-300">
            Referral-Only Secure Bullion & Currency Portal
          </div>
        </div>

        <div className="p-6 space-y-5">
          {/* Only 2 Buttons */}
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl text-xs font-bold">
            <button
              type="button"
              onClick={() => setTab('client')}
              className={`py-2.5 rounded-xl transition ${
                tab === 'client' ? 'gold-gradient text-navy-950 shadow' : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              👤 Client Login
            </button>
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`py-2.5 rounded-xl transition ${
                tab === 'admin' ? 'bg-navy-900 text-gold-300 shadow' : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              🛡️ Admin Login
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            {(tab === 'admin' || showCredentials) && (
              <>
                <div>
                  <label className="block font-bold text-navy-900 mb-1">
                    {tab === 'client' ? 'Client Username' : 'Admin Username'}
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={tab === 'client' ? 'Enter client username' : 'admin'}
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
              </>
            )}

            {tab === 'client' && (
              <div>
                <label className="block font-bold text-navy-900 mb-1">
                  4-Digit PIN{' '}
                  <span className="text-amber-700 font-semibold">
                    {showCredentials
                      ? '(First-time login requires Username, Password & PIN)'
                      : '(Enter your 4-Digit PIN to continue)'}
                  </span>
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="• • • •"
                  required
                  className="w-full px-3.5 py-3 border border-slate-300 rounded-xl font-mono text-center text-lg tracking-[0.65em] focus:outline-none focus:border-gold-500"
                />
              </div>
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
                : showCredentials
                ? 'Verify & Set New Password + PIN →'
                : 'Sign In →'}
            </button>

            {tab === 'client' && (
              <div className="text-center">
                <span
                  onClick={() => setShowCredentials((v) => !v)}
                  className="text-[11px] font-semibold text-navy-800 hover:text-gold-700 underline cursor-pointer"
                >
                  {showCredentials
                    ? 'Already completed first login? Sign in with PIN only'
                    : 'First time logging in? Enter Username & Password too'}
                </span>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
