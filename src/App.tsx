import {Activity, Code2, ScanLine, Smartphone, WifiOff} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {AndroidPackageView} from './components/AndroidPackageView';
import {FloatingOverlayPanel} from './components/FloatingOverlayPanel';
import {OriginalHtmlView} from './components/OriginalHtmlView';
import {PWAInstallButton} from './components/PWAInstallButton';
import {ScreenAnalyzerView} from './components/ScreenAnalyzerView';
import {SimulatorView} from './components/SimulatorView';
import {SplashScreen} from './components/SplashScreen';
import {useOnlineStatus} from './hooks/usePWAInstall';

type AppTab = 'simulator' | 'analyzer' | 'original' | 'android';

const VALID_TABS: AppTab[] = ['simulator', 'analyzer', 'original', 'android'];

function getInitialTab(): AppTab {
  const hash = window.location.hash.replace('#', '') as AppTab;
  return VALID_TABS.includes(hash) ? hash : 'analyzer';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(() => getInitialTab());
  const [showInitialSplash, setShowInitialSplash] = useState(true);
  const [showSplashPreview, setShowSplashPreview] = useState(false);
  const isOnline = useOnlineStatus();

  // Support Android hardware back navigation across app views via history API
  const navigateTo = useCallback((tab: AppTab) => {
    setActiveTab(tab);
    const nextHash = `#${tab}`;
    if (window.location.hash !== nextHash) {
      window.history.pushState({tab}, '', nextHash);
    }
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setActiveTab(getInitialTab());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const hideInitialSplash = useCallback(() => {
    setShowInitialSplash(false);
  }, []);

  const hideSplashPreview = useCallback(() => {
    setShowSplashPreview(false);
  }, []);

  return (
    <div className="ambient-crimson-bg flex min-h-screen flex-col text-[#f4f5f7]">
      <SplashScreen
        visible={showInitialSplash}
        onFinish={hideInitialSplash}
        durationMs={750}
      />
      <SplashScreen
        visible={showSplashPreview}
        onFinish={hideSplashPreview}
        durationMs={2600}
        isPreview
      />

      {/* Desktop 3-Zone Top Bar & Compact Mobile Header */}
      <header className="pt-safe sticky top-0 z-30 border-b border-[#261419] bg-[#07080b]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:h-16 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#analyzer"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('analyzer');
            }}
            className="font-display shrink-0 whitespace-nowrap text-lg font-bold tracking-[0.08em] text-[#ff3b52] transition-opacity hover:opacity-90"
          >
            AVIATOR AI LAB
          </a>

          {/* Zone 2: Desktop Single-line Text Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-7 md:flex"
          >
            <button
              type="button"
              onClick={() => navigateTo('analyzer')}
              className={`shrink-0 whitespace-nowrap border-b-2 py-1 text-sm font-medium transition-colors ${
                activeTab === 'analyzer'
                  ? 'border-[#ff2244] text-white'
                  : 'border-transparent text-[#98a1b2] hover:text-white'
              }`}
            >
              Screen Analyzer
            </button>
            <button
              type="button"
              onClick={() => navigateTo('simulator')}
              className={`shrink-0 whitespace-nowrap border-b-2 py-1 text-sm font-medium transition-colors ${
                activeTab === 'simulator'
                  ? 'border-[#ff2244] text-white'
                  : 'border-transparent text-[#98a1b2] hover:text-white'
              }`}
            >
              Simulator
            </button>
            <button
              type="button"
              onClick={() => navigateTo('original')}
              className={`shrink-0 whitespace-nowrap border-b-2 py-1 text-sm font-medium transition-colors ${
                activeTab === 'original'
                  ? 'border-[#ff2244] text-white'
                  : 'border-transparent text-[#98a1b2] hover:text-white'
              }`}
            >
              Original HTML
            </button>
            <button
              type="button"
              onClick={() => navigateTo('android')}
              className={`shrink-0 whitespace-nowrap border-b-2 py-1 text-sm font-medium transition-colors ${
                activeTab === 'android'
                  ? 'border-[#ff2244] text-white'
                  : 'border-transparent text-[#98a1b2] hover:text-white'
              }`}
            >
              Android APK
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => navigateTo('android')}
              className="neon-red-btn inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-[#e11d38] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#ff2244] sm:min-h-[42px] sm:text-sm"
            >
              Android Package
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 sm:pb-12 sm:pt-8">
        {/* Quiet Context Heading + PWA Install Action */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#f4f5f7] sm:text-3xl">
              {activeTab === 'analyzer' && 'Screen Analyzer & Four Multiplier Lab'}
              {activeTab === 'simulator' && 'Crash Multiplier Statistics'}
              {activeTab === 'original' && 'Original Uploaded Web App'}
              {activeTab === 'android' && 'Android Kotlin WebView & Overlay APK'}
            </h1>
            <p className="mt-1 text-sm text-[#a698a0]">
              {activeTab === 'analyzer'
                ? 'On-device screenshot OCR · Four educational demo scenarios · Historical stats only'
                : 'Educational simulator · Offline capable · No live game connection'}
            </p>
          </div>
          <PWAInstallButton />
        </div>

        {(activeTab === 'analyzer' || activeTab === 'simulator') && (
          <FloatingOverlayPanel
            onOpenAndroidPackage={() => navigateTo('android')}
            onOpenAnalyzer={() => navigateTo('analyzer')}
          />
        )}

        {activeTab === 'analyzer' && <ScreenAnalyzerView />}
        {activeTab === 'simulator' && <SimulatorView />}
        {activeTab === 'original' && <OriginalHtmlView />}
        {activeTab === 'android' && (
          <AndroidPackageView
            onPreviewSplash={() => setShowSplashPreview(true)}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="hidden border-t border-[#221317] py-6 text-center text-xs text-[#8a7c82] md:block">
        AVIATOR AI LAB · Educational multiplier statistics &amp; OCR historical
        analysis · No live game prediction
      </footer>

      {/* Offline Status Banner (only shown when actually offline) */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 left-4 right-4 z-40 mx-auto flex max-w-sm items-center justify-center gap-2 rounded-xl border border-[#6b4b22] bg-[#1e170e] px-4 py-2.5 text-xs font-medium text-[#f7d9a6] shadow-xl md:bottom-5 md:left-5 md:right-auto"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span>Offline Mode — Local simulator &amp; history active</span>
        </div>
      )}

      {/* Mobile Thumb-Zone Bottom Navigation (compact to stay under 15% viewport cap) */}
      <nav
        aria-label="Mobile navigation"
        className="pb-safe fixed bottom-0 left-0 right-0 z-30 border-t border-[#261419] bg-[#07080b]/95 backdrop-blur-md md:hidden"
      >
        <div className="grid h-14 grid-cols-4 items-center">
          <button
            type="button"
            onClick={() => navigateTo('analyzer')}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'analyzer'
                ? 'text-[#ff3b52]'
                : 'text-[#968990] hover:text-white'
            }`}
          >
            <ScanLine className="h-5 w-5" />
            <span>Analyzer</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('simulator')}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'simulator'
                ? 'text-[#ff3b52]'
                : 'text-[#968990] hover:text-white'
            }`}
          >
            <Activity className="h-5 w-5" />
            <span>Simulator</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('original')}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'original'
                ? 'text-[#ff3b52]'
                : 'text-[#968990] hover:text-white'
            }`}
          >
            <Code2 className="h-5 w-5" />
            <span>Original</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('android')}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'android'
                ? 'text-[#ff3b52]'
                : 'text-[#968990] hover:text-white'
            }`}
          >
            <Smartphone className="h-5 w-5" />
            <span>APK</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
