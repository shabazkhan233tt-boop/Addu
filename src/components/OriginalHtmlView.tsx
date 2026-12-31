import {Check, Copy, Download, Monitor, Smartphone} from 'lucide-react';
import {useState} from 'react';
import {ORIGINAL_HTML_SOURCE} from '../data/originalHtml';

export function OriginalHtmlView() {
  const [viewportMode, setViewportMode] = useState<'mobile' | 'full'>('mobile');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ORIGINAL_HTML_SOURCE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleDownload = () => {
    const blob = new Blob([ORIGINAL_HTML_SOURCE], {type: 'text/html;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-[#f4f5f7]">
            Original HTML Preview
          </h2>
          <p className="mt-1 text-sm text-[#98a1b2]">
            Your exact uploaded index.html running offline inside a sandboxed
            local WebView-style frame.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-[#151923] p-1">
            <button
              type="button"
              onClick={() => setViewportMode('mobile')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                viewportMode === 'mobile'
                  ? 'bg-[#e11d38] text-white'
                  : 'text-[#b5bdc9] hover:text-white'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Android</span>
            </button>
            <button
              type="button"
              onClick={() => setViewportMode('full')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                viewportMode === 'full'
                  ? 'bg-[#e11d38] text-white'
                  : 'text-[#b5bdc9] hover:text-white'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Wide</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2f3747] bg-[#151923] px-3.5 text-xs font-medium text-[#e8ecf2] transition-colors hover:border-[#e11d38]"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Copied' : 'Copy HTML'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#e11d38] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#ff344d]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download HTML</span>
          </button>
        </div>
      </div>

      <div className="flex justify-center rounded-2xl border border-[#252b38] bg-[#0b0d12] p-4 sm:p-6">
        <div
          className={`overflow-hidden border border-[#2b3242] bg-[#090b10] shadow-2xl transition-[max-width] duration-200 ${
            viewportMode === 'mobile'
              ? 'w-full max-w-[390px] rounded-[28px]'
              : 'w-full rounded-xl'
          }`}
        >
          {viewportMode === 'mobile' && (
            <div className="flex items-center justify-between bg-[#090b10] px-5 py-2.5 text-[11px] text-[#98a1b2]">
              <span className="font-mono-num">file:///android_asset</span>
              <span>Offline WebView</span>
            </div>
          )}
          <iframe
            title="AVIATOR AI LAB original uploaded HTML"
            srcDoc={ORIGINAL_HTML_SOURCE}
            sandbox="allow-scripts"
            className="h-[720px] w-full border-0 bg-[#090b10]"
          />
        </div>
      </div>
    </div>
  );
}
