import React, { useEffect } from 'react';

export default function EGLogo({ className = 'w-10 h-10', size = 'normal', pulse = true }) {
  useEffect(() => {
    // Inject Dynamic Favicon SVG dengan Inisial E-G & Petir Electric ke Tab Browser
    const faviconSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
        <rect width="100" height="100" rx="28" fill="#0f172a"/>
        <rect width="100" height="100" rx="28" fill="url(#grad)" opacity="0.85"/>
        <defs>
          <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#38bdf8"/>
            <stop offset="100%" stop-color="#1e3a8a"/>
          </linearGradient>
        </defs>
        <text x="18" y="65" font-family="system-ui, sans-serif" font-weight="900" font-size="44" fill="#ffffff">E</text>
        <text x="56" y="65" font-family="system-ui, sans-serif" font-weight="900" font-size="44" fill="#38bdf8">G</text>
        <path d="M52 15 L36 50 L50 50 L42 85 L68 42 L52 42 Z" fill="#fbbf24" stroke="#ffffff" stroke-width="2"/>
      </svg>
    `;
    const encoded = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(faviconSvg);
    let link = document.querySelector("link[rel*='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'shortcut icon';
      document.getElementsByTagName('head')[0].appendChild(link);
    }
    link.href = encoded;
  }, []);

  const textSizeClass =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className={`relative flex items-center justify-center shrink-0 ${className}`}>
      {/* Outer Glow Ring Animated */}
      <div
        className={`absolute inset-0 rounded-2xl bg-gradient-to-r from-sky-400 via-amber-400 to-blue-600 blur-md opacity-75 ${
          pulse ? 'animate-pulse' : ''
        }`}
      />

      {/* Futuristic Corner Brackets */}
      <span className="pointer-events-none absolute -top-0.5 -left-0.5 w-2.5 h-2.5 border-t-2 border-l-2 border-sky-300 rounded-tl-md opacity-80" />
      <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 border-b-2 border-r-2 border-amber-300 rounded-br-md opacity-80" />

      {/* Base Icon Badge 3D */}
      <div className="relative w-full h-full bg-slate-950 rounded-2xl border border-sky-400/50 flex items-center justify-center shadow-2xl overflow-hidden group">
        {/* Subtle Background Grid Lines */}
        <div className="absolute inset-0 bg-[radial-gradient(#38bdf8_1px,transparent_1px)] [background-size:8px_8px] opacity-20" />

        {/* Text Monogram E-G */}
        <div className={`relative z-10 flex items-center font-black tracking-tighter select-none ${textSizeClass}`}>
          <span className="text-white font-black drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">E</span>
          <span className="text-sky-400 font-black drop-shadow-[0_0_8px_rgba(56,189,248,0.8)]">G</span>
        </div>

        {/* Animated Electric Lightning Bolt (Petir Menyala) */}
        <div className="absolute z-20 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
          <i className="fa-solid fa-bolt text-amber-400 text-xl drop-shadow-[0_0_12px_rgba(251,191,36,1)] animate-bounce" />
        </div>

        {/* Light Sweep Effect */}
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
      </div>
    </div>
  );
}