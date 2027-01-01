import React, { useEffect, useState } from 'react';
import EGLogo from './Logo';

export default function LoadingSpinner({
  text = 'Memuat Sistem E-GenLap V8...',
  progress = null,
  stepLabel = '',
  current = null,
  total = null,
  showPercent = true,
  allowMinimize = true,
  onClose = null
}) {
  const [autoProgress, setAutoProgress] = useState(8);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    if (typeof progress === 'number' && !Number.isNaN(progress)) return;

    setAutoProgress(8);
    const interval = setInterval(() => {
      setAutoProgress((prev) => {
        if (prev >= 94) return 94;
        const remaining = 94 - prev;
        const increment = Math.max(0.6, remaining * 0.08);
        return Math.min(94, Number((prev + increment).toFixed(1)));
      });
    }, 220);

    return () => clearInterval(interval);
  }, [progress]);

  const effectivePercent =
    typeof progress === 'number' && !Number.isNaN(progress)
      ? Math.max(0, Math.min(100, progress))
      : autoProgress;

  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (effectivePercent / 100) * circumference;

  const activeStage =
    effectivePercent < 30
      ? 'INIT'
      : effectivePercent < 70
        ? 'SYNC'
        : effectivePercent < 99
          ? 'VERIFY'
          : 'DONE';

  const handleMinimize = () => {
    setMinimized(true);
    if (typeof onClose === 'function') onClose();
  };

  // Mode background toast/pill futuristik saat ditutup (proses tetap berjalan!)
  if (minimized) {
    return (
      <div className="fixed bottom-5 right-5 z-[9998] flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-950/95 border border-sky-400/60 shadow-[0_0_25px_rgba(56,189,248,0.35)] backdrop-blur-xl max-w-xs w-[90vw] select-none">
        <div className="relative h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-400/40 flex items-center justify-center shrink-0">
          <div className="absolute inset-0 rounded-xl border-2 border-transparent border-t-sky-400 border-r-amber-400 animate-spin" />
          <i className="fa-solid fa-bolt text-sky-300 text-xs" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] font-black text-white">
            <span className="truncate">{text}</span>
            <span className="font-mono text-amber-300 shrink-0">{Math.round(effectivePercent)}%</span>
          </div>
          <div className="w-full h-1.5 mt-1.5 rounded-full bg-slate-900 overflow-hidden border border-sky-500/25">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-orange-500 transition-all duration-300"
              style={{ width: `${effectivePercent}%` }}
            />
          </div>
          <div className="text-[9px] text-slate-400 truncate mt-1">
            {stepLabel || 'Proses tetap berjalan di latar belakang...'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-sky-300 text-[10px] font-black shrink-0"
          title="Tampilkan Progress Penuh"
        >
          Buka
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[9998] flex flex-col items-center justify-center bg-slate-950/92 backdrop-blur-xl p-5 select-none"
    >
      {/* Subtle Futuristic Grid Overlay */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(56,189,248,0.14),transparent_60%)]" />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(56,189,248,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(56,189,248,0.05)_1px,transparent_1px)] bg-[size:32px_32px]" />

      {/* Tombol Tutup (Minimize ke background, proses tetap jalan) */}
      {allowMinimize && (
        <button
          type="button"
          onClick={handleMinimize}
          className="absolute top-5 right-5 z-10 px-4 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-sky-400/40 text-sky-200 text-xs font-black tracking-wide flex items-center gap-2 shadow-xl transition-all hover:scale-105"
        >
          <i className="fa-solid fa-xmark text-rose-400" />
          Tutup (Tetap Jalan)
        </button>
      )}

      <div className="relative flex items-center justify-center w-44 h-44">
        <div className="absolute w-32 h-32 rounded-full bg-gradient-to-tr from-sky-500/30 via-amber-400/20 to-orange-500/30 blur-2xl animate-pulse" />
        <div className="absolute inset-1 rounded-full border border-dashed border-sky-400/35 animate-[spin_12s_linear_infinite]" />
        <div className="absolute inset-4 rounded-full border-2 border-transparent border-t-amber-400/80 border-r-sky-400/50 animate-[spin_3.2s_linear_infinite_reverse]" />

        <svg className="w-40 h-40 -rotate-90 drop-shadow-[0_0_16px_rgba(56,189,248,0.45)]" viewBox="0 0 140 140">
          <defs>
            <linearGradient id="egProgressGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="55%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#f97316" />
            </linearGradient>
          </defs>
          <circle cx="70" cy="70" r={radius} fill="none" stroke="rgba(15, 23, 42, 0.9)" strokeWidth="8" />
          <circle cx="70" cy="70" r={radius} fill="none" stroke="rgba(56, 189, 248, 0.16)" strokeWidth="8" />
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="url(#egProgressGrad)"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
          />
        </svg>

        <div className="absolute flex flex-col items-center justify-center animate-[pulse_1.4s_cubic-bezier(0.4,0,0.6,1)_infinite]">
          <EGLogo className="w-16 h-16" />
        </div>

        <span className="absolute -bottom-1 px-2.5 py-0.5 rounded-full bg-slate-900 border border-sky-400/50 text-[9px] font-black tracking-widest text-sky-300 shadow-lg">
          {activeStage}
        </span>
      </div>

      <div className="relative mt-6 w-full max-w-md text-center space-y-3">
        <div className="text-sm font-black text-white tracking-wider uppercase flex items-center justify-center gap-2">
          <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping" />
          <span className="truncate">{text}</span>
          <span className="w-2 h-2 rounded-full bg-orange-500 animate-ping" />
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-900/85 border border-sky-500/30 shadow-2xl space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span className="text-sky-300 truncate">
              {stepLabel || 'Menjalankan proses & validasi data...'}
            </span>
            {showPercent && (
              <span className="font-mono text-amber-300 ml-2 shrink-0">
                {Math.round(effectivePercent)}%
              </span>
            )}
          </div>

          <div className="relative w-full h-2.5 rounded-full bg-slate-950 overflow-hidden border border-sky-500/20">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-orange-500 transition-all duration-300 ease-out relative"
              style={{ width: `${effectivePercent}%` }}
            >
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-pulse" />
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>
              {typeof current === 'number' && typeof total === 'number'
                ? `Item: ${current} / ${total}`
                : typeof progress === 'number'
                  ? 'Mode: Real-Time Progress'
                  : 'Mode: Auto-Sync'}
            </span>
            <span className="text-emerald-400">Background Safe Active</span>
          </div>
        </div>

        <p className="text-[11px] text-sky-400/90 font-semibold tracking-wide">
          Klik <b>Tutup</b> jika ingin lanjut bekerja — proses tetap berjalan
        </p>
      </div>
    </div>
  );
}