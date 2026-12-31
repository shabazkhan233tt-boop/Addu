import {Check, Copy, Download, Eye, FileCode2, FolderArchive} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  type AndroidProjectConfig,
  buildAndroidProjectFiles,
  downloadAndroidProjectZip,
} from '../lib/androidProject';

interface AndroidPackageViewProps {
  onPreviewSplash: () => void;
}

export function AndroidPackageView({onPreviewSplash}: AndroidPackageViewProps) {
  const [config, setConfig] = useState<AndroidProjectConfig>({
    appName: 'AVIATOR AI LAB',
    packageName: 'com.aviatorailab.app',
    versionName: '1.0.0',
    versionCode: 1,
    doubleBackToExit: true,
    persistLocalStorage: true,
  });
  const [selectedPath, setSelectedPath] = useState(
    'app/src/main/java/com/aviatorailab/app/ScreenCaptureOcrService.kt'
  );
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState('');

  const files = useMemo(() => buildAndroidProjectFiles(config), [config]);
  const selectedFile =
    files.find((f) => f.path === selectedPath) ?? files[0];

  const handleDownloadZip = async () => {
    setIsZipping(true);
    setDownloadNotice('');
    try {
      const fileName = await downloadAndroidProjectZip(config);
      setDownloadNotice(
        `Downloaded ${fileName} with icons, Gradle signing config, offline HTML asset, and GitHub Actions APK builder.`
      );
    } catch {
      setDownloadNotice(
        'Failed to generate the ZIP archive. Please try again.'
      );
    } finally {
      setIsZipping(false);
    }
  };

  const handleCopyFile = async () => {
    try {
      await navigator.clipboard.writeText(selectedFile.content);
      setCopiedPath(selectedFile.path);
      window.setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      {/* Honest build environment note */}
      <div className="rounded-xl border border-[#5e4320] bg-[#1b140c] px-4 py-3 text-sm leading-relaxed text-[#f7d9a6]">
        <strong className="font-semibold text-[#ffe6b8]">
          Signed APK build note:
        </strong>{' '}
        This web environment does not include Java JDK, Android SDK, or Gradle,
        so a compiled binary <span className="font-mono-num">.apk</span> cannot
        be produced directly inside the browser. Download the complete Android
        WebView project below — it includes a ready-to-run{' '}
        <span className="font-mono-num">.github/workflows/build-apk.yml</span>{' '}
        that builds and uploads the signed release APK artifact automatically in
        the cloud, plus local Gradle signing scripts.
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left Configuration Card */}
        <section className="space-y-6 rounded-2xl border border-[#252b38] bg-[#11141b] p-6 lg:col-span-5">
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight text-[#f4f5f7]">
              Android APK Package
            </h2>
            <p className="mt-1 text-sm text-[#98a1b2]">
              Offline WebView wrapper · No INTERNET permission · Signed release
              setup
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="apk-app-name"
                className="block text-xs font-medium text-[#b5bdc9]"
              >
                App name
              </label>
              <input
                id="apk-app-name"
                type="text"
                value={config.appName}
                onChange={(e) =>
                  setConfig((prev) => ({...prev, appName: e.target.value}))
                }
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-[#2e3545] bg-[#0b0d13] px-3.5 text-sm text-[#f4f5f7] focus:border-[#e11d38] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="apk-package-name"
                className="block text-xs font-medium text-[#b5bdc9]"
              >
                Android package ID
              </label>
              <input
                id="apk-package-name"
                type="text"
                value={config.packageName}
                onChange={(e) =>
                  setConfig((prev) => ({...prev, packageName: e.target.value}))
                }
                className="font-mono-num mt-1.5 min-h-[44px] w-full rounded-xl border border-[#2e3545] bg-[#0b0d13] px-3.5 text-sm text-[#f4f5f7] focus:border-[#e11d38] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="apk-version-name"
                  className="block text-xs font-medium text-[#b5bdc9]"
                >
                  Version name
                </label>
                <input
                  id="apk-version-name"
                  type="text"
                  value={config.versionName}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      versionName: e.target.value,
                    }))
                  }
                  className="font-mono-num mt-1.5 min-h-[44px] w-full rounded-xl border border-[#2e3545] bg-[#0b0d13] px-3.5 text-sm text-[#f4f5f7] focus:border-[#e11d38] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="apk-version-code"
                  className="block text-xs font-medium text-[#b5bdc9]"
                >
                  Version code
                </label>
                <input
                  id="apk-version-code"
                  type="number"
                  min={1}
                  value={config.versionCode}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      versionCode: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="font-mono-num mt-1.5 min-h-[44px] w-full rounded-xl border border-[#2e3545] bg-[#0b0d13] px-3.5 text-sm text-[#f4f5f7] focus:border-[#e11d38] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-[#1e2430] pt-4">
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-[#d7dce5]">
                <span>Persist history offline via localStorage</span>
                <input
                  type="checkbox"
                  checked={config.persistLocalStorage}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      persistLocalStorage: e.target.checked,
                    }))
                  }
                  className="h-5 w-5 accent-[#e11d38]"
                />
              </label>
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-[#d7dce5]">
                <span>Double-back to exit confirmation</span>
                <input
                  type="checkbox"
                  checked={config.doubleBackToExit}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      doubleBackToExit: e.target.checked,
                    }))
                  }
                  className="h-5 w-5 accent-[#e11d38]"
                />
              </label>
            </div>
          </div>

          {/* App Icon & Splash Preview */}
          <div className="border-t border-[#1e2430] pt-5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#b5bdc9]">
                Bundled launcher icons
              </span>
              <button
                type="button"
                onClick={onPreviewSplash}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2f3747] bg-[#171b24] px-3 text-xs font-medium text-[#e8ecf2] transition-colors hover:border-[#e11d38]"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Preview Splash</span>
              </button>
            </div>
            <div className="mt-4 flex items-center gap-5">
              <div className="flex flex-col items-center gap-1.5">
                <img
                  src="/android-icons/ic_launcher-xxhdpi.png"
                  alt="Rounded square launcher icon"
                  className="h-14 w-14 rounded-xl"
                />
                <span className="text-[11px] text-[#8a93a5]">Standard</span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <img
                  src="/android-icons/ic_launcher_round-xxhdpi.png"
                  alt="Circular launcher icon"
                  className="h-14 w-14 rounded-full"
                />
                <span className="text-[11px] text-[#8a93a5]">Round</span>
              </div>
              <div className="flex flex-col items-center gap-1.5">
                <img
                  src="/pwa-maskable-512x512.png"
                  alt="Adaptive safe-zone icon"
                  className="h-14 w-14 rounded-2xl"
                />
                <span className="text-[11px] text-[#8a93a5]">Adaptive</span>
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={isZipping}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#e11d38] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#ff344d] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isZipping ? (
                <FolderArchive className="h-4 w-4 shrink-0" />
              ) : (
                <Download className="h-4 w-4 shrink-0" />
              )}
              <span>
                {isZipping
                  ? 'Packaging ZIP...'
                  : 'Download Android Project (.zip)'}
              </span>
            </button>
            {downloadNotice && (
              <p className="text-xs leading-relaxed text-[#b5bdc9]">
                {downloadNotice}
              </p>
            )}
          </div>

          <div className="border-t border-[#1e2430] pt-5">
            <h3 className="text-sm font-semibold text-[#f4f5f7]">
              How to get your signed release APK
            </h3>
            <ol className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#b5bdc9]">
              <li>
                1. Download and unzip the project, then push it to a GitHub
                repository.
              </li>
              <li>
                2. Open the <strong className="text-[#f4f5f7]">Actions</strong>{' '}
                tab and run{' '}
                <strong className="text-[#f4f5f7]">
                  Build Signed Release APK
                </strong>{' '}
                (add your keystore secrets to reuse the same key for future
                updates).
              </li>
              <li>
                3. Download the{' '}
                <span className="font-mono-num text-[#f4f5f7]">
                  AVIATOR-AI-LAB-signed-release-apk
                </span>{' '}
                artifact and install it on your Android phone.
              </li>
            </ol>
          </div>
        </section>

        {/* Right File Inspector */}
        <section className="flex flex-col overflow-hidden rounded-2xl border border-[#252b38] bg-[#11141b] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#202634] px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#f4f5f7]">
                <FileCode2 className="h-4 w-4 shrink-0 text-[#ff465b]" />
                <span className="truncate font-mono-num text-xs sm:text-sm">
                  {selectedFile.path}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#98a1b2]">
                {selectedFile.summary}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyFile}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2f3747] bg-[#171b24] px-3 text-xs font-medium text-[#e8ecf2] transition-colors hover:border-[#e11d38]"
            >
              {copiedPath === selectedFile.path ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedPath === selectedFile.path ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="flex gap-1.5 overflow-x-auto border-b border-[#202634] bg-[#0d1017] px-4 py-2.5">
            {files.map((file) => {
              const shortName = file.path.split('/').pop() ?? file.path;
              const isActive = file.path === selectedFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-[#e11d38] text-white'
                      : 'text-[#a5aec0] hover:bg-[#191f2b] hover:text-white'
                  }`}
                >
                  {shortName}
                </button>
              );
            })}
          </div>

          <div className="max-h-[540px] overflow-auto bg-[#0b0d13] p-5">
            <pre className="font-mono-num whitespace-pre text-xs leading-relaxed text-[#d7dce5]">
              {selectedFile.content}
            </pre>
          </div>

          <div className="border-t border-[#202634] px-5 py-3 text-xs text-[#98a1b2]">
            {files.length} source and build files plus 11 PNG launcher icons
            included in the downloadable ZIP archive.
          </div>
        </section>
      </div>
    </div>
  );
}
