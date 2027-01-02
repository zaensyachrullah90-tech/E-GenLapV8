import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense } from 'react';
import { auth, db } from './config/firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { ref, set, update, onValue } from 'firebase/database';

import LoadingSpinner from './components/LoadingSpinner';
import { SUPER_ADMIN_EMAIL } from './utils/tokenEngine';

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
const EgenlapView = safeLazy('./modules/egenlap/EgenlapView', 'E-GenLap AI & SKP', ['egenlapview', 'egenlap']);
const SettingsView = safeLazy('./modules/settings/settingsView', 'Pengaturan', ['settingsview', 'settings']);
const BuyTokenView = safeLazy('./modules/token/tokenView', 'Beli Token', ['tokenview', 'buytoken', 'token']);
const AdminView = safeLazy('./modules/admin/adminView', 'Super Admin', ['adminview', 'superadmin', 'admin']);
const AbsenOcrView = safeLazy('./modules/absen-ocr/absenOcrView', 'OCR Absen (Foto)', ['absenocr', 'ocr']);
const AbsenExcelView = safeLazy('./modules/absen-excel/absenExcelView', 'Excel Converter', ['absenexcel', 'excelconverter']);
const DriveUploaderView = safeLazy('./modules/drive/driveUploaderView', 'Arsip G-Drive', ['driveuploader', 'arsipdrive']);
const SkpDriveUploaderView = safeLazy('./modules/drive/SkpDriveUploaderView', 'SKP Drive', ['skpdriveuploader', 'skpdrive']);
const FasdikView = safeLazy('./modules/fasdik/FasdikView', 'Form Fasdik Excel', ['fasdikview', 'fasdik']);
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
      return { cost: Number(payment.costAbsenOcr ?? 1), unitSize: 5 };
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

  const menuCatalog = useMemo(() => {
    const map = new Map();
    DEFAULT_MENU_CATALOG.forEach((m) => map.set(m.key, { ...m }));

    Object.entries(menuRegistry || {}).forEach(([key, cfg]) => {
      const prev = map.get(key) || {
        key,
        label: cfg?.label || key,
        unitLabel: cfg?.unitLabel || '1 Akses',
        mode: cfg?.mode || 'flat',
        cost: 1,
        unitSize: 1
      };
      map.set(key, { ...prev, ...cfg, key });
    });

    Object.entries(remoteRules || {}).forEach(([key, rule]) => {
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: rule?.label || key,
          unitLabel: rule?.unitLabel || '1 Akses',
          mode: rule?.mode || 'flat',
          cost: rule?.cost ?? 1,
          unitSize: rule?.unitSize ?? 1
        });
      }
    });

    return Array.from(map.values()).map((m) => {
      const legacy = legacyCostFromPayment(m.key, paymentSettings);
      const rule = remoteRules?.[m.key] || {};
      return {
        ...m,
        label: rule.label || m.label,
        mode: rule.mode || m.mode || 'flat',
        cost: rule.cost !== undefined ? Math.max(0, Number(rule.cost) || 0) : legacy.cost,
        unitSize: rule.unitSize !== undefined ? Math.max(1, Number(rule.unitSize) || 1) : legacy.unitSize,
        unitLabel: rule.unitLabel || m.unitLabel || '1 Akses'
      };
    });
  }, [menuRegistry, remoteRules, paymentSettings]);

  const getMenuTokenRule = useCallback(
    (menuKey) => {
      const found = menuCatalog.find((m) => m.key === menuKey);
      if (found) return found;
      const legacy = legacyCostFromPayment(menuKey, paymentSettings);
      return {
        key: menuKey,
        label: menuKey,
        mode: 'flat',
        cost: legacy.cost,
        unitSize: legacy.unitSize,
        unitLabel: '1 Akses'
      };
    },
    [menuCatalog, paymentSettings]
  );

  const calculateMenuTokenCost = useCallback(
    (menuKey, units = 1) => {
      const rule = getMenuTokenRule(menuKey);
      const safeUnits = Math.max(0, Number(units) || 0);
      if (safeUnits === 0) return 0;
      if (rule.mode === 'per_unit') {
        const size = Math.max(1, Number(rule.unitSize) || 1);
        return Math.ceil(safeUnits / size) * Math.max(0, Number(rule.cost) || 0);
      }
      return Math.max(0, Number(rule.cost) || 0);
    },
    [getMenuTokenRule]
  );

  useEffect(() => {
    window.__EGENLAP_TOKEN_RULES__ = {
      paymentSettings,
      menuRegistry,
      remoteRules,
      menuCatalog,
      getMenuTokenRule,
      calculateMenuTokenCost,
      lastSyncedAt
    };
  }, [paymentSettings, menuRegistry, remoteRules, menuCatalog, getMenuTokenRule, calculateMenuTokenCost, lastSyncedAt]);

  return {
    paymentSettings,
    menuRegistry,
    remoteRules,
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
  const numericTokens = Number.isFinite(Number(rawTokens)) ? Number(rawTokens) : 0;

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
    menuCatalog,
    getMenuTokenRule,
    calculateMenuTokenCost,
    lastSyncedAt
  } = useRealtimeMenuPricing();

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((type, title, message, options = {}) => {
    const duration = options.duration || 6000;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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
    toastTimerRef.current = setTimeout(() => setToast(null), duration);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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
    <div className="min-h-[320px] w-full rounded-3xl bg-slate-950/80 border border-sky-400/25 backdrop-blur-xl flex flex-col items-center justify-center gap-3 text-sky-300 text-sm font-bold shadow-[0_20px_50px_rgba(2,132,199,0.18)]">
      <div className="h-11 w-11 rounded-2xl bg-gradient-to-b from-sky-400/25 to-blue-600/20 border border-sky-300/40 flex items-center justify-center shadow-[0_0_24px_rgba(56,189,248,0.3)]">
        <i className="fa-solid fa-bolt-lightning text-lg text-amber-300 animate-pulse" />
      </div>
      <span>Memuat modul 3D...</span>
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

  const menuList = [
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

  if (isSuperAdmin) {
    menuList.push({ id: 'admin', label: 'Super Admin', icon: 'fa-user-shield' });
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
    <>
      <div>
        <div className="flex items-center justify-between gap-3 mb-7 px-2">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-br from-sky-300 via-cyan-400 to-blue-700 flex items-center justify-center shadow-[0_10px_28px_rgba(56,189,248,0.45),inset_0_1px_0_rgba(255,255,255,0.65)] border border-white/30">
              <i className="fa-solid fa-bolt text-slate-950 text-xl fa-3d-icon"></i>
            </div>
            <div>
              <h1 className="text-xl font-black bg-gradient-to-r from-white via-sky-200 to-emerald-200 bg-clip-text text-transparent">
                E-GenLap Suite
              </h1>
              <p className="text-[10px] text-sky-300 font-bold tracking-widest">
                3D GLASS SYSTEM
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden h-9 w-9 rounded-xl bg-slate-900/90 border border-white/15 text-slate-300 flex items-center justify-center"
            aria-label="Tutup menu"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <nav className="space-y-1.5">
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
                className={`group w-full flex items-center gap-3.5 px-4 py-3 rounded-2xl font-bold text-sm transition-all duration-300 relative overflow-hidden ${
                  isActive
                    ? 'bg-gradient-to-r from-sky-400/30 via-cyan-500/20 to-blue-600/30 text-white border border-sky-300/60 shadow-[0_10px_26px_rgba(14,165,233,0.28),inset_0_1px_0_rgba(255,255,255,0.28)] translate-x-0.5'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10'
                }`}
              >
                <span
                  className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                    isActive
                      ? 'bg-gradient-to-b from-sky-300 to-blue-600 text-slate-950 shadow-[0_4px_12px_rgba(56,189,248,0.5)]'
                      : 'bg-slate-900/80 border border-white/10 text-slate-400 group-hover:text-sky-300'
                  }`}
                >
                  <i className={`${iconClass} text-sm fa-3d-icon`}></i>
                </span>
                <span className="truncate flex-1 text-left">{m.label}</span>
                {isLocked && (
                  <i className="fa-solid fa-lock text-[10px] text-rose-400 ml-auto opacity-80"></i>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="glossy-blue-card p-4 rounded-2xl bg-gradient-to-b from-slate-900/85 to-slate-950/95 backdrop-blur-xl border border-sky-400/35 shadow-[0_14px_34px_rgba(2,132,199,0.2),inset_0_1px_0_rgba(255,255,255,0.18)] space-y-3 mt-4 shrink-0">
        <div className="flex justify-between items-center">
          <span className="text-xs text-slate-400 font-medium">Sisa Token AI</span>
          <span className="text-[10px] bg-sky-400/20 text-sky-200 px-2.5 py-0.5 rounded-full font-black border border-sky-300/40">
            {isSuperAdmin ? 'SUPER ADMIN' : 'USER'}
          </span>
        </div>
        <div className="text-2xl font-black bg-gradient-to-r from-sky-300 via-cyan-200 to-amber-300 bg-clip-text text-transparent">
          {isSuperAdmin ? 'Unlimited ♾️' : `${liveTokenCount} Token`}
        </div>
        <div className="text-[10px] text-slate-400 truncate font-mono" title={ownerIdentity.email}>
          Owner: <span className="text-slate-200">{ownerIdentity.email || ownerIdentity.nama}</span>
        </div>
        <button
          onClick={handleLogout}
          className="w-full py-2.5 bg-gradient-to-b from-rose-500/25 to-rose-950/50 hover:from-rose-500/40 text-rose-200 border border-rose-400/45 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
        >
          <i className="fa-solid fa-power-off"></i> Keluar Akun
        </button>
      </div>
    </>
  );

  const mobileBottomMenus = menuList.slice(0, 5);

  return (
    <div className="flex flex-col md:flex-row min-h-dvh w-full overflow-x-hidden bg-[#030712] text-slate-100 font-sans relative">
      {/* 3D Glossy Ambient Background */}
      <div className="fixed -top-32 -left-24 w-[480px] h-[480px] bg-sky-500/15 rounded-full blur-[130px] pointer-events-none" />
      <div className="fixed -bottom-32 -right-24 w-[520px] h-[520px] bg-amber-400/10 rounded-full blur-[140px] pointer-events-none" />

      {/* Toast 3D Digital Modern */}
      {toast && (
        <div
          key={toast.id}
          className={`fixed top-5 right-5 z-[9999] max-w-sm w-[92vw] rounded-2xl border backdrop-blur-2xl overflow-hidden transition-all duration-300 ${
            toast.type === 'success'
              ? 'bg-gradient-to-br from-slate-950/95 via-emerald-950/80 to-slate-950/95 border-emerald-400/70 text-emerald-50 shadow-[0_18px_45px_rgba(16,185,129,0.32),inset_0_1px_0_rgba(255,255,255,0.18)]'
              : toast.type === 'error'
                ? 'bg-gradient-to-br from-slate-950/95 via-rose-950/80 to-slate-950/95 border-rose-400/70 text-rose-50 shadow-[0_18px_45px_rgba(244,63,94,0.35),inset_0_1px_0_rgba(255,255,255,0.18)]'
                : toast.type === 'warning'
                  ? 'bg-gradient-to-br from-slate-950/95 via-amber-950/80 to-slate-950/95 border-amber-400/70 text-amber-50 shadow-[0_18px_45px_rgba(245,158,11,0.35),inset_0_1px_0_rgba(255,255,255,0.18)]'
                  : 'bg-gradient-to-br from-slate-950/95 via-sky-950/80 to-slate-950/95 border-sky-400/70 text-sky-50 shadow-[0_18px_45px_rgba(14,165,233,0.35),inset_0_1px_0_rgba(255,255,255,0.18)]'
          }`}
        >
          <div className="p-4 flex items-start gap-3">
            <div className="h-9 w-9 rounded-xl bg-slate-900/90 border border-white/15 flex items-center justify-center shrink-0 mt-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
              <i
                className={`fa-solid ${
                  toast.type === 'success'
                    ? 'fa-circle-check text-emerald-400'
                    : toast.type === 'error'
                      ? 'fa-circle-xmark text-rose-400'
                      : toast.type === 'warning'
                        ? 'fa-triangle-exclamation text-amber-400'
                        : 'fa-bolt text-sky-400'
                } text-lg`}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-black uppercase tracking-wider flex items-center gap-2">
                <span className="truncate">{toast.title}</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 font-mono text-white/80 shrink-0">3D</span>
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">{toast.message}</div>
              {toast.actionLabel && toast.actionTab && (
                <button
                  type="button"
                  onClick={() => {
                    handleSelectTab(toast.actionTab);
                    setToast(null);
                  }}
                  className="mt-2.5 px-3 py-1.5 rounded-xl bg-gradient-to-b from-amber-300 to-amber-500 hover:brightness-105 text-slate-950 text-[10px] font-black uppercase tracking-wider shadow-[0_6px_16px_rgba(245,158,11,0.4)]"
                >
                  <i className="fa-solid fa-coins mr-1" /> {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-white"
              aria-label="Tutup notifikasi"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
          <div className="h-1 w-full bg-slate-950/90">
            <div
              className={`h-full transition-all ease-linear ${
                toast.type === 'success'
                  ? 'bg-emerald-400'
                  : toast.type === 'error'
                    ? 'bg-rose-400'
                    : toast.type === 'warning'
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
              }`}
              style={{ width: '100%', transitionDuration: `${toast.duration}ms` }}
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

      {/* Sidebar Desktop 3D Glass */}
      <aside className="hidden md:flex flex-col w-72 glossy-blue-card bg-gradient-to-b from-slate-900/80 via-slate-950/85 to-slate-950/95 backdrop-blur-2xl border-r border-sky-400/25 p-5 shrink-0 justify-between overflow-y-auto custom-scrollbar relative z-20 shadow-[12px_0_40px_rgba(2,132,199,0.12)]">
        {renderSidebarContent()}
      </aside>

      {/* Sidebar Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[9995] md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-md"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex flex-col w-72 max-w-[85vw] h-full glossy-blue-card bg-gradient-to-b from-slate-900/95 to-slate-950/95 backdrop-blur-2xl border-r border-sky-400/35 p-5 justify-between overflow-y-auto custom-scrollbar">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      <div className="flex-grow flex flex-col min-h-dvh overflow-hidden relative z-10">
        <header className="h-16 glossy-blue-card bg-slate-950/75 backdrop-blur-2xl border-b border-sky-400/25 px-4 md:px-6 flex items-center justify-between shrink-0 gap-3 shadow-[0_8px_30px_rgba(2,132,199,0.1),inset_0_1px_0_rgba(255,255,255,0.08)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden h-10 w-10 rounded-xl bg-slate-900/90 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
              aria-label="Buka menu navigasi"
            >
              <i className="fa-solid fa-bars text-base"></i>
            </button>
            <h2 className="text-base md:text-lg font-extrabold text-white capitalize flex items-center gap-2.5 truncate">
              <span className="h-8 w-8 rounded-xl bg-sky-400/15 border border-sky-300/35 flex items-center justify-center shrink-0">
                <i className={`${activeMenuIconClass} text-sky-300 text-sm`}></i>
              </span>
              <span className="truncate">{activeMenuObj?.label || 'E-GenLap Suite'}</span>
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectTab('token')}
              className="bg-gradient-to-b from-amber-400/25 to-amber-600/15 hover:from-amber-400/35 border border-amber-300/50 px-3 py-1.5 rounded-xl font-mono text-xs font-black text-amber-200 shadow-[0_6px_18px_rgba(245,158,11,0.2),inset_0_1px_0_rgba(255,255,255,0.25)] transition-all"
            >
              <i className="fa-solid fa-coins mr-1" />
              {isSuperAdmin ? '∞' : `${liveTokenCount} Tkn`}
            </button>
            <div className="hidden sm:block bg-slate-900/80 border border-sky-400/35 px-3 py-1.5 rounded-xl font-mono text-xs font-bold text-sky-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
              {clockWITA}
            </div>
          </div>
        </header>

        <main className="flex-grow overflow-y-auto p-4 md:p-8 pb-24 md:pb-8 custom-scrollbar">
          {renderActiveRoute()}
        </main>

        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-slate-950/90 backdrop-blur-2xl border-t border-sky-400/30 px-2 flex items-center justify-around shadow-[0_-10px_30px_rgba(2,132,199,0.2)]">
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
                className={`flex flex-col items-center justify-center px-2 py-1 rounded-xl text-[10px] font-bold min-w-0 transition-all ${
                  active
                    ? 'text-sky-200 bg-sky-400/20 border border-sky-300/40 shadow-[0_4px_14px_rgba(56,189,248,0.25)]'
                    : 'text-slate-400'
                }`}
              >
                <i className={`${iconClass} text-sm mb-0.5`}></i>
                <span className="truncate max-w-[64px]">{m.label.split(' ')[0]}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center px-2 py-1 rounded-xl text-[10px] font-bold text-amber-300"
          >
            <i className="fa-solid fa-grid-2 text-sm mb-0.5"></i>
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
    <div className="max-w-4xl mx-auto glossy-blue-card bg-gradient-to-b from-slate-900/85 to-slate-950/95 backdrop-blur-2xl p-8 rounded-3xl border border-sky-400/35 text-center shadow-[0_20px_50px_rgba(2,132,199,0.2),inset_0_1px_0_rgba(255,255,255,0.16)]">
      <div className="h-20 w-20 rounded-3xl bg-sky-400/15 border border-sky-300/35 flex items-center justify-center mx-auto mb-4 shadow-[0_10px_25px_rgba(56,189,248,0.22)]">
        <i className={`${iconClass} text-4xl text-sky-300 fa-3d-icon`}></i>
      </div>
      <h3 className="text-xl font-bold text-white mb-2">{title}</h3>
      <p className="text-xs text-slate-400 max-w-md mx-auto">
        Modul ini aktif atau sedang menunggu file komponennya di-upload ke repository.
      </p>
      {detail && (
        <p className="mt-3 text-[11px] font-mono text-amber-300/90 bg-slate-950/80 border border-amber-400/25 rounded-xl px-3 py-2 inline-block">
          {detail}
        </p>
      )}
    </div>
  );
}

function TokenEmptyGate({ setActiveTab }) {
  return (
    <div className="max-w-xl mx-auto glossy-blue-card bg-gradient-to-b from-slate-900/85 to-slate-950/95 backdrop-blur-2xl p-10 rounded-3xl border border-rose-400/45 text-center mt-10 shadow-[0_25px_60px_rgba(244,63,94,0.2),inset_0_1px_0_rgba(255,255,255,0.16)]">
      <div className="h-24 w-24 rounded-full bg-rose-500/15 border-2 border-rose-400/50 flex items-center justify-center mx-auto mb-6 relative shadow-[0_0_30px_rgba(244,63,94,0.25)]">
        <i className="fa-solid fa-coins text-5xl text-rose-400 fa-3d-icon"></i>
        <i className="fa-solid fa-lock absolute -bottom-2 -right-2 text-2xl text-slate-200 bg-slate-900 rounded-full p-2 border border-rose-400/50"></i>
      </div>
      <h3 className="text-2xl font-black text-white mb-3 tracking-wide">AKSES DITOLAK</h3>
      <p className="text-sm text-slate-300 max-w-sm mx-auto mb-8 leading-relaxed">
        Maaf, Anda tidak memiliki sisa Token AI untuk mengakses fitur premium ini. Silakan melakukan Top-Up Token untuk melanjutkan.
      </p>
      <button
        onClick={() => setActiveTab('token')}
        className="w-full btn-3d-blue bg-gradient-to-b from-sky-300 via-cyan-400 to-blue-600 py-4 rounded-xl font-black text-slate-950 shadow-[0_14px_32px_rgba(14,165,233,0.45),inset_0_1px_0_rgba(255,255,255,0.65)] uppercase tracking-widest text-sm transition-transform hover:scale-[1.02]"
      >
        <i className="fa-solid fa-cart-shopping mr-2"></i> Beli Token Sekarang
      </button>
    </div>
  );
}