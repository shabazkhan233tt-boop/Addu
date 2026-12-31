import {useEffect} from 'react';

interface SplashScreenProps {
  visible: boolean;
  onFinish: () => void;
  durationMs?: number;
  isPreview?: boolean;
}

export function SplashScreen({
  visible,
  onFinish,
  durationMs = 950,
  isPreview = false,
}: SplashScreenProps) {
  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(onFinish, durationMs);
    return () => window.clearTimeout(timer);
  }, [visible, durationMs, onFinish]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-label="AVIATOR AI LAB loading"
      onClick={isPreview ? onFinish : undefined}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090a0e] px-6 ${
        isPreview ? 'cursor-pointer' : ''
      }`}
    >
      <div className="ambient-crimson-bg pointer-events-none absolute inset-0" />
      <div className="animate-splash-reveal relative flex flex-col items-center text-center">
        <img
          src="/pwa-192x192.png"
          alt="AVIATOR AI LAB icon"
          width={96}
          height={96}
          className="h-24 w-24 rounded-[22px] shadow-2xl shadow-black/60"
        />
        <h2 className="font-display mt-6 text-2xl font-bold tracking-[0.14em] text-[#ff465b]">
          AVIATOR AI LAB
        </h2>
        <p className="mt-2 text-xs text-[#98a1b2]">
          Educational multiplier statistics simulator
        </p>
        <div className="mt-7 h-0.5 w-36 overflow-hidden rounded-full bg-[#222734]">
          <div
            className="animate-splash-progress h-full w-full origin-left bg-[#e11d38]"
            style={{
              animationDuration: `${durationMs}ms`,
            }}
          />
        </div>
        {isPreview && (
          <p className="mt-6 text-xs text-[#98a1b2]">Tap anywhere to close preview</p>
        )}
      </div>
    </div>
  );
}
