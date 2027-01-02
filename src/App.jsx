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

  // Calm Tech Frosted Loading Fallback
  const fallbackSpinner = (
    <div className="min-h-[380px] w-full rounded-[28px] bg-[#142029]/45 border border-[#b4d2d8]/15 backdrop-blur-2xl flex flex-col items-center justify-center gap-4 text-[#a8c8dc] shadow-[0_24px_60px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.08)]">
      <div className="relative h-14 w-14 rounded-2xl bg-gradient-to-br from-[#a3b899]/25 to-[#8abeb7]/20 border border-[#a3b899]/40 flex items-center justify-center shadow-[0_0_28px_rgba(163,184,153,0.18)]">
        <i className="fa-solid fa-leaf text-xl text-[#c5dec0] animate-pulse" />
      </div>
      <span className="text-xs font-medium tracking-[0.18em] uppercase text-[#c8dce2]/80">
        Menyiapkan ruang kerja...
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
    <div className="flex flex-col h-full justify-between">
      <div>
        {/* Brand Header Simetris (h-[72px]) */}
        <div className="h-[72px] flex items-center justify-between gap-3 px-2 mb-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-[#a3b899] via-[#8abeb7] to-[#a8c8dc] flex items-center justify-center shadow-[0_6px_20px_rgba(138,190,183,0.28),inset_0_1px_1px_rgba(255,255,255,0.65)] shrink-0">
              <i className="fa-solid fa-bolt text-[#102027] text-base"></i>
            </div>
            <div className="min-w-0">
              <h1 className="text-[17px] font-bold tracking-tight text-[#eef4f6] truncate">
                E-GenLap Suite
              </h1>
              <p className="text-[10px] text-[#a3b899] font-medium tracking-[0.16em] uppercase">
                Calm Glass System
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden h-8 w-8 rounded-xl bg-white/[0.06] border border-white/[0.1] text-[#b4c8d0] hover:text-white flex items-center justify-center transition-colors"
            aria-label="Tutup menu"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Navigation List — Breathable & Anti-Fatigue */}
        <nav className="space-y-1.5 px-0.5">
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
                className={`group w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-[13.5px] font-medium transition-all duration-300 relative ${
                  isActive
                    ? 'bg-gradient-to-r from-[#a3b899]/22 via-[#8abeb7]/14 to-[#a8c8dc]/12 text-[#f2f7f5] border border-[#a3b899]/35 shadow-[0_8px_24px_rgba(0,0,0,0.16),inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'text-[#9eb4bc] hover:text-[#e8f0f2] hover:bg-white/[0.045] border border-transparent'
                }`}
              >
                <span
                  className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 transition-all duration-300 ${
                    isActive
                      ? 'bg-[#a3b899] text-[#102027] shadow-[0_4px_14px_rgba(163,184,153,0.35)]'
                      : 'bg-white/[0.04] border border-white/[0.06] text-[#8da5ae] group-hover:text-[#b8d4cf] group-hover:bg-white/[0.08]'
                  }`}
                >
                  <i className={`${iconClass} text-xs`}></i>
                </span>
                <span className="truncate flex-1 text-left tracking-[0.01em]">{m.label}</span>
                {isLocked && (
                  <i className="fa-solid fa-lock text-[10px] text-[#d4a3a3] ml-auto opacity-85"></i>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bento Glass Token & Profile Card */}
      <div className="p-4 rounded-[22px] bg-gradient-to-b from-white/[0.06] to-white/[0.02] backdrop-blur-xl border border-[#b4d2d8]/15 shadow-[0_12px_32px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.12)] space-y-3.5 mt-6 shrink-0">
        <div className="flex justify-between items-center">
          <span className="text-[11px] text-[#9eb4bc] font-medium">Sisa Token AI</span>
          <span className="text-[9.5px] bg-[#a3b899]/18 text-[#c9dec4] px-2.5 py-0.5 rounded-full font-semibold tracking-wider border border-[#a3b899]/30 uppercase">
            {isSuperAdmin ? 'Super Admin' : 'User'}
          </span>
        </div>
        <div className="text-[22px] font-bold tracking-tight bg-gradient-to-r from-[#eef5f0] via-[#b8d8d0] to-[#a8c8dc] bg-clip-text text-transparent">
          {isSuperAdmin ? 'Unlimited ∞' : `${liveTokenCount} Token`}
        </div>
        <div className="text-[11px] text-[#8fa5ad] truncate font-mono border-t border-white/[0.07] pt-2.5" title={ownerIdentity.email}>
          <i className="fa-regular fa-user mr-1.5 text-[#8abeb7]"></i>
          <span className="text-[#dce7ea]">{ownerIdentity.email || ownerIdentity.nama}</span>
        </div>
        <button
          onClick={handleLogout}
          className="w-full py-2.5 bg-[#c98b8b]/12 hover:bg-[#c98b8b]/22 text-[#eccaca] border border-[#c98b8b]/30 rounded-xl font-medium text-xs transition-all flex items-center justify-center gap-2"
        >
          <i className="fa-solid fa-arrow-right-from-bracket text-[11px]"></i> Keluar Akun
        </button>
      </div>
    </div>
  );

  const mobileBottomMenus = menuList.slice(0, 4);

  return (
    <div className="flex flex-col lg:flex-row h-dvh w-full overflow-hidden bg-[#0e171e] text-[#e6eef0] font-sans relative selection:bg-[#a3b899]/30">
      {/* Custom Calm Tech Animations & Scrollbar */}
      <style>{`
        @keyframes calmToastIn {
          0% { opacity: 0; transform: translateY(-10px) scale(0.97); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes calmToastProgress {
          0% { width: 100%; }
          100% { width: 0%; }
        }
        .animate-calm-toast {
          animation: calmToastIn 0.35s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .pb-safe {
          padding-bottom: max(0.65rem, env(safe-area-inset-bottom));
        }
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(168, 200, 220, 0.16);
          border-radius: 9999px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(163, 184, 153, 0.32);
        }
      `}</style>

      {/* Soothing Ambient Glows (Sage, Seafoam, Warm Glow & Powder Blue) */}
      <div className="fixed -top-40 -left-32 w-[520px] h-[520px] bg-[#a3b899]/12 rounded-full blur-[140px] pointer-events-none" />
      <div className="fixed top-1/3 -right-40 w-[480px] h-[480px] bg-[#a8c8dc]/12 rounded-full blur-[140px] pointer-events-none" />
      <div className="fixed -bottom-44 left-1/3 w-[520px] h-[520px] bg-[#d8c4a6]/8 rounded-full blur-[150px] pointer-events-none" />

      {/* Toast Calm Glassmorphism */}
      {toast && (
        <div
          key={toast.id}
          className={`fixed top-5 right-5 left-5 sm:left-auto z-[9999] sm:w-[375px] rounded-[20px] border backdrop-blur-2xl overflow-hidden animate-calm-toast ${
            toast.type === 'success'
              ? 'bg-[#14221d]/88 border-[#a3b899]/45 shadow-[0_18px_45px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.16)]'
              : toast.type === 'error'
                ? 'bg-[#26181a]/88 border-[#d49696]/45 shadow-[0_18px_45px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.16)]'
                : toast.type === 'warning'
                  ? 'bg-[#252117]/88 border-[#d4c094]/45 shadow-[0_18px_45px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.16)]'
                  : 'bg-[#142029]/88 border-[#a8c8dc]/45 shadow-[0_18px_45px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.16)]'
          }`}
        >
          <div className="p-4 flex items-start gap-3.5">
            <div
              className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 border ${
                toast.type === 'success'
                  ? 'bg-[#a3b899]/20 border-[#a3b899]/35 text-[#c5dec0]'
                  : toast.type === 'error'
                    ? 'bg-[#d49696]/20 border-[#d49696]/35 text-[#eccaca]'
                    : toast.type === 'warning'
                      ? 'bg-[#d4c094]/20 border-[#d4c094]/35 text-[#f0e3c2]'
                      : 'bg-[#a8c8dc]/20 border-[#a8c8dc]/35 text-[#cde2ef]'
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
                } text-sm`}
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#f2f6f7] flex items-center gap-2">
                <span className="truncate">{toast.title}</span>
              </div>
              <div className="text-[12px] text-[#bfd0d6] mt-1 leading-relaxed break-words">
                {toast.message}
              </div>
              {toast.actionLabel && toast.actionTab && (
                <button
                  type="button"
                  onClick={() => {
                    handleSelectTab(toast.actionTab);
                    setToast(null);
                  }}
                  className="mt-3 px-3.5 py-1.5 rounded-xl bg-[#a3b899] hover:bg-[#b2c7a8] text-[#102027] text-[11px] font-semibold tracking-wide transition-colors"
                >
                  <i className="fa-solid fa-coins mr-1.5" /> {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[#8fa5ad] hover:text-white transition-colors p-1"
              aria-label="Tutup notifikasi"
            >
              <i className="fa-solid fa-xmark text-sm" />
            </button>
          </div>
          <div className="h-[3px] w-full bg-white/[0.06]">
            <div
              className={`h-full ${
                toast.type === 'success'
                  ? 'bg-[#a3b899]'
                  : toast.type === 'error'
                    ? 'bg-[#d49696]'
                    : toast.type === 'warning'
                      ? 'bg-[#d4c094]'
                      : 'bg-[#a8c8dc]'
              }`}
              style={{
                animation: `calmToastProgress ${toast.duration}ms linear forwards`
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

      {/* Sidebar Desktop — Soft Frosted Glass */}
      <aside className="hidden lg:flex flex-col w-[276px] bg-[#131e26]/55 backdrop-blur-2xl border-r border-white/[0.07] px-5 pb-5 shrink-0 overflow-y-auto custom-scrollbar relative z-20">
        {renderSidebarContent()}
      </aside>

      {/* Sidebar Mobile / Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[9995] lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#080f14]/70 backdrop-blur-md"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex flex-col w-[285px] max-w-[85vw] h-full bg-[#131e26]/92 backdrop-blur-2xl border-r border-white/[0.1] px-5 pb-5 overflow-y-auto custom-scrollbar shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col h-full overflow-hidden relative z-10 min-w-0">
        {/* Topbar Header Simetris (h-[72px]) */}
        <header className="h-[72px] bg-[#131e26]/50 backdrop-blur-2xl border-b border-white/[0.07] px-4 sm:px-6 lg:px-8 flex items-center justify-between shrink-0 gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-10 w-10 rounded-xl bg-white/[0.05] border border-white/[0.1] text-[#b8d4cf] flex items-center justify-center shrink-0 hover:bg-white/[0.09] transition-colors"
              aria-label="Buka menu navigasi"
            >
              <i className="fa-solid fa-bars text-sm"></i>
            </button>
            <div className="flex items-center gap-3 min-w-0">
              <span className="h-9 w-9 rounded-xl bg-[#a3b899]/16 border border-[#a3b899]/30 flex items-center justify-center shrink-0">
                <i className={`${activeMenuIconClass} text-[#c5dec0] text-sm`}></i>
              </span>
              <h2 className="text-[15px] sm:text-lg font-semibold text-[#eef4f6] tracking-tight truncate">
                {activeMenuObj?.label || 'E-GenLap Suite'}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectTab('token')}
              className="flex items-center gap-1.5 bg-[#d8c4a6]/14 hover:bg-[#d8c4a6]/22 border border-[#d8c4a6]/35 px-3.5 py-2 rounded-xl font-mono text-xs font-semibold text-[#efe3ce] transition-all"
            >
              <i className="fa-solid fa-coins text-[#e5cfa8]" />
              <span>{isSuperAdmin ? '∞' : `${liveTokenCount} Tkn`}</span>
            </button>
            <div className="hidden sm:flex items-center gap-2 bg-white/[0.04] border border-white/[0.08] px-3.5 py-2 rounded-xl font-mono text-xs font-medium text-[#b8d4e0]">
              <i className="fa-regular fa-clock text-[11px] text-[#8abeb7]"></i>
              <span>{clockWITA}</span>
            </div>
          </div>
        </header>

        {/* Breathable Main Workspace (Bento-ready container) */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 lg:p-8 pb-28 lg:pb-10 custom-scrollbar">
          <div className="max-w-7xl mx-auto w-full">
            {renderActiveRoute()}
          </div>
        </main>

        {/* Mobile / Tablet Floating Glass Bottom Navigation */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#121c23]/88 backdrop-blur-2xl border-t border-white/[0.09] px-3 pt-2 pb-safe flex items-center justify-around">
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
                className={`flex flex-col items-center justify-center px-3 py-1.5 rounded-2xl text-[10px] font-medium min-w-0 transition-all ${
                  active
                    ? 'text-[#e5f1ea] bg-[#a3b899]/22 border border-[#a3b899]/35'
                    : 'text-[#8ea5ad] hover:text-[#dce7ea]'
                }`}
              >
                <i className={`${iconClass} text-sm mb-1`}></i>
                <span className="truncate max-w-[64px]">{m.label.split(' ')[0]}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center px-3 py-1.5 rounded-2xl text-[10px] font-medium text-[#d8c4a6] hover:bg-white/[0.05] transition-all"
          >
            <i className="fa-solid fa-table-cells-large text-sm mb-1"></i>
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
    <div className="max-w-2xl mx-auto bg-white/[0.04] backdrop-blur-2xl p-8 sm:p-10 rounded-[28px] border border-white/[0.09] text-center shadow-[0_20px_50px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.08)] mt-6">
      <div className="h-20 w-20 rounded-[22px] bg-[#a3b899]/14 border border-[#a3b899]/28 flex items-center justify-center mx-auto mb-5">
        <i className={`${iconClass} text-3xl text-[#b8d4c0]`}></i>
      </div>
      <h3 className="text-xl font-semibold text-[#eef4f6] mb-2 tracking-tight">{title}</h3>
      <p className="text-xs sm:text-sm text-[#9eb4bc] max-w-md mx-auto leading-relaxed">
        Modul ini aktif atau sedang menunggu file komponennya di-upload ke repository.
      </p>
      {detail && (
        <p className="mt-4 text-[11px] font-mono text-[#e5cfa8] bg-black/25 border border-[#d8c4a6]/25 rounded-xl px-4 py-2 inline-block break-all">
          {detail}
        </p>
      )}
    </div>
  );
}

function TokenEmptyGate({ setActiveTab }) {
  return (
    <div className="max-w-lg mx-auto bg-white/[0.045] backdrop-blur-2xl p-8 sm:p-10 rounded-[28px] border border-[#d49696]/30 text-center mt-10 shadow-[0_24px_60px_rgba(0,0,0,0.22),inset_0_1px_0_rgba(255,255,255,0.08)]">
      <div className="h-20 w-20 rounded-[22px] bg-[#d49696]/15 border border-[#d49696]/35 flex items-center justify-center mx-auto mb-6 relative">
        <i className="fa-solid fa-coins text-4xl text-[#e2b0b0]"></i>
        <i className="fa-solid fa-lock absolute -bottom-2 -right-2 text-base text-[#eef4f6] bg-[#18242c] rounded-full p-2 border border-[#d49696]/40"></i>
      </div>
      <h3 className="text-xl font-semibold text-[#f2f6f7] mb-2.5 tracking-wide">Akses Terbatas</h3>
      <p className="text-sm text-[#a6bcc4] max-w-sm mx-auto mb-8 leading-relaxed">
        Maaf, Anda tidak memiliki sisa Token AI untuk mengakses fitur premium ini. Silakan melakukan Top-Up Token untuk melanjutkan.
      </p>
      <button
        onClick={() => setActiveTab('token')}
        className="w-full bg-gradient-to-r from-[#a3b899] via-[#8abeb7] to-[#a8c8dc] hover:brightness-105 py-3.5 rounded-2xl font-semibold text-[#102027] shadow-[0_10px_28px_rgba(138,190,183,0.28)] tracking-wide text-sm transition-all hover:scale-[1.01]"
      >
        <i className="fa-solid fa-cart-shopping mr-2"></i> Beli Token Sekarang
      </button>
    </div>
  );
}