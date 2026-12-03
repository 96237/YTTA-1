import React from 'react';
import { X, ShieldCheck, Zap, Globe, AlertCircle, HelpCircle } from 'lucide-react';

interface ProxyInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ProxyInfoModal: React.FC<ProxyInfoModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div id="proxy-info-modal" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-xl w-full p-6 text-slate-200 shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2.5 text-emerald-400 mb-4">
          <ShieldCheck className="w-6 h-6" />
          <h2 className="text-lg font-bold text-white">Panduan & Cara Kerja Web Proxy</h2>
        </div>

        <div className="space-y-4 text-xs sm:text-sm text-slate-300 leading-relaxed">
          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800/80">
            <h3 className="font-semibold text-white flex items-center gap-1.5 mb-1.5">
              <Zap className="w-4 h-4 text-amber-400" />
              Bagaimana cara menggunakannya?
            </h3>
            <p className="text-slate-400">
              Cukup salin (copy) link dari browser Anda, lalu klik tombol <strong>Copas Link</strong> atau tempelkan di bilah alamat, lalu tekan <strong>Buka</strong> (atau Enter). Server proxy akan mengambil konten web secara aman dan menampilkannya langsung di layar Anda.
            </p>
          </div>

          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800/80">
            <h3 className="font-semibold text-white flex items-center gap-1.5 mb-1.5">
              <Globe className="w-4 h-4 text-emerald-400" />
              Mengapa menggunakan Web Proxy ini?
            </h3>
            <ul className="list-disc list-inside space-y-1 text-slate-400">
              <li><strong>Membuka Blokir Tampilan (Bypass X-Frame-Options):</strong> Sebagian besar website modern melarang dibuka di iframe. Server proxy otomatis menghapus batasan header tersebut sehingga situs dapat dibuka dengan lancar.</li>
              <li><strong>Proteksi Privasi:</strong> Alamat IP asli Anda tidak langsung terekspos ke situs tujuan karena permintaan diteruskan melalui cloud proxy.</li>
              <li><strong>Mode Reader Bebas Gangguan:</strong> Tampilkan artikel berita atau blog dalam format bacaan bersih tanpa iklan dan pop-up.</li>
              <li><strong>Inspeksi Header & Latensi:</strong> Analisis mendalam mengenai respons HTTP status, kecepatan latensi milidetik, dan konfigurasi server tujuan.</li>
            </ul>
          </div>

          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800/80">
            <h3 className="font-semibold text-white flex items-center gap-1.5 mb-1.5">
              <AlertCircle className="w-4 h-4 text-sky-400" />
              Catatan & Kompatibilitas
            </h3>
            <p className="text-slate-400 mb-2">
              Web Proxy cocok untuk website informasi, berita, blog, dokumentasi, Wikipedia, artikel, dan situs publik.
            </p>
            <p className="text-slate-400 text-xs">
              Situs yang menggunakan sistem Captcha kompleks (seperti Cloudflare Turnstile bot checks) atau Single-Page App (SPA) dengan autentikasi per-cookie yang sangat ketat (misal Google / Facebook Login) mungkin membutuhkan VPN level sistem operasi asli untuk sesi login penuh.
            </p>
          </div>

          <div className="bg-slate-950/80 p-3.5 rounded-xl border border-slate-800/80">
            <h3 className="font-semibold text-white flex items-center gap-1.5 mb-1.5">
              <HelpCircle className="w-4 h-4 text-purple-400" />
              Perlindungan SSRF Aktif
            </h3>
            <p className="text-slate-400 text-xs">
              Server dilengkapi filter keamanan Server-Side Request Forgery (SSRF) otomatis untuk mencegah penyalahgunaan alamat internal, localhost, dan rentang IP privat.
            </p>
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs sm:text-sm rounded-lg transition-colors cursor-pointer"
          >
            Mengerti, Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
