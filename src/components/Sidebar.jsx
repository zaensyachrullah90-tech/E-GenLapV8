import React, { useEffect, useState } from 'react';
import { ref, onValue } from 'firebase/database';
import { db } from '../config/firebase';
import EGLogo from './Logo';

const DEFAULT_PREMIUM_MENUS = [
  'egenlap',
  'absen-ocr',
  'absen-excel',
  'fasdik',
  'absen-p2k2',
  'skp-drive'
];

const SUPER_ADMIN_EMAIL = 'zaensyachrullah90@gmail.com';

export default function Sidebar({
  activeTab,
  setActiveTab,
  userProfile,
  onLogout,
  isAdmin,
  menuItems = null,
  premiumMenus = DEFAULT_PREMIUM_MENUS,
  hasToken = true,
  activeProcess = null,
  menuTokenCosts = {}
}) {
  const [liveTokens, setLiveTokens] = useState(
    Number(userProfile?.tokens ?? userProfile?.token ?? 0) || 0
  );
  const [liveRole, setLiveRole] = useState(userProfile?.role || '');

  useEffect(() => {
    setLiveTokens(Number(userProfile?.tokens ?? userProfile?.token ?? 0) || 0);
    setLiveRole(userProfile?.role || '');

    const uid = userProfile?.ownerUid || userProfile?.uid || '';
    if (!uid) return;

    const userRef = ref(db, `users/${uid}`);
    const unsub = onValue(userRef, (snap) => {
      if (!snap.exists()) return;
      const data = snap.val();
      const val = data.tokens !== undefined ? data.tokens : data.token;
      if (val !== undefined) {
        setLiveTokens(Number(val) || 0);
      }
      if (data.role) {
        setLiveRole(data.role);
      }
    });

    return () => unsub();
  }, [userProfile?.uid, userProfile?.ownerUid, userProfile?.role, userProfile?.tokens, userProfile?.token]);

  const effectiveEmail = String(userProfile?.email || '').toLowerCase();
  const isSuperAdmin =
    Boolean(isAdmin) ||
    liveRole === 'admin' ||
    userProfile?.role === 'admin' ||
    effectiveEmail === SUPER_ADMIN_EMAIL;

  const effectiveHasToken =
    isSuperAdmin || (typeof hasToken === 'boolean' ? hasToken : liveTokens > 0);

  const fallbackMenuList = [
    { id: 'dashboard', label: 'Beranda', icon: 'fa-house' },
    { id: 'egenlap', label: 'E-GenLap AI & SKP', icon: 'fa-bolt-lightning' },
    { id: 'absen-ocr', label: 'OCR Absen (Foto)', icon: 'fa-camera-retro' },
    { id: 'absen-excel', label: 'Excel Converter', icon: 'fa-file-excel' },
    { id: 'fasdik', label: 'Form Fasdik Excel', icon: 'fa-file-csv' },
    { id: 'absen-p2k2', label: 'Absen P2K2 (AI)', icon: 'fa-users-viewfinder' },
    { id: 'drive-uploader', label: 'Arsip G-Drive', icon: 'fa-brands fa-google-drive' },
    { id: 'skp-drive', label: 'SKP Drive (Folder/ZIP)', icon: 'fa-folder-tree' },
    { id: 'token', label: 'Beli Token', icon: 'fa-coins' },
    { id: 'settings', label: 'Pengaturan', icon: 'fa-gear' }
  ];

  if (isSuperAdmin && !fallbackMenuList.some((m) => m.id === 'admin')) {
    fallbackMenuList.push({ id: 'admin', label: 'Super Admin', icon: 'fa-user-shield' });
  }

  const resolvedMenuItems =
    Array.isArray(menuItems) && menuItems.length > 0 ? menuItems : fallbackMenuList;

  const procPercent =
    activeProcess && typeof activeProcess.percent === 'number'
      ? Math.max(0, Math.min(100, activeProcess.percent))
      : 0;

  const formatMenuTokenBadge = (menuId) => {
    if (isSuperAdmin) return '∞';
    const cost = Number(menuTokenCosts?.[menuId] || 0);
    if (cost > 0) {
      const est = Math.floor(liveTokens / cost);
      return `${liveTokens} (${est}x)`;
    }
    return `${liveTokens}`;
  };

  return (
    <aside className="flex flex-col w-72 glossy-blue-card border-r border-sky-500/20 p-5 shrink-0 h-screen sticky top-0 justify-between overflow-y-auto custom-scrollbar select-none">
      <div>
        {/* HEADER SIDEBAR */}
        <div className="flex items-center gap-3 mb-6 px-2">
          <EGLogo className="h-10 w-10" />
          <div className="overflow-hidden">
            <h1 className="text-xl font-black bg-gradient-to-r from-white to-sky-300 bg-clip-text text-transparent truncate">
              E-GenLap Suite
            </h1>
            <p className="text-[10px] text-sky-400 font-semibold tracking-wider truncate">
              TAPIN REGENCY SYSTEM
            </p>
          </div>
        </div>

        {/* LIVE PROCESS PROGRESS WIDGET (Opsional) */}
        {activeProcess && (
          <div className="mb-5 p-3 rounded-2xl bg-sky-950/60 border border-sky-400/40 space-y-2 shadow-lg">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[10px] font-black text-sky-300 uppercase tracking-wider flex items-center gap-1.5 truncate">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping shrink-0" />
                <span className="truncate">{activeProcess.label || 'Proses Aktif'}</span>
              </span>
              <span className="font-mono text-[11px] font-black text-amber-300 shrink-0">
                {Math.round(procPercent)}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-950 overflow-hidden border border-sky-500/25">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-orange-500 transition-all duration-300"
                style={{ width: `${procPercent}%` }}
              />
            </div>
            {typeof activeProcess.current === 'number' && typeof activeProcess.total === 'number' && (
              <div className="text-[10px] font-mono text-slate-300 flex justify-between">
                <span>Progress</span>
                <span>
                  {activeProcess.current} / {activeProcess.total}
                </span>
              </div>
            )}
          </div>
        )}

        {/* MENU NAVIGATION LIST (Sama dengan menuList App.jsx + Sisa Token Realtime) */}
        <nav className="space-y-1.5">
          {resolvedMenuItems.map((m) => {
            const isActive = activeTab === m.id;
            const isLocked = premiumMenus.includes(m.id) && !effectiveHasToken;
            const iconClass = String(m.icon || '').startsWith('fa-brands ')
              ? m.icon
              : `fa-solid ${m.icon || 'fa-circle'}`;

            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveTab(m.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl font-bold text-sm transition-all duration-300 ${
                  isActive
                    ? 'bg-gradient-to-r from-sky-500/30 to-blue-600/30 text-sky-300 border border-sky-400/40 shadow-lg shadow-sky-500/10'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40'
                }`}
              >
                <i
                  className={`${iconClass} text-base fa-3d-icon shrink-0 ${
                    isActive ? 'text-sky-400' : ''
                  }`}
                />
                <span className="truncate flex-1 text-left">{m.label}</span>

                <span
                  title={isSuperAdmin ? 'Token Unlimited' : `Sisa Token: ${liveTokens}`}
                  className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${
                    isSuperAdmin
                      ? 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                      : liveTokens <= 3
                        ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                        : 'bg-sky-500/15 text-sky-300 border-sky-400/30'
                  }`}
                >
                  {formatMenuTokenBadge(m.id)}
                </span>

                {isLocked && (
                  <i className="fa-solid fa-lock text-[10px] text-rose-400 shrink-0 opacity-80" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* REALTIME USER TOKEN CARD */}
      <div className="glossy-blue-card p-4 rounded-2xl border border-sky-500/30 space-y-3 mt-4 shrink-0">
        <div className="flex justify-between items-center">
          <span className="text-xs text-slate-400 font-medium">Sisa Token AI</span>
          <span className="text-xs bg-sky-500/20 text-sky-300 px-2 py-0.5 rounded-md font-bold border border-sky-500/30">
            {isSuperAdmin ? 'SUPER ADMIN' : 'USER'}
          </span>
        </div>
        <div className="text-2xl font-black text-sky-400">
          {isSuperAdmin ? 'Unlimited ♾️' : `${liveTokens} Token`}
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full py-2 bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-500/40 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2"
        >
          <i className="fa-solid fa-power-off" /> Keluar Akun
        </button>
      </div>
    </aside>
  );
}