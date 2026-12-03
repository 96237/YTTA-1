import React, { useState } from 'react';
import { 
  X, 
  ExternalLink, 
  Copy, 
  Check, 
  Globe, 
  Share2, 
  Download, 
  Sparkles,
  Smartphone,
  Laptop
} from 'lucide-react';

interface StandaloneShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  directUrl: string;
}

export const StandaloneShareModal: React.FC<StandaloneShareModalProps> = ({
  isOpen,
  onClose,
  directUrl,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopy = () => {
    navigator.clipboard.writeText(directUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleOpenDirect = () => {
    window.open(directUrl, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in duration-200">
      <div 
        className="w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-950/60">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                Buka Web Mandiri
                <span className="px-2 py-0.5 text-2xs font-medium rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800">
                  Kepisah dari AI Studio
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Akses web proxy ini langsung di tab browser atau aplikasi terpisah
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5 text-sm text-slate-300 overflow-y-auto max-h-[75vh]">
          {/* Direct Link Section */}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              Tautan Langsung Website (Bisa dibuka di mana saja):
            </label>
            <div className="flex items-center gap-2 bg-slate-950 border border-slate-700/90 rounded-xl p-2 focus-within:border-emerald-500 transition-colors">
              <input
                type="text"
                readOnly
                value={directUrl}
                className="w-full bg-transparent text-xs text-emerald-300 font-mono focus:outline-none select-all px-2 truncate"
              />
              <button
                type="button"
                onClick={handleCopy}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0 transition-all cursor-pointer ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                }`}
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Tersalin!' : 'Copy Link'}</span>
              </button>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleOpenDirect}
              className="p-3.5 rounded-xl bg-linear-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-medium text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/40 transition-all cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Buka di Tab Baru Sekarang</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className="p-3.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-slate-200 font-medium text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4 text-emerald-400" />}
              <span>{copied ? 'Link Tersalin ke Clipboard' : 'Salin & Bagikan Link'}</span>
            </button>
          </div>

          {/* How to use independently */}
          <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Tips Penggunaan Mandiri:
            </h3>

            <div className="space-y-2.5 text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <Laptop className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium text-white">1. Bookmark di Browser:</span>
                  <p className="text-slate-400 mt-0.5">
                    Setelah membuka di tab baru, tekan <kbd className="px-1.5 py-0.5 bg-slate-800 rounded text-slate-200 text-2xs font-mono">Ctrl + D</kbd> (atau <kbd className="px-1.5 py-0.5 bg-slate-800 rounded text-slate-200 text-2xs font-mono">Cmd + D</kbd> di Mac) agar tersimpan di bar browser Anda.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Download className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium text-white">2. Install sebagai Aplikasi (PWA):</span>
                  <p className="text-slate-400 mt-0.5">
                    Di Google Chrome atau Edge, klik ikon <strong>Install</strong> di pojok kanan kolom alamat URL browser untuk menjadikannya aplikasi desktop mandiri tanpa tab browser.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <Smartphone className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium text-white">3. Buka di HP / Smartphone:</span>
                  <p className="text-slate-400 mt-0.5">
                    Salin link di atas lalu kirim ke HP Anda. Buka di Chrome/Safari dan pilih &ldquo;Tambahkan ke Layar Utama&rdquo;.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-800 bg-slate-950 flex items-center justify-between text-xs text-slate-400">
          <span>Website mandiri 100% aktif & bebas akses</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
