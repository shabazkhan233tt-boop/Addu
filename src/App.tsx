import {useCallback, useState} from 'react';
import {FloatingOverlayPanel} from './components/FloatingOverlayPanel';
import {PasscodeGate} from './components/PasscodeGate';
import {SplashScreen} from './components/SplashScreen';

const SESSION_UNLOCK_KEY = 'yono_panel_session_unlocked_v1';

export default function App() {
  const [showInitialSplash, setShowInitialSplash] = useState(true);
  const [unlocked, setUnlocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1';
    } catch {
      return false;
    }
  });

  const hideInitialSplash = useCallback(() => {
    setShowInitialSplash(false);
  }, []);

  const handleUnlock = useCallback(() => {
    try {
      window.sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
    } catch {
      // ignore storage issues
    }
    setUnlocked(true);
  }, []);

  const handleLock = useCallback(() => {
    try {
      window.sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch {
      // ignore storage issues
    }
    setUnlocked(false);
  }, []);

  return (
    <div className="ambient-crimson-bg flex min-h-screen flex-col text-[#f4f5f7]">
      <SplashScreen
        visible={showInitialSplash}
        onFinish={hideInitialSplash}
        durationMs={650}
      />

      {!unlocked ? (
        <PasscodeGate onUnlock={handleUnlock} />
      ) : (
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
          <FloatingOverlayPanel
            compactSinglePage
            onLock={handleLock}
            onOpenAndroidPackage={() => {}}
            onOpenAnalyzer={() => {}}
          />
        </main>
      )}
    </div>
  );
}
