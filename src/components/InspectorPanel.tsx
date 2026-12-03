import React, { useState } from 'react';
import { 
  Activity, 
  ShieldAlert, 
  ShieldCheck, 
  Clock, 
  Server, 
  FileCode, 
  ExternalLink,
  Search,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';
import { ProxyInspectionData } from '../types';

interface InspectorPanelProps {
  inspectionData: ProxyInspectionData | null;
  isLoading: boolean;
  onOpenInBrowser: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  inspectionData,
  isLoading,
  onOpenInBrowser,
}) => {
  const [filterHeader, setFilterHeader] = useState('');

  if (isLoading) {
    return (
      <div id="inspector-loading" className="flex-1 flex flex-col items-center justify-center p-8 text-slate-400">
        <Activity className="w-8 h-8 animate-pulse text-emerald-400 mb-3" />
        <p className="text-sm font-medium">Menganalisis headers dan keamanan website...</p>
        <p className="text-xs text-slate-500 mt-1">Mengukur latensi, SSL, dan respon server</p>
      </div>
    );
  }

  if (!inspectionData) {
    return (
      <div id="inspector-empty" className="flex-1 flex flex-col items-center justify-center p-8 text-slate-400">
        <FileCode className="w-10 h-10 text-slate-600 mb-3" />
        <p className="text-sm font-medium">Belum ada website yang diinspeksi</p>
        <p className="text-xs text-slate-500 mt-1">Masukkan URL di bilah navigasi atas untuk melihat data teknis</p>
      </div>
    );
  }

  const isSuccess = inspectionData.status >= 200 && inspectionData.status < 400;
  const filteredHeaders = Object.entries(inspectionData.allHeaders || {}).filter(([key, val]) =>
    key.toLowerCase().includes(filterHeader.toLowerCase()) ||
    val.toLowerCase().includes(filterHeader.toLowerCase())
  );

  return (
    <div id="proxy-inspector-panel" className="flex-1 overflow-y-auto p-4 md:p-6 bg-slate-950 text-slate-200">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header overview card */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5 shadow-sm">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <span className={`px-2.5 py-0.5 rounded text-xs font-semibold ${
                  isSuccess ? 'bg-emerald-950 text-emerald-300 border border-emerald-800' : 'bg-rose-950 text-rose-300 border border-rose-800'
                }`}>
                  HTTP {inspectionData.status} {inspectionData.statusText}
                </span>
                <span className="text-xs text-slate-400 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  {inspectionData.latencyMs} ms
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-semibold text-white mt-1.5 break-all">
                {inspectionData.title || inspectionData.finalUrl}
              </h2>
              <a
                href={inspectionData.finalUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-emerald-400 hover:underline flex items-center gap-1 mt-0.5 break-all"
              >
                <span>{inspectionData.finalUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            </div>

            <button
              type="button"
              onClick={onOpenInBrowser}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              Lihat Tampilan Web
            </button>
          </div>

          {/* Quick Metrics Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 text-xs">
            <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800/80">
              <span className="text-slate-400 block mb-1">Server Software</span>
              <span className="font-medium text-slate-200 flex items-center gap-1 truncate" title={inspectionData.server}>
                <Server className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                {inspectionData.server || 'Tidak diumumkan'}
              </span>
            </div>

            <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800/80">
              <span className="text-slate-400 block mb-1">Content-Type</span>
              <span className="font-medium text-slate-200 truncate" title={inspectionData.contentType}>
                {inspectionData.contentType.split(';')[0] || 'Unknown'}
              </span>
            </div>

            <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800/80">
              <span className="text-slate-400 block mb-1">Status Keamanan</span>
              <span className="font-medium text-emerald-400 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                SSRF Terlindungi
              </span>
            </div>

            <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800/80">
              <span className="text-slate-400 block mb-1">X-Frame Protection</span>
              <span className="font-medium text-amber-300 truncate" title={inspectionData.securityHeaders.xFrameOptions}>
                {inspectionData.securityHeaders.xFrameOptions !== 'None' ? 'By-passed by Proxy' : 'No Restrictions'}
              </span>
            </div>
          </div>

          {/* Meta snippet */}
          {inspectionData.description && (
            <div className="mt-4 pt-3 border-t border-slate-800 text-xs text-slate-300">
              <span className="text-slate-500 font-medium mr-1.5">Meta Deskripsi:</span>
              <span>{inspectionData.description}</span>
            </div>
          )}
        </div>

        {/* Security headers analysis */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Analisis Header Keamanan Asli Target</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-start gap-2.5">
              {inspectionData.securityHeaders.hsts ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <span className="font-medium text-slate-200">Strict-Transport-Security (HSTS)</span>
                <p className="text-slate-400 text-2xs mt-0.5">
                  {inspectionData.securityHeaders.hsts
                    ? 'Diaktifkan oleh website asli (koneksi terenkripsi penuh).'
                    : 'Tidak ada header HSTS eksplisit.'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-start gap-2.5">
              {inspectionData.securityHeaders.contentSecurityPolicy ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <span className="font-medium text-slate-200">Content-Security-Policy (CSP)</span>
                <p className="text-slate-400 text-2xs mt-0.5">
                  {inspectionData.securityHeaders.contentSecurityPolicy
                    ? 'Target memiliki aturan CSP ketat (diselaraskan oleh proxy).'
                    : 'Target tidak menyetel CSP spesifik.'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-start gap-2.5">
              {inspectionData.securityHeaders.xFrameOptions !== 'None' ? (
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <div>
                <span className="font-medium text-slate-200">X-Frame-Options: {inspectionData.securityHeaders.xFrameOptions}</span>
                <p className="text-slate-400 text-2xs mt-0.5">
                  {inspectionData.securityHeaders.xFrameOptions !== 'None'
                    ? 'Situs ini memblokir iframe biasa, namun proxy kami berhasil melepas header ini agar dapat dibuka.'
                    : 'Situs mengizinkan embed.'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-medium text-slate-200">X-Content-Type-Options: {inspectionData.securityHeaders.xContentTypeOptions}</span>
                <p className="text-slate-400 text-2xs mt-0.5">Mencegah MIME-sniffing.</p>
              </div>
            </div>
          </div>
        </div>

        {/* All HTTP Headers Table */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h3 className="text-sm font-semibold text-white">Daftar Lengkap Header Respon HTTP</h3>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={filterHeader}
                onChange={(e) => setFilterHeader(e.target.value)}
                placeholder="Cari nama header atau isi..."
                className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-medium w-1/3">Header Name</th>
                  <th className="py-2.5 px-3 font-medium">Header Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono text-2xs">
                {filteredHeaders.length > 0 ? (
                  filteredHeaders.map(([k, v]) => (
                    <tr key={k} className="hover:bg-slate-800/40">
                      <td className="py-2 px-3 text-emerald-300 font-medium select-all">{k}</td>
                      <td className="py-2 px-3 text-slate-300 select-all break-all">{v}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={2} className="py-6 text-center text-slate-500">
                      Tidak ada header yang cocok dengan kata kunci
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
