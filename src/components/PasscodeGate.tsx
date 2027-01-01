import {Eye, EyeOff, Lock} from 'lucide-react';
import {type FormEvent, useState} from 'react';
import {verifyAccessPasscode} from '../lib/passcode';

interface PasscodeGateProps {
  onUnlock: () => void;
}

export function PasscodeGate({onUnlock}: PasscodeGateProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Enter password to continue.');
      return;
    }
    if (verifyAccessPasscode(password)) {
      setError('');
      onUnlock();
      return;
    }
    setError('Incorrect password.');
    setPassword('');
  };

  return (
    <div className="ambient-crimson-bg flex min-h-screen items-center justify-center px-5 py-10 text-[#f4f5f7]">
      <div className="w-full max-w-sm rounded-3xl border border-[#441d26] bg-[#0e080b]/95 p-7 shadow-2xl">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-[#ff2244]/50 bg-[#140a0e] shadow-lg">
            <img
              src="/pwa-192x192.png"
              alt="YONO PANEL"
              className="h-full w-full object-cover"
            />
          </div>
          <h1 className="font-display mt-4 text-2xl font-bold tracking-[0.08em] text-[#ff3b52]">
            YONO PANEL
          </h1>
          <p className="mt-1.5 text-xs text-[#9e8c92]">
            Enter password to unlock
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="relative">
            <label htmlFor="yono-passcode" className="sr-only">
              Password
            </label>
            <input
              id="yono-passcode"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError('');
              }}
              placeholder="Password"
              autoComplete="current-password"
              autoFocus
              className="w-full rounded-xl border border-[#3e1e26] bg-[#160d11] py-3.5 pl-4 pr-11 text-sm text-[#f4f5f7] placeholder-[#7c6a70] outline-none transition-colors focus:border-[#ff2244]"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9a888f] transition-colors hover:text-[#f4f5f7]"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>

          {error && (
            <p
              role="alert"
              className="text-center text-xs font-medium text-[#ff6b7d]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            className="neon-red-btn inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#e11d38] px-5 text-sm font-bold tracking-[0.06em] text-white transition-colors hover:bg-[#ff2244] active:scale-[0.99]"
          >
            <Lock className="h-4 w-4 shrink-0" />
            <span>UNLOCK</span>
          </button>
        </form>
      </div>
    </div>
  );
}
