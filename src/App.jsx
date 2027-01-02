import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense } from 'react';
import { auth, db } from './config/firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { ref, set, update, onValue } from 'firebase/database';

import LoadingSpinner from './components/LoadingSpinner';
import {
  SUPER_ADMIN_EMAIL,
  normalizeTokenRules,
  calculateDynamicMenuCost
} from './utils/tokenEngine';

const MODULE_LOADERS = import.meta.glob('./modules/**/*.{jsx,tsx,js,ts}');

function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\.(jsx|tsx|js|ts)$/, '')
    .replace(/\/index$/, '')
    .replace(/[-_\s]+/g, '');
}

function resolveModuleLoader(relPath, keywords = []) {
  const candidates = [
    `${relPath}.jsx`,
    `${relPath}.tsx`,
    `${relPath}.js`,
    `${relPath}.ts`,
    `${relPath}/index.jsx`,
    `${relPath}/index.tsx`,
    `${relPath}/index.js`,
    `${relPath}/index.ts`
  ];

  const entries = Object.entries(MODULE_LOADERS);

  // 1. Exact match
  for (const p of candidates) {
    if (MODULE_LOADERS[p]) return MODULE_LOADERS[p];
  }

  // 2. Case-insensitive match
  const candidateLowerSet = new Set(candidates.map((p) => p.toLowerCase()));
  for (const [key, loader] of entries) {
    if (candidateLowerSet.has(key.toLowerCase())) return loader;
  }

  // 3. Normalized match (mengabaikan -, _, spasi)
  const targetNorm = normalizeKey(relPath);
  for (const [key, loader] of entries) {
    if (normalizeKey(key) === targetNorm) return loader;
  }

  // 4. Match berdasarkan nama file terakhir
  const targetBasename = normalizeKey(relPath.split('/').pop());
  if (targetBasename) {
    const basenameMatches = entries.filter(
      ([key]) => normalizeKey(key.split('/').pop()) === targetBasename
    );
    if (basenameMatches.length >= 1) return basenameMatches[0][1];
  }

  // 5. Fallback keyword match untuk variasi nama file/folder di GitHub
  if (Array.isArray(keywords) && keywords.length > 0) {
    const kwNorms = keywords.map((k) => normalizeKey(k)).filter(Boolean);
    const scored = entries
      .map(([key, loader]) => {
        const kNorm = normalizeKey(key);
        const score = kwNorms.reduce((acc, kw) => (kNorm.includes(kw) ? acc + 1 : acc), 0);
        return { key, loader, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) return scored[0].loader;
  }

  return null;
}

class ModuleErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, errorMsg: error?.message || 'Gagal merender modul.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <ModulePlaceholder
          title={`${this.props.fallbackTitle || 'Modul'} (Error Render)`}
          icon="fa-triangle-exclamation"
          detail={this.state.errorMsg}
        />
      );
    }
    return this.props.children;
  }
}

function isChunkLoadError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('chunkloaderror')
  );
}

function safeLazy(relPath, fallbackTitle = 'Modul', keywords = []) {
  const loader = resolveModuleLoader(relPath, keywords);

  if (!loader) {
    return React.lazy(async () => ({
      default: () => (
        <ModulePlaceholder
          title={`${fallbackTitle} (Belum Ada File)`}
          icon="fa-triangle-exclamation"
          detail={`Path dicari: ${relPath}`}
        />
      )
    }));
  }

  return React.lazy(async () => {
    try {
      const mod = await loader();
      const Component =
        mod?.default ||
        Object.values(mod || {}).find((v) => typeof v === 'function') ||
        (() => <ModulePlaceholder title={fallbackTitle} icon="fa-triangle-exclamation" />);
      return { default: Component };
    } catch (err) {
      if (typeof window !== 'undefined' && isChunkLoadError(err)) {
        const reloadKey = `egenlap_chunk_reload_${normalizeKey(relPath)}`;
        if (!sessionStorage.getItem(reloadKey)) {
          sessionStorage.setItem(reloadKey, '1');
          window.location.reload();
          return { default: () => null };
        }
        sessionStorage.removeItem(reloadKey);
      }

      return {
        default: () => (
          <ModulePlaceholder
            title={fallbackTitle}
            icon="fa-triangle-exclamation"
            detail={err?.message || 'Gagal memuat modul.'}
          />
        )
      };
    }
  });
}

const AuthLandingView = safeLazy('./modules/auth/authView', 'Login', ['authview', 'login']);
const DashboardView = safeLazy('./modules/dashboard/dashboardView', 'Beranda', ['dashboardview', 'beranda']);
const EgenlapView = safeLazy('./modules/egenlap/EgenlapView', 'Auto Laporan AI', ['egenlapview', 'egenlap']);
const SettingsView = safeLazy('./modules/settings/settingsView', 'Pengaturan', ['settingsview', 'settings']);
const BuyTokenView = safeLazy('./modules/token/tokenView', 'Beli Token', ['tokenview', 'buytoken', 'token']);
const AdminView = safeLazy('./modules/admin/adminView', 'Super Admin', ['adminview', 'superadmin', 'admin']);
const AbsenOcrView = safeLazy('./modules/absen-ocr/absenOcrView', 'Generate Absen E-SDM', ['absenocr', 'ocr']);
const AbsenExcelView = safeLazy('./modules/absen-excel/absenExcelView', 'Generate Absen Manual', ['absenexcel', 'excelconverter']);
const DriveUploaderView = safeLazy('./modules/drive/driveUploaderView', 'Upload Laporan Harian', ['driveuploader', 'arsipdrive']);
const SkpDriveUploaderView = safeLazy('./modules/drive/SkpDriveUploaderView', 'Upload Laporan Tahunan', ['skpdriveuploader', 'skpdrive']);
const FasdikView = safeLazy('./modules/fasdik/FasdikView', 'Form Fasdik Excel', ['form fasdik', 'fasdik']);
const AbsenP2K2View = safeLazy('./modules/absen-p2k2/AbsenP2K2View', 'Absen P2K2 (AI)', ['absenp2k2', 'p2k2']);

const DEFAULT_MENU_CATALOG = [
  { key: 'egenlap', label: 'E-GenLap AI & SKP', unitLabel: '1 Laporan', mode: 'flat', cost: 1, unitSize: 1 },
  { key: 'absen-ocr', label: 'OCR Absen (Foto)', unitLabel: 'Foto', mode: 'per_unit', cost: 1, unitSize: 5 },
  { key: 'absen-excel', label: 'Excel Converter', unitLabel: '1 Export', mode: 'flat', cost: 1, unitSize: 1 },
  { key: 'generate-skp', label: 'Generate SKP', unitLabel: '1 Paket', mode: 'flat', cost: 3, unitSize: 1 },
  { key: 'fasdik', label: 'Form Fasdik Excel', unitLabel: 'File PDF/CSV', mode: 'per_unit', cost: 1, unitSize: 5 },
  { key: 'absen-p2k2', label: 'Absen P2K2 (AI)', unitLabel: 'Foto', mode: 'per_unit', cost: 1, unitSize: 3 },
  { key: 'skp-drive', label: 'SKP Drive (Folder/ZIP)', unitLabel: 'File', mode: 'per_unit', cost: 1, unitSize: 5 },
  { key: 'drive-uploader', label: 'Arsip G-Drive', unitLabel: 'File', mode: 'per_unit', cost: 1, unitSize: 3 }
];

function legacyCostFromPayment(key, payment = {}) {
  switch (key) {
    case 'egenlap':
      return { cost: Number(payment.costEgenlap ?? 1), unitSize: 1 };
    case 'absen-ocr':
      return { cost: Number(payment.costAbsenOcr ?? 1), unitSize: Number(payment.ocrBatchSize ?? 5) };
    case 'absen-excel':
      return { cost: Number(payment.costAbsenExcel ?? 1), unitSize: 1 };
    case 'generate-skp':
      return { cost: Number(payment.costGenerateSkp ?? 3), unitSize: 1 };
    case 'fasdik':
      return { cost: 1, unitSize: Number(payment.costFasdik ?? 5) };
    case 'absen-p2k2':
      return { cost: 1, unitSize: Number(payment.costAbsenP2k2 ?? 3) };
    case 'skp-drive':
      return { cost: 1, unitSize: Number(payment.filesPerTokenSkpDrive ?? 5) };
    case 'drive-uploader':
      return { cost: 1, unitSize: Number(payment.filesPerTokenDriveUploader ?? 3) };
    default:
      return { cost: 0, unitSize: 1 };
  }
}

export function useRealtimeMenuPricing() {
  const [paymentSettings, setPaymentSettings] = useState({});
  const [menuRegistry, setMenuRegistry] = useState({});
  const [remoteRules, setRemoteRules] = useState({});
  const [lastSyncedAt, setLastSyncedAt] = useState(0);

  useEffect(() => {
    const safeSubscribe = (path, setter) => {
      try {
        return onValue(
          ref(db, path),
          (snap) => {
            setter(snap.exists() ? snap.val() || {} : {});
            setLastSyncedAt(Date.now());
          },
          () => {}
        );
      } catch {
        return () => {};
      }
    };

    const unsubPay = safeSubscribe('settings/payment', setPaymentSettings);
    const unsubRegistry = safeSubscribe('settings/menuRegistry', setMenuRegistry);
    const unsubRules = safeSubscribe('settings/menuTokenRules', setRemoteRules);

    const handleLocalSyncEvent = (event) => {
      const detail = event?.detail;
      if (detail && typeof detail === 'object') {
        setRemoteRules((prev) => ({ ...prev, ...detail }));
        setLastSyncedAt(Date.now());
      }
    };

    window.addEventListener('egenlap:menu-rules-synced', handleLocalSyncEvent);

    return () => {
      unsubPay();
      unsubRegistry();
      unsubRules();
      window.removeEventListener('egenlap:menu-rules-synced', handleLocalSyncEvent);
    };
  }, []);

  const normalizedRules = useMemo(
    () => normalizeTokenRules(paymentSettings, remoteRules),
    [paymentSettings, remoteRules]
  );

  const menuCatalog = useMemo(() => {
    const map = new Map();
    DEFAULT_MENU_CATALOG.forEach((m) => map.set(m.key, { ...m }));

    Object.entries(menuRegistry || {}).forEach(([key, cfg]) => {
      const normKey = key === 'generate_skp' ? 'generate-skp' : key;
      const prev = map.get(normKey) || {
        key: normKey,
        label: cfg?.label || normKey,
        unitLabel: cfg?.unitLabel || '1 Akses',
        mode: cfg?.mode || 'flat',
        cost: 1,
        unitSize: 1
      };
      map.set(normKey, { ...prev, ...cfg, key: normKey });
    });

    Object.entries(remoteRules || {}).forEach(([key, rule]) => {
      const normKey = key === 'generate_skp' ? 'generate-skp' : key;
      if (!map.has(normKey)) {
        map.set(normKey, {
          key: normKey,
          label: rule?.label || normKey,
          unitLabel: rule?.unitLabel || '1 Akses',
          mode: rule?.mode || 'flat',
          cost: rule?.cost ?? 1,
          unitSize: rule?.unitSize ?? 1
        });
      }
    });

    return Array.from(map.values()).map((m) => {
      const legacy = legacyCostFromPayment(m.key, paymentSettings);
      const rule = normalizedRules[m.key] || remoteRules?.[m.key] || {};
      const mappedMode = rule.mode === 'per_n_files' ? 'per_unit' : (rule.mode || m.mode || 'flat');
      return {
        ...m,
        label: rule.label || m.label,
        mode: mappedMode,
        cost: rule.cost !== undefined ? Math.max(0, Number(rule.cost) || 0) : legacy.cost,
        unitSize: rule.unitSize !== undefined ? Math.max(1, Number(rule.unitSize) || 1) : legacy.unitSize,
        unitLabel: rule.unitLabel || m.unitLabel || '1 Akses',
        enabled: rule.enabled !== false
      };
    });
  }, [menuRegistry, remoteRules, paymentSettings, normalizedRules]);

  const getMenuTokenRule = useCallback(
    (menuKey) => {
      const normKey = menuKey === 'generate_skp' ? 'generate-skp' : menuKey;
      const found = menuCatalog.find((m) => m.key === normKey);
      if (found) return found;
      const legacy = legacyCostFromPayment(normKey, paymentSettings);
      return {
        key: normKey,
        label: normKey,
        mode: 'flat',
        cost: legacy.cost,
        unitSize: legacy.unitSize,
        unitLabel: '1 Akses',
        enabled: true
      };
    },
    [menuCatalog, paymentSettings]
  );

  const calculateMenuTokenCost = useCallback(
    (menuKey, units = 1) => {
      const calc = calculateDynamicMenuCost(menuKey, paymentSettings, remoteRules, units);
      return calc.cost;
    },
    [paymentSettings, remoteRules]
  );

  useEffect(() => {
    window.__EGENLAP_TOKEN_RULES__ = {
      paymentSettings,
      menuRegistry,
      remoteRules,
      normalizedRules,
      menuCatalog,
      getMenuTokenRule,
      calculateMenuTokenCost,
      lastSyncedAt
    };
  }, [paymentSettings, menuRegistry, remoteRules, normalizedRules, menuCatalog, getMenuTokenRule, calculateMenuTokenCost, lastSyncedAt]);

  return {
    paymentSettings,
    menuRegistry,
    remoteRules,
    normalizedRules,
    menuCatalog,
    getMenuTokenRule,
    calculateMenuTokenCost,
    lastSyncedAt
  };
}

function normalizeOwnerProfile(raw = {}, authUser = null) {
  const email = (authUser?.email || raw.email || '').trim().toLowerCase();
  const uid = authUser?.uid || raw.uid || raw.ownerUid || '';
  const isSuperAdminEmail = email === SUPER_ADMIN_EMAIL;
  const displayName =
    raw.nama || authUser?.displayName || (email ? email.split('@')[0] : 'User');

  const rawTokens = raw.tokens !== undefined ? raw.tokens : raw.token;
  const numericTokens = Number.isFinite(Number(rawTokens)) ? Math.max(0, Math.floor(Number(rawTokens))) : 0;

  return {
    ...raw,
    uid,
    email: authUser?.email || raw.email || '',
    nama: displayName,
    ownerUid: uid,
    ownerEmail: authUser?.email || raw.email || '',
    ownerName: displayName,
    tokens: numericTokens,
    token: numericTokens,
    role: isSuperAdminEmail ? 'admin' : raw.role || 'user'
  };
}

export default function App() {
  const [userProfile, setUserProfile] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [clockWITA, setClockWITA] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const {
    paymentSettings,
    menuRegistry,
    remoteRules,
    normalizedRules,
    menuCatalog,
    getMenuTokenRule,
    calculateMenuTokenCost,
    lastSyncedAt
  } = useRealtimeMenuPricing();

  const [toast, setToast] = useState(null);
  const [toastClosing, setToastClosing] = useState(false);
  const toastTimerRef = useRef(null);
  const toastCloseTimerRef = useRef(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (toastCloseTimerRef.current) clearTimeout(toastCloseTimerRef.current);
    setToastClosing(true);
    toastCloseTimerRef.current = setTimeout(() => {
      setToast(null);
      setToastClosing(false);
    }, 240);
  }, []);

  const showToast = useCallback((type, title, message, options = {}) => {
    const duration = options.duration || 5500;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (toastCloseTimerRef.current) clearTimeout(toastCloseTimerRef.current);
    setToastClosing(false);
    const id = Date.now() + Math.random();
    setToast({
      id,
      type: type || 'info',
      title: title || 'Info',
      message: message || '',
      duration,
      actionLabel: options.actionLabel || '',
      actionTab: options.actionTab || ''
    });
    toastTimerRef.current = setTimeout(() => {
      dismissToast();
    }, duration);
  }, [dismissToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (toastCloseTimerRef.current) clearTimeout(toastCloseTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let unsubscribeDB = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeDB) {
        unsubscribeDB();
        unsubscribeDB = null;
      }

      if (user) {
        const emailLower = (user.email || '').trim().toLowerCase();
        const isSuperAdminEmail = emailLower === SUPER_ADMIN_EMAIL;
        const userRef = ref(db, `users/${user.uid}`);

        unsubscribeDB = onValue(
          userRef,
          (snapshot) => {
            if (snapshot.exists()) {
              const data = snapshot.val() || {};
              const normalized = normalizeOwnerProfile(data, user);

              const needsOwnerPatch =
                data.ownerUid !== user.uid ||
                data.ownerEmail !== user.email ||
                (isSuperAdminEmail && data.role !== 'admin');

              if (needsOwnerPatch) {
                update(userRef, {
                  uid: user.uid,
                  email: user.email,
                  ownerUid: user.uid,
                  ownerEmail: user.email,
                  ownerName: normalized.nama,
                  ...(isSuperAdminEmail ? { role: 'admin' } : {})
                }).catch(() => {});
              }

              setUserProfile(normalized);
            } else {
              const newProfile = normalizeOwnerProfile(
                {
                  uid: user.uid,
                  email: user.email,
                  nama: user.displayName || user.email.split('@')[0],
                  nip: '-',
                  jabatanASN: 'PENATA LAYANAN OPERASIONAL',
                  jabatanPKH: 'KATIM KABKOT',
                  kabupaten: 'Tapin',
                  tokens: isSuperAdminEmail ? 999999 : 3,
                  role: isSuperAdminEmail ? 'admin' : 'user',
                  createdAt: new Date().toISOString()
                },
                user
              );
              set(ref(db, `users/${user.uid}`), newProfile).catch(() => {});
              setUserProfile(newProfile);
            }
          },
          () => {}
        );
      } else {
        const saved = localStorage.getItem('egenlap_user_profile');
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            setUserProfile(normalizeOwnerProfile(parsed, null));
          } catch {
            setUserProfile(null);
          }
        } else {
          setUserProfile(null);
        }
      }
    });

    return () => {
      if (unsubscribeDB) unsubscribeDB();
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const optionsTime = {
        timeZone: 'Asia/Makassar',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      };
      setClockWITA(
        new Intl.DateTimeFormat('id-ID', optionsTime).format(now).replace(/\./g, ':') + ' WITA'
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleLogout = async () => {
    try {
      await signOut(auth);
    } catch {}
    localStorage.removeItem('egenlap_user_profile');
    setMobileMenuOpen(false);
    setUserProfile(null);
  };

  const handleSelectTab = (tabId) => {
    setActiveTab(tabId);
    setMobileMenuOpen(false);
  };

  const fallbackSpinner = (
    <div className="min-h-[360px] w-full rounded-3xl bg-[#071324]/85 border border-sky-400/25 backdrop-blur-2xl flex flex-col items-center justify-center gap-3.5 text-sky-200 text-sm font-bold shadow-[0_24px_60px_rgba(2,132,199,0.18),inset_0_1px_0_rgba(255,255,255,0.12)]">
      <div className="relative h-14 w-14 rounded-2xl bg-gradient-to-br from-sky-400/25 via-cyan-400/15 to-blue-600/25 border border-sky-300/40 flex items-center justify-center shadow-[0_0_28px_rgba(56,189,248,0.32)]">
        <i className="fa-solid fa-wand-magic-sparkles text-xl text-cyan-300 animate-pulse" />
        <span className="absolute inset-0 rounded-2xl border border-sky-300/35 animate-ping opacity-25" />
      </div>
      <span className="tracking-[0.16em] uppercase text-xs text-sky-200/90">
        Memuat modul futuristik...
      </span>
    </div>
  );

  if (!userProfile) {
    return (
      <Suspense fallback={fallbackSpinner}>
        <ModuleErrorBoundary fallbackTitle="Login">
          <AuthLandingView
            onLoginSuccess={(profile) =>
              setUserProfile(normalizeOwnerProfile(profile, auth.currentUser))
            }
          />
        </ModuleErrorBoundary>
      </Suspense>
    );
  }

  const ownerIdentity = {
    uid: userProfile.uid || userProfile.ownerUid || '',
    email: userProfile.email || userProfile.ownerEmail || '',
    nama: userProfile.nama || userProfile.ownerName || 'User'
  };

  const isSuperAdmin =
    userProfile.role === 'admin' ||
    (userProfile.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
  const liveTokenCount = Number.isFinite(Number(userProfile.tokens))
    ? Number(userProfile.tokens)
    : 0;
  const hasToken = isSuperAdmin || liveTokenCount > 0;

  const premiumMenus = [
    'egenlap',
    'absen-ocr',
    'absen-excel',
    'fasdik',
    'absen-p2k2',
    'skp-drive'
  ];

  // Ikon Font Awesome 6 Free & Brand (100% tampil) + deskripsi singkat padat
  const menuList = [
    {
      id: 'dashboard',
      label: 'Beranda',
      desc: 'Ringkasan akun & akses cepat',
      icon: 'fa-compass'
    },
    {
      id: 'egenlap',
      label: 'E-GenLap AI & SKP',
      desc: 'Laporan RHK otomatis oleh AI',
      icon: 'fa-wand-magic-sparkles'
    },
    {
      id: 'absen-ocr',
      label: 'OCR Absen (Foto)',
      desc: 'Excel absen e-absensi ke e-SDM',
      icon: 'fa-expand'
    },
    {
      id: 'absen-excel',
      label: 'Excel Converter',
      desc: 'Absen manual + jam & TTD otomatis',
      icon: 'fa-table-cells'
    },
    {
      id: 'fasdik',
      label: 'Form Fasdik Excel',
      desc: 'Pisah form fasdik per bulan',
      icon: 'fa-file-excel'
    },
    {
      id: 'absen-p2k2',
      label: 'Absen P2K2 (AI)',
      desc: 'Absen dari foto screenshot nama',
      icon: 'fa-users-viewfinder'
    },
    {
      id: 'drive-uploader',
      label: 'Arsip G-Drive',
      desc: 'Upload laporan RHK ke Drive',
      icon: 'fa-brands fa-google-drive'
    },
    {
      id: 'skp-drive',
      label: 'SKP Drive (Folder/ZIP)',
      desc: 'Upload SKP tahunan 1x klik',
      icon: 'fa-folder-tree'
    },
    {
      id: 'token',
      label: 'Beli Token',
      desc: 'Top-up saldo token layanan AI',
      icon: 'fa-gem'
    },
    {
      id: 'settings',
      label: 'Pengaturan',
      desc: 'Profil, NIP & konfigurasi akun',
      icon: 'fa-sliders'
    }
  ];

  if (isSuperAdmin) {
    menuList.push({
      id: 'admin',
      label: 'Super Admin',
      desc: 'Kelola user, tarif & audit token',
      icon: 'fa-shield-halved'
    });
  }

  const loadingConfig =
    typeof isLoading === 'object' && isLoading !== null
      ? {
          active: Boolean(isLoading.active),
          text: isLoading.text || 'MEMPROSES DATA ENGINE...',
          progress: typeof isLoading.progress === 'number' ? isLoading.progress : null,
          stepLabel: isLoading.stepLabel || '',
          current: typeof isLoading.current === 'number' ? isLoading.current : null,
          total: typeof isLoading.total === 'number' ? isLoading.total : null
        }
      : {
          active: Boolean(isLoading),
          text: 'MEMPROSES DATA ENGINE...',
          progress: null,
          stepLabel: 'Menjalankan proses & sinkronisasi data...',
          current: null,
          total: null
        };

  const renderActiveRoute = () => {
    if (premiumMenus.includes(activeTab) && !hasToken) {
      return <TokenEmptyGate setActiveTab={handleSelectTab} />;
    }

    const activeMenuRule = getMenuTokenRule(activeTab);
    const commonProps = {
      userProfile,
      ownerIdentity,
      paymentSettings,
      menuRegistry,
      remoteRules,
      normalizedRules,
      menuCatalog,
      activeMenuRule,
      getMenuTokenRule,
      calculateMenuTokenCost,
      pricingSyncedAt: lastSyncedAt,
      onBuyToken: () => handleSelectTab('token'),
      setIsLoading,
      setActiveTab: handleSelectTab,
      showToast
    };

    const view = (() => {
      switch (activeTab) {
        case 'dashboard':
          return <DashboardView {...commonProps} />;
        case 'egenlap':
          return <EgenlapView {...commonProps} />;
        case 'absen-ocr':
          return <AbsenOcrView {...commonProps} />;
        case 'absen-excel':
          return <AbsenExcelView {...commonProps} />;
        case 'fasdik':
          return <FasdikView {...commonProps} />;
        case 'absen-p2k2':
          return <AbsenP2K2View {...commonProps} />;
        case 'drive-uploader':
          return <DriveUploaderView {...commonProps} />;
        case 'skp-drive':
          return <SkpDriveUploaderView {...commonProps} />;
        case 'token':
          return <BuyTokenView {...commonProps} />;
        case 'settings':
          return (
            <SettingsView
              {...commonProps}
              setUserProfile={(next) =>
                setUserProfile((prev) => normalizeOwnerProfile(next || prev, auth.currentUser))
              }
            />
          );
        case 'admin':
          return isSuperAdmin ? (
            <AdminView {...commonProps} />
          ) : (
            <ModulePlaceholder title="Akses Ditolak" icon="fa-lock" />
          );
        default: {
          const found = menuList.find((m) => m.id === activeTab);
          return <ModulePlaceholder title={found?.label || 'Modul'} icon={found?.icon || 'fa-cube'} />;
        }
      }
    })();

    const currentTitle = menuList.find((m) => m.id === activeTab)?.label || 'Modul';

    return (
      <Suspense fallback={fallbackSpinner}>
        <ModuleErrorBoundary key={activeTab} fallbackTitle={currentTitle}>
          {view}
        </ModuleErrorBoundary>
      </Suspense>
    );
  };

  const activeMenuObj = menuList.find((m) => m.id === activeTab);
  const activeMenuIconClass = String(activeMenuObj?.icon || 'fa-cube').startsWith('fa-brands ')
    ? activeMenuObj.icon
    : `fa-solid ${activeMenuObj?.icon || 'fa-cube'}`;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full justify-between">
      <div>
        {/* Brand Header */}
        <div className="h-[72px] flex items-center justify-between gap-3 px-2 mb-5 border-b border-sky-300/15">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative h-12 w-12 rounded-2xl bg-gradient-to-br from-cyan-300 via-sky-400 to-blue-700 flex items-center justify-center shadow-[0_12px_30px_rgba(14,165,233,0.48),inset_0_1px_1px_rgba(255,255,255,0.8)] border border-white/40 shrink-0">
              <i className="fa-solid fa-bolt-lightning text-slate-950 text-xl"></i>
              <span className="pointer-events-none absolute inset-x-1 top-0.5 h-1/2 rounded-t-xl bg-gradient-to-b from-white/45 to-transparent" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-black tracking-tight bg-gradient-to-r from-white via-sky-100 to-cyan-300 bg-clip-text text-transparent truncate">
                E-GenLap Suite
              </h1>
              <p className="text-[10px] text-sky-300/90 font-bold tracking-[0.2em] uppercase">
                Glossy Techno UI
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden h-9 w-9 rounded-xl bg-slate-900/90 border border-sky-400/30 text-sky-200 hover:text-white flex items-center justify-center transition-colors"
            aria-label="Tutup menu"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Navigation List dengan Ikon Besar & Deskripsi Singkat */}
        <nav className="space-y-2 px-0.5">
          {menuList.map((m) => {
            const iconClass = String(m.icon || '').startsWith('fa-brands ')
              ? m.icon
              : `fa-solid ${m.icon}`;
            const isLocked = premiumMenus.includes(m.id) && !hasToken;
            const isActive = activeTab === m.id;

            return (
              <button
                key={m.id}
                onClick={() => handleSelectTab(m.id)}
                className={`group w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all duration-300 relative overflow-hidden ${
                  isActive
                    ? 'bg-gradient-to-r from-sky-400/28 via-cyan-500/18 to-blue-600/25 text-white border border-sky-300/60 shadow-[0_12px_28px_rgba(14,165,233,0.28),inset_0_1px_0_rgba(255,255,255,0.3)]'
                    : 'text-slate-300 hover:text-white hover:bg-sky-400/[0.08] border border-transparent hover:border-sky-300/25'
                }`}
              >
                {isActive && (
                  <span className="absolute left-0 top-1/2 -translate-y-1/2 h-8 w-1.5 rounded-r-full bg-cyan-300 shadow-[0_0_14px_#67e8f9]" />
                )}
                <span
                  className={`relative h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition-all duration-300 ${
                    isActive
                      ? 'bg-gradient-to-br from-cyan-300 via-sky-400 to-blue-600 text-slate-950 shadow-[0_6px_18px_rgba(56,189,248,0.55),inset_0_1px_1px_rgba(255,255,255,0.65)] scale-[1.03]'
                      : 'bg-[#0b1c34]/95 border border-sky-400/25 text-sky-300 group-hover:text-cyan-200 group-hover:border-sky-300/50 group-hover:scale-[1.04]'
                  }`}
                >
                  <i className={`${iconClass} text-[15px]`}></i>
                </span>
                <div className="min-w-0 flex-1 text-left">
                  <div className="text-[13.5px] font-bold tracking-wide truncate leading-tight">
                    {m.label}
                  </div>
                  {m.desc && (
                    <div
                      className={`text-[10.5px] truncate leading-tight mt-0.5 ${
                        isActive ? 'text-sky-100/85' : 'text-slate-400 group-hover:text-slate-300'
                      }`}
                    >
                      {m.desc}
                    </div>
                  )}
                </div>
                {isLocked && (
                  <i className="fa-solid fa-lock text-xs text-rose-400 ml-1 shrink-0 opacity-90"></i>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Glossy Midnight Token Card */}
      <div className="relative overflow-hidden p-4 rounded-2xl bg-gradient-to-b from-[#0d223d]/90 to-[#061120]/95 backdrop-blur-2xl border border-sky-400/35 shadow-[0_16px_38px_rgba(2,132,199,0.2),inset_0_1px_0_rgba(255,255,255,0.2)] space-y-3 mt-5 shrink-0">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/[0.08] to-transparent" />
        <div className="flex justify-between items-center relative z-10">
          <span className="text-[11px] text-sky-200/75 font-semibold">Sisa Token AI</span>
          <span className="text-[9.5px] bg-sky-400/15 text-cyan-200 px-2.5 py-0.5 rounded-full font-black tracking-wider border border-sky-300/35 uppercase">
            {isSuperAdmin ? 'SUPER ADMIN' : 'USER'}
          </span>
        </div>
        <div className="text-2xl font-black bg-gradient-to-r from-white via-cyan-200 to-amber-300 bg-clip-text text-transparent relative z-10">
          {isSuperAdmin ? 'Unlimited ∞' : `${liveTokenCount} Token`}
        </div>
        <div className="text-[10px] text-slate-400 truncate font-mono border-t border-sky-400/15 pt-2.5 relative z-10" title={ownerIdentity.email}>
          <i className="fa-regular fa-circle-user mr-1.5 text-cyan-300"></i>
          <span className="text-slate-200">{ownerIdentity.email || ownerIdentity.nama}</span>
        </div>
        <button
          onClick={handleLogout}
          className="relative z-10 w-full py-2.5 bg-gradient-to-b from-rose-500/25 to-rose-950/60 hover:from-rose-500/40 text-rose-200 border border-rose-400/45 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
        >
          <i className="fa-solid fa-power-off"></i> Keluar Akun
        </button>
      </div>
    </div>
  );

  const mobileBottomMenus = menuList.slice(0, 4);

  return (
    <div className="flex flex-col md:flex-row h-dvh w-full overflow-hidden bg-[#030812] text-slate-100 font-sans relative selection:bg-cyan-400/30">
      <style>{`
        @keyframes toastFuturisticIn {
          0% { opacity: 0; transform: translate3d(28px, -10px, 0) scale(0.94); filter: blur(6px); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); filter: blur(0); }
        }
        @keyframes toastFuturisticOut {
          0% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); filter: blur(0); }
          100% { opacity: 0; transform: translate3d(24px, -8px, 0) scale(0.95); filter: blur(4px); }
        }
        @keyframes toastProgressShrink {
          0% { width: 100%; }
          100% { width: 0%; }
        }
        @keyframes glossySweep {
          0% { transform: translateX(-160%) skewX(-24deg); }
          100% { transform: translateX(320%) skewX(-24deg); }
        }
        .animate-toast-in { animation: toastFuturisticIn 0.34s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .animate-toast-out { animation: toastFuturisticOut 0.24s cubic-bezier(0.4, 0, 1, 1) forwards; }
        .animate-glossy-sweep { animation: glossySweep 3.2s ease-in-out infinite; }
        .pb-safe { padding-bottom: max(0.5rem, env(safe-area-inset-bottom)); }
        .custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(56, 189, 248, 0.22); border-radius: 9999px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(56, 189, 248, 0.42); }
      `}</style>

      {/* Midnight Blue Ambient Glows */}
      <div className="fixed -top-40 -left-32 w-[520px] h-[520px] bg-sky-500/15 rounded-full blur-[145px] pointer-events-none" />
      <div className="fixed top-1/3 -right-40 w-[480px] h-[480px] bg-cyan-400/12 rounded-full blur-[145px] pointer-events-none" />
      <div className="fixed -bottom-44 left-1/3 w-[540px] h-[540px] bg-blue-700/15 rounded-full blur-[160px] pointer-events-none" />

      {/* Toast Glossy Futuristik */}
      {toast && (
        <div
          key={toast.id}
          role="alert"
          className={`fixed top-4 right-4 left-4 sm:left-auto z-[9999] sm:w-[390px] rounded-2xl border backdrop-blur-2xl overflow-hidden ${
            toastClosing ? 'animate-toast-out' : 'animate-toast-in'
          } ${
            toast.type === 'success'
              ? 'bg-gradient-to-br from-[#071a1c]/95 via-[#092727]/90 to-[#040d18]/95 border-emerald-300/55 shadow-[0_20px_50px_rgba(16,185,129,0.28),inset_0_1px_1px_rgba(255,255,255,0.24)]'
              : toast.type === 'error'
                ? 'bg-gradient-to-br from-[#210b14]/95 via-[#2e101c]/90 to-[#080a14]/95 border-rose-300/55 shadow-[0_20px_50px_rgba(244,63,94,0.3),inset_0_1px_1px_rgba(255,255,255,0.24)]'
                : toast.type === 'warning'
                  ? 'bg-gradient-to-br from-[#211909]/95 via-[#2d210c]/90 to-[#070b14]/95 border-amber-300/55 shadow-[0_20px_50px_rgba(245,158,11,0.28),inset_0_1px_1px_rgba(255,255,255,0.24)]'
                  : 'bg-gradient-to-br from-[#071930]/95 via-[#0a2748]/90 to-[#040c18]/95 border-sky-300/55 shadow-[0_20px_50px_rgba(14,165,233,0.32),inset_0_1px_1px_rgba(255,255,255,0.24)]'
          }`}
        >
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="h-full w-1/3 bg-gradient-to-r from-transparent via-white/[0.12] to-transparent animate-glossy-sweep" />
          </div>

          <div className="relative z-10 px-4 py-3.5 flex items-center gap-3.5">
            <div
              className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 border shadow-[inset_0_1px_1px_rgba(255,255,255,0.35)] ${
                toast.type === 'success'
                  ? 'bg-emerald-400/20 border-emerald-300/45 text-emerald-200'
                  : toast.type === 'error'
                    ? 'bg-rose-400/20 border-rose-300/45 text-rose-200'
                    : toast.type === 'warning'
                      ? 'bg-amber-400/20 border-amber-300/45 text-amber-200'
                      : 'bg-sky-400/20 border-sky-300/45 text-cyan-200'
              }`}
            >
              <i
                className={`fa-solid ${
                  toast.type === 'success'
                    ? 'fa-circle-check'
                    : toast.type === 'error'
                      ? 'fa-circle-xmark'
                      : toast.type === 'warning'
                        ? 'fa-triangle-exclamation'
                        : 'fa-sparkles'
                } text-base`}
              />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-white truncate">
                  {toast.title}
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-md bg-white/10 border border-white/15 text-sky-100 shrink-0">
                  SYS
                </span>
              </div>
              <div className="text-[11.5px] text-slate-200/90 mt-0.5 leading-snug break-words">
                {toast.message}
              </div>
              {toast.actionLabel && toast.actionTab && (
                <button
                  type="button"
                  onClick={() => {
                    handleSelectTab(toast.actionTab);
                    dismissToast();
                  }}
                  className="mt-2.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-300 via-yellow-300 to-amber-400 hover:brightness-110 text-slate-950 text-[10px] font-black uppercase tracking-wider shadow-[0_6px_16px_rgba(245,158,11,0.35)] transition-all"
                >
                  <i className="fa-solid fa-gem mr-1" /> {toast.actionLabel}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={dismissToast}
              className="h-7 w-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-slate-300 hover:text-white flex items-center justify-center shrink-0 transition-colors"
              aria-label="Tutup notifikasi"
            >
              <i className="fa-solid fa-xmark text-xs" />
            </button>
          </div>

          <div className="h-[3px] w-full bg-slate-950/90">
            <div
              className={`h-full ${
                toast.type === 'success'
                  ? 'bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-300'
                  : toast.type === 'error'
                    ? 'bg-gradient-to-r from-rose-500 via-pink-400 to-amber-300'
                    : toast.type === 'warning'
                      ? 'bg-gradient-to-r from-amber-400 via-yellow-300 to-orange-400'
                      : 'bg-gradient-to-r from-sky-400 via-cyan-300 to-indigo-300'
              }`}
              style={{
                animation: `toastProgressShrink ${toast.duration}ms linear forwards`
              }}
            />
          </div>
        </div>
      )}

      {loadingConfig.active && (
        <LoadingSpinner
          text={loadingConfig.text}
          progress={loadingConfig.progress}
          stepLabel={loadingConfig.stepLabel}
          current={loadingConfig.current}
          total={loadingConfig.total}
          allowMinimize={true}
        />
      )}

      {/* Sidebar Desktop */}
      <aside className="hidden md:flex flex-col w-80 bg-gradient-to-b from-[#081528]/90 via-[#061020]/92 to-[#040a14]/96 backdrop-blur-2xl border-r border-sky-400/20 px-4 pb-4 shrink-0 overflow-y-auto custom-scrollbar relative z-20 shadow-[12px_0_40px_rgba(2,132,199,0.14)]">
        {renderSidebarContent()}
      </aside>

      {/* Sidebar Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[9995] md:hidden flex">
          <div
            className="fixed inset-0 bg-[#020711]/80 backdrop-blur-md"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex flex-col w-[300px] max-w-[86vw] h-full bg-gradient-to-b from-[#081528]/96 to-[#040a14]/98 backdrop-blur-2xl border-r border-sky-400/30 px-4 pb-4 overflow-y-auto custom-scrollbar shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col h-full overflow-hidden relative z-10 min-w-0">
        {/* Topbar Header */}
        <header className="h-[72px] bg-[#061121]/85 backdrop-blur-2xl border-b border-sky-400/20 px-4 md:px-6 flex items-center justify-between shrink-0 gap-3 shadow-[0_8px_30px_rgba(2,132,199,0.12),inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden h-10 w-10 rounded-xl bg-[#0b1d36] border border-sky-400/35 text-cyan-300 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
              aria-label="Buka menu navigasi"
            >
              <i className="fa-solid fa-bars-staggered text-sm"></i>
            </button>
            <div className="flex items-center gap-3 min-w-0">
              <span className="h-11 w-11 rounded-xl bg-gradient-to-br from-sky-400/25 to-blue-600/25 border border-sky-300/40 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
                <i className={`${activeMenuIconClass} text-cyan-300 text-base`}></i>
              </span>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base md:text-lg font-extrabold text-white tracking-wide truncate leading-tight">
                  {activeMenuObj?.label || 'E-GenLap Suite'}
                </h2>
                {activeMenuObj?.desc && (
                  <p className="text-[11px] text-sky-200/75 truncate leading-tight mt-0.5 hidden sm:block">
                    {activeMenuObj.desc}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectTab('token')}
              className="flex items-center gap-1.5 bg-gradient-to-b from-amber-400/25 to-amber-600/15 hover:from-amber-400/35 border border-amber-300/50 px-3 py-1.5 rounded-xl font-mono text-xs font-black text-amber-200 shadow-[0_6px_18px_rgba(245,158,11,0.2),inset_0_1px_0_rgba(255,255,255,0.25)] transition-all"
            >
              <i className="fa-solid fa-gem text-amber-300" />
              <span>{isSuperAdmin ? '∞' : `${liveTokenCount} Tkn`}</span>
            </button>
            <div className="hidden sm:flex items-center gap-1.5 bg-[#0a1a30]/90 border border-sky-400/30 px-3 py-1.5 rounded-xl font-mono text-xs font-bold text-cyan-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              <i className="fa-regular fa-clock text-[11px] text-sky-300"></i>
              <span>{clockWITA}</span>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 lg:p-8 pb-24 md:pb-8 custom-scrollbar">
          <div className="max-w-7xl mx-auto w-full">
            {renderActiveRoute()}
          </div>
        </main>

        {/* Mobile Bottom Navigation Bar */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#050e1c]/92 backdrop-blur-2xl border-t border-sky-400/25 px-2 pt-1.5 pb-safe flex items-center justify-around shadow-[0_-10px_30px_rgba(2,132,199,0.2)]">
          {mobileBottomMenus.map((m) => {
            const iconClass = String(m.icon || '').startsWith('fa-brands ')
              ? m.icon
              : `fa-solid ${m.icon}`;
            const active = activeTab === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectTab(m.id)}
                className={`flex flex-col items-center justify-center px-3 py-1.5 rounded-xl text-[10px] font-bold min-w-0 transition-all ${
                  active
                    ? 'text-cyan-200 bg-sky-400/20 border border-sky-300/40 shadow-[0_4px_14px_rgba(56,189,248,0.25)]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <i className={`${iconClass} text-base mb-0.5`}></i>
                <span className="truncate max-w-[64px]">{m.label.split(' ')[0]}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center px-3 py-1.5 rounded-xl text-[10px] font-bold text-amber-300 hover:bg-amber-400/10 transition-all"
          >
            <i className="fa-solid fa-layer-group text-base mb-0.5"></i>
            <span>Semua</span>
          </button>
        </nav>
      </div>
    </div>
  );
}

function ModulePlaceholder({ title, icon, detail = '' }) {
  const iconClass = String(icon || 'fa-cube').startsWith('fa-brands ')
    ? icon
    : `fa-solid ${icon || 'fa-cube'}`;

  return (
    <div className="max-w-2xl mx-auto bg-gradient-to-b from-[#0a1d36]/90 to-[#050f1e]/95 backdrop-blur-2xl p-8 md:p-10 rounded-3xl border border-sky-400/30 text-center shadow-[0_24px_60px_rgba(2,132,199,0.18),inset_0_1px_0_rgba(255,255,255,0.15)] mt-6">
      <div className="h-20 w-20 rounded-3xl bg-sky-400/15 border border-sky-300/35 flex items-center justify-center mx-auto mb-5 shadow-[0_10px_28px_rgba(56,189,248,0.22)]">
        <i className={`${iconClass} text-3xl text-cyan-300`}></i>
      </div>
      <h3 className="text-xl font-bold text-white mb-2">{title}</h3>
      <p className="text-xs sm:text-sm text-slate-300/85 max-w-md mx-auto leading-relaxed">
        Modul ini aktif atau sedang menunggu file komponennya di-upload ke repository.
      </p>
      {detail && (
        <p className="mt-4 text-[11px] font-mono text-amber-300 bg-[#030914]/90 border border-amber-400/25 rounded-xl px-4 py-2 inline-block break-all">
          {detail}
        </p>
      )}
    </div>
  );
}

function TokenEmptyGate({ setActiveTab }) {
  return (
    <div className="max-w-lg mx-auto bg-gradient-to-b from-[#0c1d36]/90 to-[#060f1d]/95 backdrop-blur-2xl p-8 md:p-10 rounded-3xl border border-rose-400/40 text-center mt-10 shadow-[0_25px_60px_rgba(244,63,94,0.2),inset_0_1px_0_rgba(255,255,255,0.15)]">
      <div className="h-20 w-20 rounded-2xl bg-rose-500/15 border border-rose-400/45 flex items-center justify-center mx-auto mb-6 relative shadow-[0_0_30px_rgba(244,63,94,0.22)]">
        <i className="fa-solid fa-gem text-4xl text-rose-300"></i>
        <i className="fa-solid fa-lock absolute -bottom-2 -right-2 text-base text-white bg-slate-900 rounded-full p-2 border border-rose-400/50"></i>
      </div>
      <h3 className="text-2xl font-black text-white mb-2.5 tracking-wide">AKSES DITOLAK</h3>
      <p className="text-sm text-slate-300 max-w-sm mx-auto mb-8 leading-relaxed">
        Maaf, Anda tidak memiliki sisa Token AI untuk mengakses fitur premium ini. Silakan melakukan Top-Up Token untuk melanjutkan.
      </p>
      <button
        onClick={() => setActiveTab('token')}
        className="w-full bg-gradient-to-b from-cyan-300 via-sky-400 to-blue-600 hover:brightness-110 py-3.5 rounded-xl font-black text-slate-950 shadow-[0_14px_32px_rgba(14,165,233,0.42),inset_0_1px_0_rgba(255,255,255,0.65)] uppercase tracking-widest text-xs transition-all hover:scale-[1.01]"
      >
        <i className="fa-solid fa-cart-shopping mr-2"></i> Beli Token Sekarang
      </button>
    </div>
  );
}