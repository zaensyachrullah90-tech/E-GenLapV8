import React, { useState, useEffect, useMemo, useRef } from 'react';
import { db } from '../../config/firebase';
import { ref, set, push, onValue, update, remove } from 'firebase/database';
import * as XLSX from 'xlsx';
import { exportJsonToExcel } from '../../utils/excelEngine';
import { LIST_JABATAN_PKH } from '../../constants/masterData';
import {
  addUserTokensAtomic,
  canonicalizeMenuKey,
  evaluateAuditRecord
} from '../../utils/tokenEngine';

const RHK_CACHE_KEY = 'egenlap_master_rhk_cache_v1';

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
  switch (canonicalizeMenuKey(key)) {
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

function normalizeRhkRows(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((val, idx) => (val ? { id: String(idx), ...(typeof val === 'object' ? val : { rhk: val }) } : null))
      .filter(Boolean);
  }
  return Object.keys(raw).map((key) => ({
    id: key,
    ...(typeof raw[key] === 'object' && raw[key] !== null ? raw[key] : { rhk: raw[key] })
  }));
}

function readRhkCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RHK_CACHE_KEY) || 'null');
    return Array.isArray(parsed?.rows) ? parsed.rows : [];
  } catch {
    return [];
  }
}

function writeRhkCache(rows) {
  try {
    localStorage.setItem(RHK_CACHE_KEY, JSON.stringify({ updatedAt: Date.now(), rows }));
  } catch {}
}

export default function AdminView({ setIsLoading, showToast }) {
  const [activeAdminTab, setActiveAdminTab] = useState('rhk-skp');
  const [filterPeriode, setFilterPeriode] = useState('Semua');
  const [transaksiList, setTransaksiList] = useState([]);
  const [userList, setUserList] = useState([]);
  const [riwayatGlobal, setRiwayatGlobal] = useState([]);
  const [usageLogs, setUsageLogs] = useState([]);
  const [tokenLogsAll, setTokenLogsAll] = useState([]);
  const [rhkDbError, setRhkDbError] = useState('');

  // Filter Audit Anti-Kecurangan
  const [auditSearch, setAuditSearch] = useState('');
  const [auditMenuFilter, setAuditMenuFilter] = useState('ALL');
  const [auditOnlyAnomaly, setAuditOnlyAnomaly] = useState(false);

  // Toast tengah beranimasi + modal antrean pembayaran
  const [centerToast, setCenterToast] = useState(null);
  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false);
  const [processingTxId, setProcessingTxId] = useState('');
  const [paymentAlerts, setPaymentAlerts] = useState([]);
  const [highlightedUid] = useState('');
  const seenPendingIdsRef = useRef(new Set());
  const initialTxLoadRef = useRef(true);
  const toastTimerRef = useRef(null);

  const [paymentSettings, setPaymentSettings] = useState({
    qrisImageBase64: '',
    bankNama: 'BANK BRI',
    rekeningNomor: '4452-01-023948-53-1',
    rekeningAtasNama: 'M. ZAEN SYACHRULLAH',
    adminWaNumber: '6285248238289',
    costEgenlap: 1,
    costAbsenOcr: 1,
    costAbsenExcel: 1,
    costGenerateSkp: 3,
    costFasdik: 5,
    costAbsenP2k2: 3,
    filesPerTokenSkpDrive: 5,
    filesPerTokenDriveUploader: 3,
    paket1: { nama: 'Paket Hemat', token: 10, harga: 15000 },
    paket2: { nama: 'Paket Reguler', token: 30, harga: 40000 },
    paket3: { nama: 'Paket Pro', token: 100, harga: 100000 }
  });

  // Auto-Menu Registry + Rules
  const [menuRegistry, setMenuRegistry] = useState({});
  const [menuTokenRules, setMenuTokenRules] = useState({});
  const [newMenuForm, setNewMenuForm] = useState({
    key: '',
    label: '',
    mode: 'flat',
    cost: 1,
    unitSize: 1,
    unitLabel: '1 Akses'
  });

  // Rule Folder SKP Tahunan (RHK 1-9)
  const [skpDriveRules, setSkpDriveRules] = useState({
    tahunDefault: '2027',
    rootFolderTemplate: 'SKP TAHUNAN {TAHUN}',
    rhkFolders: [
      { no: 1, nama: 'RHK 1 TAHUN {TAHUN}' },
      { no: 2, nama: 'RHK 2 TAHUN {TAHUN}' },
      { no: 3, nama: 'RHK 3 TAHUN {TAHUN}' },
      { no: 4, nama: 'RHK 4 TAHUN {TAHUN}' },
      { no: 5, nama: 'RHK 5 TAHUN {TAHUN}' },
      { no: 6, nama: 'RHK 6 TAHUN {TAHUN}' },
      { no: 7, nama: 'RHK 7 TAHUN {TAHUN}' },
      { no: 8, nama: 'RHK 8 TAHUN {TAHUN}' },
      { no: 9, nama: 'RHK 9 TAHUN {TAHUN}' }
    ]
  });

  const [selectedJabatanFilter, setSelectedJabatanFilter] = useState('SEMUA JABATAN');
  const [searchQueryRHK, setSearchQueryRHK] = useState('');

  const [rhkList, setRhkList] = useState(() => readRhkCache());
  const [editingRhkId, setEditingRhkId] = useState(null);
  const [newRhkForm, setNewRhkForm] = useState({
    jabatan: 'KATIM PROV',
    noRhk: '1',
    rhk: '',
    laporanHarian: '',
    targetTahunan: '12 laporan',
    targetBulanan: 1
  });

  const [selectedCategoryDB, setSelectedCategoryDB] = useState('Master_RHK');
  const [targetRole, setTargetRole] = useState('ALL_ROLES');
  const [inputMasterData, setInputMasterData] = useState('');

  const [uploadProgress, setUploadProgress] = useState({
    isUploading: false,
    current: 0,
    total: 0,
    percentage: 0
  });

  const notify = (type, title, message, options = {}) => {
    const status =
      options.status ||
      (type === 'loading'
        ? 'loading'
        : type === 'error'
          ? 'error'
          : type === 'warning'
            ? 'warning'
            : 'success');
    const duration = status === 'loading' ? 0 : options.duration || 3200;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setCenterToast({
      id: Date.now(),
      status,
      title,
      message,
      duration,
      onAction: options.onAction || null,
      actionLabel: options.actionLabel || ''
    });
    if (typeof showToast === 'function' && status !== 'loading') {
      showToast(type, title, message, options);
    }
    if (status !== 'loading' && duration > 0) {
      toastTimerRef.current = setTimeout(() => setCenterToast(null), duration);
    }
  };

  useEffect(() => {
    const safeOnValue = (path, onSuccess, onError) => {
      try {
        return onValue(ref(db, path), onSuccess, onError || (() => {}));
      } catch (err) {
        onError?.(err);
        return () => {};
      }
    };

    const unsubUsers = safeOnValue('users', (snap) => {
      if (snap.exists()) {
        const data = snap.val() || {};
        setUserList(Object.keys(data).map((key) => ({ uid: key, ...data[key] })));
      } else {
        setUserList([]);
      }
    });

    const unsubTx = safeOnValue('transaksi', (snap) => {
      if (!snap.exists()) {
        setTransaksiList([]);
        initialTxLoadRef.current = false;
        return;
      }
      const data = snap.val() || {};
      const list = Object.keys(data)
        .map((key) => ({ id: key, ...data[key] }))
        .sort((a, b) => Number(b.tanggal || b.timestamp || 0) - Number(a.tanggal || a.timestamp || 0));
      setTransaksiList(list);

      const pendings = list.filter((t) => {
        const st = String(t.status || '').toLowerCase();
        return (
          (st.includes('pending') || st.includes('menunggu') || t.buktiTerkirim === true) &&
          !st.includes('sukses') &&
          !st.includes('disetujui') &&
          !st.includes('ditolak')
        );
      });

      setPaymentAlerts(pendings);

      const newlyArrived = pendings.filter((t) => !seenPendingIdsRef.current.has(t.id));
      pendings.forEach((t) => seenPendingIdsRef.current.add(t.id));

      if (!initialTxLoadRef.current && newlyArrived.length > 0) {
        const latest = newlyArrived[0];
        notify(
          'warning',
          'Pembayaran Masuk! Klik Untuk Konfirmasi',
          `${latest.nama || latest.email || 'User'} mengirim bukti ${latest.paketNama || 'Paket Token'} (+${latest.token || 0} Tkn, Rp ${Number(latest.nominal || 0).toLocaleString('id-ID')})`,
          {
            duration: 5000,
            actionLabel: 'Buka Antrean',
            onAction: () => setIsNotifModalOpen(true)
          }
        );
      }
      initialTxLoadRef.current = false;
    });

    const unsubRHK = safeOnValue(
      'master_rhk',
      (snap) => {
        setRhkDbError('');
        if (snap.exists()) {
          const rows = normalizeRhkRows(snap.val());
          setRhkList(rows);
          writeRhkCache(rows);
        } else {
          setRhkList([]);
          writeRhkCache([]);
        }
      },
      (err) => {
        const msg = `${err?.code || 'ERROR'}: ${err?.message || 'Gagal membaca master_rhk'}`;
        console.error('[master_rhk]', msg);
        setRhkDbError(msg);
        const cached = readRhkCache();
        if (cached.length > 0) setRhkList(cached);
        notify('error', 'Gagal Baca Master RHK', msg);
      }
    );

    const unsubSettings = safeOnValue('settings/payment', (snap) => {
      if (snap.exists()) setPaymentSettings((prev) => ({ ...prev, ...snap.val() }));
    });

    const unsubRegistry = safeOnValue('settings/menuRegistry', (snap) => {
      setMenuRegistry(snap.exists() ? snap.val() || {} : {});
    });

    const unsubRules = safeOnValue('settings/menuTokenRules', (snap) => {
      const val = snap.exists() ? snap.val() || {} : {};
      setMenuTokenRules(val);
      window.dispatchEvent(new CustomEvent('egenlap:menu-rules-synced', { detail: val }));
    });

    const unsubSkpRules = safeOnValue('settings/skpDriveRules', (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setSkpDriveRules((prev) => ({
          ...prev,
          ...val,
          rhkFolders:
            Array.isArray(val.rhkFolders) && val.rhkFolders.length > 0 ? val.rhkFolders : prev.rhkFolders
        }));
      }
    });

    const unsubRiwayat = safeOnValue('riwayat_admin_global', (snap) => {
      setRiwayatGlobal(
        snap.exists() ? Object.keys(snap.val()).map((key) => ({ id: key, ...snap.val()[key] })) : []
      );
    });

    const unsubUsage = safeOnValue('usage_logs', (snap) => {
      if (!snap.exists()) return setUsageLogs([]);
      const data = snap.val() || {};
      setUsageLogs(Object.keys(data).map((id) => ({ id, source: 'usage_logs', ...data[id] })));
    });

    const unsubTokenLogs = safeOnValue('tokenLogs', (snap) => {
      if (!snap.exists()) return setTokenLogsAll([]);
      const data = snap.val() || {};
      const flat = [];
      Object.entries(data).forEach(([uid, logs]) => {
        if (!logs || typeof logs !== 'object') return;
        Object.entries(logs).forEach(([id, row]) => {
          flat.push({ id, userUid: row?.userUid || uid, source: 'tokenLogs', ...row });
        });
      });
      setTokenLogsAll(flat);
    });

    return () => {
      unsubUsers();
      unsubTx();
      unsubRHK();
      unsubSettings();
      unsubRegistry();
      unsubRules();
      unsubSkpRules();
      unsubRiwayat();
      unsubUsage();
      unsubTokenLogs();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const { activeUsersCount, inactiveUsersCount, totalRevenueAll } = useMemo(() => {
    const now = Date.now();
    const activeWindow = 30 * 24 * 60 * 60 * 1000;
    let active = 0;
    let inactive = 0;
    userList.forEach((u) => {
      const last = Number(u.lastLogin || u.updatedAt || u.lastActive || 0);
      if (u.isDisabled || u.status === 'nonaktif') inactive += 1;
      else if ((last > 0 && now - last <= activeWindow) || (u.tokens ?? 0) > 0) active += 1;
      else inactive += 1;
    });
    const rev = transaksiList
      .filter((t) => t.status === 'Sukses' || t.status === 'Disetujui')
      .reduce((acc, c) => acc + (Number(c.nominal) || 0), 0);
    return { activeUsersCount: active, inactiveUsersCount: inactive, totalRevenueAll: rev };
  }, [userList, transaksiList]);

  const mergedMenus = useMemo(() => {
    const map = new Map();
    DEFAULT_MENU_CATALOG.forEach((m) => map.set(m.key, { ...m }));

    Object.entries(menuRegistry || {}).forEach(([key, cfg]) => {
      const normKey = canonicalizeMenuKey(key);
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

    Object.keys(menuTokenRules || {}).forEach((key) => {
      const normKey = canonicalizeMenuKey(key);
      if (!map.has(normKey)) {
        map.set(normKey, {
          key: normKey,
          label: menuTokenRules[key]?.label || normKey,
          unitLabel: menuTokenRules[key]?.unitLabel || '1 Akses',
          mode: menuTokenRules[key]?.mode || 'flat',
          cost: 1,
          unitSize: 1
        });
      }
    });

    return Array.from(map.values()).map((m) => {
      const legacy = legacyCostFromPayment(m.key, paymentSettings);
      const rule =
        menuTokenRules?.[m.key] ||
        (m.key === 'generate-skp' ? menuTokenRules?.generate_skp : {}) ||
        {};
      return {
        ...m,
        mode: rule.mode === 'per_n_files' ? 'per_unit' : (rule.mode || m.mode || 'flat'),
        cost: rule.cost !== undefined ? Number(rule.cost) : legacy.cost,
        unitSize: rule.unitSize !== undefined ? Number(rule.unitSize) : legacy.unitSize,
        unitLabel: rule.unitLabel || m.unitLabel || '1 Akses'
      };
    });
  }, [menuRegistry, menuTokenRules, paymentSettings]);

  const { auditRows, userAuditSummaries, anomalyCount } = useMemo(() => {
    const userMap = new Map();
    userList.forEach((u) => {
      userMap.set(u.uid, u);
      if (u.email) userMap.set(String(u.email).trim().toLowerCase(), u);
    });

    const combined = [...usageLogs, ...tokenLogsAll].map((row) =>
      evaluateAuditRecord(row, userMap, menuTokenRules)
    );

    const dedupMap = new Map();
    combined.forEach((item) => {
      const key = `${item.userUid}_${item.menuKey}_${item.timestamp}_${item.actualCost}_${item.type || 'log'}`;
      const prev = dedupMap.get(key);
      if (!prev || (prev.before === null && item.before !== null)) {
        dedupMap.set(key, { ...item, dedupKey: key });
      }
    });

    const rows = Array.from(dedupMap.values()).sort((a, b) => b.timestamp - a.timestamp);

    const summaryMap = new Map();
    userList.forEach((u) => {
      summaryMap.set(u.uid, {
        uid: u.uid,
        nama: u.nama || 'User',
        email: u.email || '-',
        saldoSaatIni: Number(u.tokens ?? u.token ?? 0) || 0,
        totalTopup: 0,
        totalTerpakai: 0,
        totalHarusnya: 0,
        totalRefund: 0,
        jumlahAktivitas: 0,
        anomali: 0,
        menuTerakhir: '-'
      });
    });

    rows.forEach((r) => {
      const entry = summaryMap.get(r.userUid) || {
        uid: r.userUid,
        nama: r.nama,
        email: r.email,
        saldoSaatIni: 0,
        totalTopup: 0,
        totalTerpakai: 0,
        totalHarusnya: 0,
        totalRefund: 0,
        jumlahAktivitas: 0,
        anomali: 0,
        menuTerakhir: '-'
      };
      entry.jumlahAktivitas += 1;
      if (r.type === 'credit' && Number(r.amount) > 0) entry.totalTopup += Number(r.amount);
      if (r.type === 'refund' && Number(r.amount) > 0) entry.totalRefund += Number(r.amount);
      if (r.isConsume) {
        entry.totalTerpakai += r.actualCost;
        entry.totalHarusnya += r.expectedCost;
        if (entry.menuTerakhir === '-') entry.menuTerakhir = r.menuLabel;
      }
      if (r.isAnomaly) entry.anomali += 1;
      summaryMap.set(r.userUid, entry);
    });

    const summaries = Array.from(summaryMap.values()).sort(
      (a, b) => b.anomali - a.anomali || b.totalTerpakai - a.totalTerpakai
    );
    const anomalies = rows.filter((r) => r.isAnomaly).length;

    return { auditRows: rows, userAuditSummaries: summaries, anomalyCount: anomalies };
  }, [userList, usageLogs, tokenLogsAll, menuTokenRules]);

  const filteredAuditRows = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditRows.filter((r) => {
      if (auditOnlyAnomaly && !r.isAnomaly) return false;
      if (auditMenuFilter !== 'ALL' && r.menuKey !== auditMenuFilter) return false;
      if (!q) return true;
      return (
        String(r.nama).toLowerCase().includes(q) ||
        String(r.email).toLowerCase().includes(q) ||
        String(r.menuLabel).toLowerCase().includes(q) ||
        String(r.menuKey).toLowerCase().includes(q) ||
        String(r.keterangan || '').toLowerCase().includes(q)
      );
    });
  }, [auditRows, auditSearch, auditMenuFilter, auditOnlyAnomaly]);

  const handleRuleChange = (key, patch) => {
    setMenuTokenRules((prev) => {
      const base = mergedMenus.find((m) => m.key === key) || { mode: 'flat', cost: 1, unitSize: 1 };
      const next = {
        ...prev,
        [key]: {
          ...(prev[key] || {}),
          mode: base.mode,
          cost: base.cost,
          unitSize: base.unitSize,
          unitLabel: base.unitLabel,
          ...patch
        }
      };
      window.dispatchEvent(new CustomEvent('egenlap:menu-rules-synced', { detail: next }));
      return next;
    });
  };

  const handleRegisterNewMenu = async (e) => {
    e.preventDefault();
    const cleanKey = newMenuForm.key.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    if (!cleanKey || !newMenuForm.label.trim()) {
      return notify('error', 'Data Belum Lengkap', 'Isi Key Menu dan Nama Menu terlebih dahulu.');
    }
    notify('loading', 'Mendaftarkan Menu...', `Sinkronisasi ${cleanKey} realtime`);
    const payload = {
      key: cleanKey,
      label: newMenuForm.label.trim(),
      mode: newMenuForm.mode,
      cost: Math.max(0, Number(newMenuForm.cost) || 0),
      unitSize: Math.max(1, Number(newMenuForm.unitSize) || 1),
      unitLabel: newMenuForm.unitLabel.trim() || '1 Akses',
      enabled: true,
      updatedAt: Date.now()
    };
    try {
      await set(ref(db, `settings/menuRegistry/${cleanKey}`), payload);
      await set(ref(db, `settings/menuTokenRules/${cleanKey}`), payload);
      setNewMenuForm({ key: '', label: '', mode: 'flat', cost: 1, unitSize: 1, unitLabel: '1 Akses' });
      notify('success', 'Menu Terdaftar', `Menu "${payload.label}" masuk ke pengaturan harga token.`);
    } catch (err) {
      notify('error', 'Gagal Mendaftarkan Menu', err.message);
    }
  };

  const handleSaveSkpDriveRules = async (e) => {
    e.preventDefault();
    notify('loading', 'Menyimpan Folder RHK...', 'Sinkronisasi SKP Drive RHK 1–9');
    try {
      await set(ref(db, 'settings/skpDriveRules'), skpDriveRules);
      notify('success', 'Tersimpan', 'Aturan Folder SKP Tahunan (RHK 1–9) berhasil disimpan.');
    } catch (err) {
      notify('error', 'Gagal Menyimpan', err.message);
    }
  };

  const handleChangeRhkFolderName = (idx, newVal) => {
    setSkpDriveRules((prev) => {
      const updated = [...prev.rhkFolders];
      updated[idx] = { ...updated[idx], nama: newVal };
      return { ...prev, rhkFolders: updated };
    });
  };

  const getFilteredTransactions = () => {
    if (filterPeriode === 'Semua') return transaksiList;
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfToday.getDate() - startOfToday.getDay());

    return transaksiList.filter((tx) => {
      const d = new Date(tx.tanggal || tx.timestamp || 0);
      if (filterPeriode === 'Hari Ini') return d >= startOfToday;
      if (filterPeriode === 'Minggu Ini') return d >= startOfWeek;
      if (filterPeriode === 'Bulan Ini') {
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      }
      return true;
    });
  };

  const filteredTx = getFilteredTransactions();
  const totalPendapatan = filteredTx
    .filter((t) => t.status === 'Sukses' || t.status === 'Disetujui')
    .reduce((acc, curr) => acc + (Number(curr.nominal) || 0), 0);
  const totalTokenTerjual = filteredTx
    .filter((t) => t.status === 'Sukses' || t.status === 'Disetujui')
    .reduce((acc, curr) => acc + (Number(curr.token) || 0), 0);

  const filteredRhkDatabase = rhkList.filter((item) => {
    const matchJabatan =
      selectedJabatanFilter === 'SEMUA JABATAN' ||
      String(item.jabatan || item.role).toUpperCase() === selectedJabatanFilter.toUpperCase();
    const q = searchQueryRHK.toLowerCase();
    const matchSearch =
      !q ||
      String(item.rhk || '').toLowerCase().includes(q) ||
      String(item.laporanHarian || '').toLowerCase().includes(q) ||
      String(item.jabatan || '').toLowerCase().includes(q);
    return matchJabatan && matchSearch;
  });

  const handleApproveToken = async (txId, userUid, tokenAmount) => {
    const amt = Number(tokenAmount) || 0;
    if (!window.confirm('KONFIRMASI 1: Setujui transaksi pembayaran ini?')) return;
    if (!window.confirm(`KONFIRMASI 2: Saldo token akan bertambah +${amt}. Lanjutkan?`)) return;

    setProcessingTxId(txId);
    setIsLoading?.(true);
    notify('loading', 'Memproses Approval...', `Menambah +${amt} Token realtime`);
    try {
      await update(ref(db, `transaksi/${txId}`), {
        status: 'Sukses',
        approvedAt: Date.now()
      });
      const targetUser = userList.find((u) => u.uid === userUid || u.email === userUid);
      const uidTarget = targetUser?.uid || userUid;
      if (uidTarget) {
        await addUserTokensAtomic(uidTarget, amt, {
          source: 'approve_payment',
          email: targetUser?.email || '',
          nama: targetUser?.nama || 'User',
          txId
        });
      }
      await push(ref(db, 'riwayat_admin_global'), {
        uid: uidTarget,
        emailTarget: targetUser?.email || '',
        txId,
        token: amt,
        tipe: 'APPROVE_PEMBAYARAN',
        tanggal: Date.now()
      });
      notify('success', 'Pembayaran Disetujui', `+${amt} Token telah masuk realtime.`);
    } catch (e) {
      notify('error', 'Gagal Approval', e.message);
    } finally {
      setProcessingTxId('');
      setIsLoading?.(false);
    }
  };

  const handleRejectTx = async (txId) => {
    setProcessingTxId(txId);
    notify('loading', 'Menolak Transaksi...', txId);
    try {
      await update(ref(db, `transaksi/${txId}`), { status: 'Ditolak', rejectedAt: Date.now() });
      notify('warning', 'Transaksi Ditolak', 'Status transaksi diubah menjadi Ditolak.');
    } catch (e) {
      notify('error', 'Gagal Menolak', e.message);
    } finally {
      setProcessingTxId('');
    }
  };

  const handleManualAddToken = async (userUid, amount) => {
    const amt = Number(amount) || 0;
    if (!window.confirm(`KONFIRMASI 1: Tambah ${amt} Token manual ke user ini?`)) return;
    if (!window.confirm(`KONFIRMASI 2: Saldo akan bertambah +${amt} Token. Lanjutkan?`)) return;

    notify('loading', 'Top-Up Manual...', `Menambah +${amt} Token`);
    try {
      const targetUser = userList.find((u) => u.uid === userUid);
      await addUserTokensAtomic(userUid, amt, {
        source: 'admin_manual_topup',
        email: targetUser?.email || '',
        nama: targetUser?.nama || 'User'
      });
      await push(ref(db, 'riwayat_admin_global'), {
        uid: userUid,
        emailTarget: targetUser?.email || '',
        token: amt,
        tipe: 'MANUAL_TOPUP',
        tanggal: Date.now()
      });
      notify('success', 'Top-Up Berhasil', `+${amt} Token ditambahkan ke ${targetUser?.nama || userUid}.`);
    } catch (e) {
      notify('error', 'Gagal Tambah Token', e.message);
    }
  };

  const handleQrisImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      setPaymentSettings((prev) => ({ ...prev, qrisImageBase64: evt.target.result }));
    };
    reader.readAsDataURL(file);
  };

  const handleSavePaymentSettings = async (e) => {
    e.preventDefault();
    notify('loading', 'Sinkronisasi Realtime...', 'Menyimpan QRIS, WA, Paket & Tarif semua menu');
    const rulesToSave = {};
    mergedMenus.forEach((m) => {
      const r = menuTokenRules[m.key] || m;
      const rawMode = r.mode || m.mode || 'flat';
      rulesToSave[m.key] = {
        label: m.label,
        mode: rawMode === 'per_unit' ? 'per_n_files' : rawMode,
        cost: Math.max(0, Number(r.cost) || 0),
        unitSize: Math.max(1, Number(r.unitSize) || 1),
        unitLabel: r.unitLabel || m.unitLabel,
        enabled: r.enabled !== false,
        updatedAt: Date.now()
      };
    });

    const syncedPayment = {
      ...paymentSettings,
      costEgenlap: rulesToSave.egenlap?.cost ?? paymentSettings.costEgenlap,
      costAbsenOcr: rulesToSave['absen-ocr']?.cost ?? paymentSettings.costAbsenOcr,
      ocrBatchSize: rulesToSave['absen-ocr']?.unitSize ?? paymentSettings.ocrBatchSize ?? 5,
      costAbsenExcel: rulesToSave['absen-excel']?.cost ?? paymentSettings.costAbsenExcel,
      costGenerateSkp: rulesToSave['generate-skp']?.cost ?? paymentSettings.costGenerateSkp,
      costFasdik: rulesToSave.fasdik?.unitSize ?? paymentSettings.costFasdik,
      costAbsenP2k2: rulesToSave['absen-p2k2']?.unitSize ?? paymentSettings.costAbsenP2k2,
      filesPerTokenSkpDrive: rulesToSave['skp-drive']?.unitSize ?? paymentSettings.filesPerTokenSkpDrive,
      filesPerTokenDriveUploader:
        rulesToSave['drive-uploader']?.unitSize ?? paymentSettings.filesPerTokenDriveUploader
    };

    try {
      await set(ref(db, 'settings/payment'), syncedPayment);
      await set(ref(db, 'settings/menuTokenRules'), rulesToSave);
      window.dispatchEvent(new CustomEvent('egenlap:menu-rules-synced', { detail: rulesToSave }));
      notify('success', 'Pengaturan Tersimpan', 'QRIS, WA, Paket & Tarif Dinamis Semua Menu aktif.');
    } catch (err) {
      notify('error', 'Gagal Menyimpan', err.message);
    }
  };

  const handleAddSingleRhk = async (e) => {
    e.preventDefault();
    if (!newRhkForm.rhk || !newRhkForm.laporanHarian) {
      return notify('warning', 'Data Kurang', 'Lengkapi data RHK dan Laporan Harian.');
    }
    notify('loading', 'Menyimpan RHK...', 'Sinkronisasi Master RHK');
    try {
      if (editingRhkId) {
        await update(ref(db, `master_rhk/${editingRhkId}`), {
          jabatan: newRhkForm.jabatan.toUpperCase(),
          noRhk: newRhkForm.noRhk,
          rhk: newRhkForm.rhk,
          laporanHarian: newRhkForm.laporanHarian,
          targetTahunan: newRhkForm.targetTahunan,
          targetBulanan: Number(newRhkForm.targetBulanan) || 1
        });
        setEditingRhkId(null);
        notify('success', 'RHK Diperbarui', 'Data RHK berhasil diperbarui.');
      } else {
        await set(push(ref(db, 'master_rhk')), {
          jabatan: newRhkForm.jabatan.toUpperCase(),
          noRhk: newRhkForm.noRhk,
          rhk: newRhkForm.rhk,
          laporanHarian: newRhkForm.laporanHarian,
          targetTahunan: newRhkForm.targetTahunan,
          targetBulanan: Number(newRhkForm.targetBulanan) || 1,
          uploadedAt: new Date().toISOString()
        });
        notify('success', 'RHK Ditambahkan', 'RHK baru tersimpan di database.');
      }
      setNewRhkForm({ ...newRhkForm, rhk: '', laporanHarian: '' });
    } catch (err) {
      notify('error', 'Gagal Proses RHK', err.message);
    }
  };

  const handleEditRHK = (item) => {
    setEditingRhkId(item.id);
    setNewRhkForm({
      jabatan: item.jabatan || item.role || 'KATIM PROV',
      noRhk: item.noRhk || '1',
      rhk: item.rhk || '',
      laporanHarian: item.laporanHarian || item.rhk || '',
      targetTahunan: item.targetTahunan || '12 laporan',
      targetBulanan: item.targetBulanan || 1
    });
  };

  const handleDeleteRHK = async (rhkId) => {
    if (!window.confirm('Hapus data RHK ini dari database?')) return;
    notify('loading', 'Menghapus RHK...', rhkId);
    try {
      await remove(ref(db, `master_rhk/${rhkId}`));
      notify('info', 'Terhapus', 'Data RHK dihapus.');
    } catch (err) {
      notify('error', 'Gagal Hapus', err.message);
    }
  };

  const handleClearAllRHK = async () => {
    if (!window.confirm('PERINGATAN: Kosongkan SELURUH Database RHK di Firebase?')) return;
    notify('loading', 'Mengosongkan DB...', 'master_rhk');
    try {
      await remove(ref(db, 'master_rhk'));
      notify('warning', 'DB Dikosongkan', 'Seluruh data master_rhk telah dihapus.');
    } catch (err) {
      notify('error', 'Gagal Kosongkan DB', err.message);
    }
  };

  const handleFileUploadExcelRHK = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const workbook = XLSX.read(evt.target.result, { type: 'binary' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
        if (!rawRows.length) return notify('warning', 'File Kosong', 'File Excel kosong.');

        let currentJabatan = 'KATIM PROV';
        let currentNoRhk = '1';
        let currentParentRhk = '';
        let currentTargetTahunan = '12 laporan';
        let currentTargetBulanan = 1;
        const preparedPayloads = [];

        for (const row of rawRows) {
          if (row['JABATAN'] && String(row['JABATAN']).trim()) {
            currentJabatan = String(row['JABATAN']).trim().toUpperCase();
          } else if (targetRole !== 'ALL_ROLES') {
            currentJabatan = targetRole.toUpperCase();
          }
          if (row['NO RHK'] !== undefined && String(row['NO RHK']).trim() !== '') {
            currentNoRhk = String(row['NO RHK']).trim();
          }
          if (row['RENCANA HASIL KERJA'] && String(row['RENCANA HASIL KERJA']).trim()) {
            currentParentRhk = String(row['RENCANA HASIL KERJA']).trim();
          }
          if (row['TARGET TAHUNAN'] && String(row['TARGET TAHUNAN']).trim()) {
            currentTargetTahunan = String(row['TARGET TAHUNAN']).trim();
          }
          if (row['TARGET BULANAN'] !== undefined && String(row['TARGET BULANAN']).trim() !== '') {
            currentTargetBulanan = Number(row['TARGET BULANAN']) || 1;
          }

          const harianText = row['PILIHAN LAPORAN HARIAN'] || row['LAPORAN HARIAN'] || row['Kegiatan'];
          if (harianText && String(harianText).trim() && currentParentRhk) {
            preparedPayloads.push({
              jabatan: currentJabatan,
              noRhk: currentNoRhk,
              rhk: currentParentRhk,
              laporanHarian: String(harianText).trim(),
              targetTahunan: currentTargetTahunan,
              targetBulanan: currentTargetBulanan,
              uploadedAt: new Date().toISOString()
            });
          }
        }

        const totalItems = preparedPayloads.length;
        if (!totalItems) return notify('warning', 'Format Tidak Cocok', 'Kolom RHK tidak valid.');

        setUploadProgress({ isUploading: true, current: 0, total: totalItems, percentage: 0 });
        const batchSize = 100;
        const masterRhkRef = ref(db, 'master_rhk');

        for (let i = 0; i < totalItems; i += batchSize) {
          const chunk = preparedPayloads.slice(i, i + batchSize);
          const chunkUpdates = {};
          chunk.forEach((payload) => {
            chunkUpdates[push(masterRhkRef).key] = payload;
          });
          await update(masterRhkRef, chunkUpdates);
          const processed = Math.min(i + chunk.length, totalItems);
          setUploadProgress({
            isUploading: true,
            current: processed,
            total: totalItems,
            percentage: Math.round((processed / totalItems) * 100)
          });
        }

        setTimeout(() => {
          setUploadProgress({ isUploading: false, current: 0, total: 0, percentage: 0 });
          notify('success', 'Upload Sukses', `${totalItems} data RHK masuk ke Firebase.`);
        }, 300);
      } catch (err) {
        setUploadProgress({ isUploading: false, current: 0, total: 0, percentage: 0 });
        notify('error', 'Gagal Upload Excel', err.message);
      }
    };
    reader.readAsBinaryString(file);
  };

  const handleUploadDatabaseText = async (e) => {
    e.preventDefault();
    if (!inputMasterData) return notify('warning', 'Kosong', 'Masukkan teks data terlebih dahulu.');
    notify('loading', 'Sync Manual...', 'Mengunggah ke Firebase Realtime');
    try {
      const items = inputMasterData.split('\n').filter(Boolean);
      const masterRhkRef = ref(db, 'master_rhk');
      const updates = {};
      items.forEach((item) => {
        updates[push(masterRhkRef).key] = {
          jabatan: targetRole === 'ALL_ROLES' ? 'KATIM PROV' : targetRole.toUpperCase(),
          noRhk: '1',
          rhk: item.trim(),
          laporanHarian: item.trim(),
          targetTahunan: '12 laporan',
          targetBulanan: 1,
          uploadedAt: new Date().toISOString()
        };
      });
      await update(masterRhkRef, updates);
      setInputMasterData('');
      notify('success', 'Sync Sukses', `${items.length} baris diunggah.`);
    } catch (err) {
      notify('error', 'Gagal Sync', err.message);
    }
  };

  const toastStyles = {
    loading: 'border-cyan-300 bg-slate-950/95 text-cyan-100 shadow-[0_0_55px_rgba(34,211,238,0.45)]',
    success: 'border-emerald-300 bg-emerald-950/95 text-emerald-100 shadow-[0_0_55px_rgba(16,185,129,0.5)]',
    warning: 'border-amber-300 bg-amber-950/95 text-amber-100 shadow-[0_0_55px_rgba(251,191,36,0.45)]',
    error: 'border-rose-300 bg-rose-950/95 text-rose-100 shadow-[0_0_55px_rgba(244,63,94,0.5)]'
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 relative">
      <style>{`
        @keyframes centerToastPop {
          0% { opacity: 0; transform: translate(-50%, -44%) scale(0.88); }
          100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
        }
        @keyframes toastProgress {
          from { width: 100%; }
          to { width: 0%; }
        }
        .animate-center-toast { animation: centerToastPop 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
      `}</style>

      {centerToast && (
        <div className="fixed inset-0 z-[9999] pointer-events-none">
          <div
            className={`pointer-events-auto fixed top-1/2 left-1/2 w-[92vw] max-w-md rounded-3xl border-2 p-5 backdrop-blur-2xl animate-center-toast overflow-hidden ${toastStyles[centerToast.status] || toastStyles.success}`}
          >
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-2xl bg-white/10 flex items-center justify-center shrink-0 text-2xl">
                {centerToast.status === 'loading' && <i className="fa-solid fa-circle-notch fa-spin text-cyan-300" />}
                {centerToast.status === 'success' && <i className="fa-solid fa-circle-check text-emerald-300" />}
                {centerToast.status === 'warning' && <i className="fa-solid fa-triangle-exclamation text-amber-300" />}
                {centerToast.status === 'error' && <i className="fa-solid fa-circle-xmark text-rose-300" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-black uppercase tracking-wider">{centerToast.title}</div>
                <div className="text-xs opacity-90 mt-0.5 break-words">{centerToast.message}</div>
                {centerToast.onAction && centerToast.actionLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = centerToast.onAction;
                      setCenterToast(null);
                      fn();
                    }}
                    className="mt-2.5 px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-black uppercase"
                  >
                    {centerToast.actionLabel}
                  </button>
                )}
              </div>
              {centerToast.status !== 'loading' && (
                <button type="button" onClick={() => setCenterToast(null)} className="text-white/70 hover:text-white px-2">
                  <i className="fa-solid fa-xmark" />
                </button>
              )}
            </div>
            {centerToast.status !== 'loading' && centerToast.duration > 0 && (
              <div className="mt-4 h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                <div className="h-full bg-current" style={{ animation: `toastProgress ${centerToast.duration}ms linear forwards` }} />
              </div>
            )}
          </div>
        </div>
      )}

      {isNotifModalOpen && (
        <div className="fixed inset-0 z-[9990] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[85vh] rounded-3xl border border-amber-300/50 bg-slate-950 shadow-2xl flex flex-col overflow-hidden">
            <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-500/15 via-slate-900 to-cyan-500/15">
              <div>
                <div className="text-xs font-black uppercase tracking-widest text-amber-300">Pusat Konfirmasi Pembayaran</div>
                <h3 className="text-lg font-black text-white">Antrean Pending ({paymentAlerts.length})</h3>
              </div>
              <button type="button" onClick={() => setIsNotifModalOpen(false)} className="h-10 w-10 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 hover:text-white">
                <i className="fa-solid fa-xmark" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 custom-scrollbar">
              {paymentAlerts.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-sm">Tidak ada transaksi pending.</div>
              ) : (
                paymentAlerts.map((tx) => (
                  <div key={tx.id} className="p-4 rounded-2xl bg-slate-900/90 border border-amber-400/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-black text-white">{tx.nama || tx.email || 'User'}</div>
                      <div className="text-xs font-mono text-amber-300">
                        {tx.paketNama || 'Paket Token'} • +{tx.token || 0} Token • Rp {Number(tx.nominal || 0).toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={processingTxId === tx.id}
                        onClick={() => handleApproveToken(tx.id, tx.userUid || tx.email, tx.token)}
                        className="px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-black text-xs disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={processingTxId === tx.id}
                        onClick={() => handleRejectTx(tx.id)}
                        className="px-3.5 py-2 rounded-xl bg-rose-500/20 text-rose-200 border border-rose-400/40 font-bold text-xs disabled:opacity-50"
                      >
                        Tolak
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Futuristic Super Admin Command Banner — 4 KPI Ringkas */}
      <div className="relative overflow-hidden rounded-3xl border border-cyan-400/35 bg-gradient-to-br from-slate-950 via-[#071a33] to-indigo-950/90 p-6 md:p-7 shadow-[0_24px_60px_rgba(2,132,199,0.22)]">
        <div className="mb-5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-black uppercase tracking-widest text-cyan-300 mb-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-ping" />
            Super Admin Command Core • {mergedMenus.length} Menu Realtime • {anomalyCount} Anomali
          </div>
          <h2 className="text-2xl md:text-3xl font-black tracking-tight bg-gradient-to-r from-white via-cyan-200 to-indigo-300 bg-clip-text text-transparent">
            Pusat Kendali Tarif, RHK & Pembayaran
          </h2>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-slate-950/75 border border-emerald-400/35 p-4">
            <div className="text-[11px] uppercase tracking-wider text-emerald-300 font-bold">User Aktif</div>
            <div className="text-2xl md:text-3xl font-black text-white mt-1">{activeUsersCount}</div>
          </div>
          <div className="rounded-2xl bg-slate-950/75 border border-slate-600/50 p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-300 font-bold">User Tidak Aktif</div>
            <div className="text-2xl md:text-3xl font-black text-slate-200 mt-1">{inactiveUsersCount}</div>
          </div>
          <div className="rounded-2xl bg-slate-950/75 border border-cyan-400/35 p-4">
            <div className="text-[11px] uppercase tracking-wider text-cyan-300 font-bold">Pendapatan Total</div>
            <div className="text-xl md:text-2xl font-black text-amber-300 mt-1">Rp {totalRevenueAll.toLocaleString('id-ID')}</div>
          </div>
          <button
            type="button"
            onClick={() => setIsNotifModalOpen(true)}
            className={`text-left rounded-2xl border p-4 transition-all ${
              paymentAlerts.length > 0
                ? 'bg-amber-400/15 border-amber-300 shadow-[0_0_28px_rgba(251,191,36,0.3)] hover:bg-amber-400/25'
                : 'bg-slate-950/75 border-slate-700 hover:border-cyan-400/40'
            }`}
          >
            <div className="text-[11px] uppercase tracking-wider text-amber-300 font-bold flex items-center justify-between">
              <span>Notif Bayar</span>
              <i className="fa-solid fa-bell" />
            </div>
            <div className="text-2xl md:text-3xl font-black text-white mt-1">{paymentAlerts.length}</div>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex gap-2 border-b border-sky-500/20 pb-3 overflow-x-auto custom-scrollbar">
        {[
          ['rhk-skp', 'fa-sitemap', 'Master RHK (Full CRUD)'],
          ['db-upload', 'fa-cloud-arrow-up', 'Upload Multi-Jabatan Excel'],
          ['skp-drive-rules', 'fa-folder-tree', 'Aturan SKP Drive (RHK 1-9)'],
          ['users', 'fa-users-gear', `User & Konfirmasi WA (${paymentAlerts.length})`],
          ['audit-riwayat', 'fa-shield-virus', `Audit & Riwayat Token (${anomalyCount})`],
          ['keuangan', 'fa-chart-line', 'Analisa Keuangan'],
          ['qris-setting', 'fa-qrcode', `QRIS, WA & Tarif (${mergedMenus.length} Menu)`]
        ].map(([id, icon, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveAdminTab(id)}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs shrink-0 transition-all ${
              activeAdminTab === id
                ? 'bg-gradient-to-r from-cyan-500/30 to-indigo-600/30 text-cyan-200 border border-cyan-400 shadow-lg shadow-cyan-500/15'
                : 'text-slate-400 hover:bg-slate-800/70'
            }`}
          >
            <i className={`fa-solid ${icon} mr-2`} />
            {label}
          </button>
        ))}
      </div>

      {/* TAB: AUDIT & RIWAYAT TOKEN ANTI-KECURANGAN */}
      {activeAdminTab === 'audit-riwayat' && (
        <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-6">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-sky-500/20 pb-4">
            <div>
              <h3 className="text-xl font-bold text-cyan-300 flex items-center gap-2">
                <i className="fa-solid fa-shield-virus text-amber-400" /> Audit Aktivitas User, Tarif Seharusnya & Anti-Kecurangan
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Membandingkan <b className="text-white">Token Terpotong</b> vs <b className="text-amber-300">Tarif Seharusnya</b> serta saldo <b className="text-emerald-300">Sebelum → Sesudah</b> per menu.
              </p>
            </div>
            <button
              type="button"
              onClick={() => exportJsonToExcel(filteredAuditRows, 'Audit_Riwayat_Token_User.xlsx')}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl text-xs flex items-center gap-2"
            >
              <i className="fa-solid fa-file-excel" /> Export Audit Excel
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar">
            <table className="w-full text-left text-xs text-slate-200">
              <thead className="bg-slate-900/95 text-cyan-300 font-bold border-b border-sky-500/30">
                <tr>
                  <th className="p-3">User</th>
                  <th className="p-3 text-center">Top-Up</th>
                  <th className="p-3 text-center">Terpakai</th>
                  <th className="p-3 text-center">Harusnya</th>
                  <th className="p-3 text-center">Refund</th>
                  <th className="p-3 text-center">Saldo DB</th>
                  <th className="p-3">Menu Terakhir</th>
                  <th className="p-3 text-center">Status Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {userAuditSummaries.map((s) => (
                  <tr key={s.uid} className={s.anomali > 0 ? 'bg-rose-500/10' : 'hover:bg-sky-500/5'}>
                    <td className="p-3 font-bold">
                      {s.nama}
                      <div className="text-[10px] text-slate-400 font-normal">{s.email}</div>
                    </td>
                    <td className="p-3 text-center font-mono text-emerald-300">+{s.totalTopup}</td>
                    <td className="p-3 text-center font-mono text-amber-300">{s.totalTerpakai}</td>
                    <td className="p-3 text-center font-mono text-sky-300">{s.totalHarusnya}</td>
                    <td className="p-3 text-center font-mono text-indigo-300">{s.totalRefund}</td>
                    <td className="p-3 text-center font-mono font-black text-white">{s.saldoSaatIni}</td>
                    <td className="p-3 text-slate-300">{s.menuTerakhir}</td>
                    <td className="p-3 text-center">
                      {s.anomali > 0 ? (
                        <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-200 font-black text-[10px]">
                          {s.anomali} Anomali
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 font-bold text-[10px]">
                          Bersih
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Cari nama user, email, menu, atau keterangan..."
              className="md:col-span-6 p-3 text-xs rounded-xl glossy-input"
            />
            <select
              value={auditMenuFilter}
              onChange={(e) => setAuditMenuFilter(e.target.value)}
              className="md:col-span-4 p-3 text-xs rounded-xl glossy-input bg-slate-900 font-bold"
            >
              <option value="ALL">Semua Menu</option>
              {mergedMenus.map((m) => (
                <option key={m.key} value={m.key}>{m.label} ({m.key})</option>
              ))}
            </select>
            <label className="md:col-span-2 flex items-center gap-2 text-xs font-bold text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                checked={auditOnlyAnomaly}
                onChange={(e) => setAuditOnlyAnomaly(e.target.checked)}
                className="rounded"
              />
              Anomali saja
            </label>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar">
            <table className="w-full text-left text-xs text-slate-200">
              <thead className="bg-slate-900/95 text-sky-400 font-bold border-b border-sky-500/30">
                <tr>
                  <th className="p-3">Waktu</th>
                  <th className="p-3">User</th>
                  <th className="p-3">Menu & Unit</th>
                  <th className="p-3 text-center">Harusnya</th>
                  <th className="p-3 text-center">Terpotong</th>
                  <th className="p-3 text-center">Saldo (Awal → Akhir)</th>
                  <th className="p-3 text-center">Audit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredAuditRows.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="p-8 text-center text-slate-500">
                      Belum ada log aktivitas yang sesuai filter.
                    </td>
                  </tr>
                ) : (
                  filteredAuditRows.map((r) => (
                    <tr key={`${r.source}_${r.id}`} className={r.isAnomaly ? 'bg-rose-500/10' : 'hover:bg-sky-500/5'}>
                      <td className="p-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {r.timestamp ? new Date(r.timestamp).toLocaleString('id-ID') : '-'}
                      </td>
                      <td className="p-3 font-bold">
                        {r.nama}
                        <div className="text-[10px] text-slate-400 font-normal">{r.email}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-bold text-white">{r.menuLabel}</div>
                        <div className="text-[10px] text-cyan-300 font-mono">{r.menuKey} • {r.fileCount} unit</div>
                      </td>
                      <td className="p-3 text-center font-mono text-sky-300">{r.expectedCost} Tkn</td>
                      <td className="p-3 text-center font-mono font-bold text-amber-300">{r.actualCost} Tkn</td>
                      <td className="p-3 text-center font-mono text-slate-200 whitespace-nowrap">
                        {r.before !== null && r.after !== null ? `${r.before} → ${r.after}` : '-'}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            r.isAnomaly
                              ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                              : r.auditStatus === 'BYPASS_ADMIN'
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                          }`}
                        >
                          {r.auditStatus}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: ATURAN SKP DRIVE */}
      {activeAdminTab === 'skp-drive-rules' && (
        <div className="max-w-4xl mx-auto glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-6">
          <div className="border-b border-sky-500/20 pb-3">
            <h3 className="text-xl font-bold text-sky-300 flex items-center gap-2">
              <i className="fa-solid fa-folder-tree text-amber-400" /> Aturan Auto-Create Folder SKP Drive (RHK 1–9)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Gunakan placeholder <code className="bg-slate-900 px-1.5 py-0.5 rounded text-amber-300">{'{TAHUN}'}</code> agar nama folder otomatis mengikuti tahun yang dipilih user.
            </p>
          </div>

          <form onSubmit={handleSaveSkpDriveRules} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-sky-300 mb-1">Tahun Default</label>
                <input
                  type="text"
                  value={skpDriveRules.tahunDefault}
                  onChange={(e) => setSkpDriveRules({ ...skpDriveRules, tahunDefault: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input font-mono font-bold text-amber-300"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-sky-300 mb-1">Template Folder Induk SKP Tahunan</label>
                <input
                  type="text"
                  value={skpDriveRules.rootFolderTemplate}
                  onChange={(e) => setSkpDriveRules({ ...skpDriveRules, rootFolderTemplate: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input font-bold text-emerald-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {skpDriveRules.rhkFolders.map((item, idx) => (
                <div key={item.no} className="p-3 rounded-xl bg-slate-900/80 border border-sky-500/20 space-y-1">
                  <span className="text-[10px] font-bold text-amber-400">RHK {item.no}</span>
                  <input
                    type="text"
                    value={item.nama}
                    onChange={(e) => handleChangeRhkFolderName(idx, e.target.value)}
                    className="w-full p-2 text-xs rounded-lg glossy-input text-slate-100 font-semibold"
                  />
                </div>
              ))}
            </div>

            <div className="p-4 rounded-2xl bg-sky-950/50 border border-sky-500/30 text-[11px] text-slate-300">
              <b className="text-sky-300 block mb-1">Preview Struktur (Tahun {skpDriveRules.tahunDefault || '2027'}):</b>
              <div className="font-mono text-emerald-300">
                📁 {(skpDriveRules.rootFolderTemplate || 'SKP TAHUNAN {TAHUN}').replace(/\{TAHUN\}/gi, skpDriveRules.tahunDefault || '2027')}
              </div>
              <div className="pl-4 font-mono text-slate-400 grid grid-cols-1 sm:grid-cols-3 gap-1 mt-1">
                {skpDriveRules.rhkFolders.map((r) => (
                  <div key={r.no}>↳ {r.nama.replace(/\{TAHUN\}/gi, skpDriveRules.tahunDefault || '2027')}</div>
                ))}
              </div>
            </div>

            <button type="submit" className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm shadow-xl">
              <i className="fa-solid fa-floppy-disk mr-2" /> Simpan Aturan Folder SKP Drive
            </button>
          </form>
        </div>
      )}

      {/* TAB: MASTER RHK */}
      {activeAdminTab === 'rhk-skp' && (
        <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-6">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-sky-500/20 pb-4">
            <div>
              <h3 className="text-xl font-bold text-sky-300 flex items-center gap-2">
                <i className="fa-solid fa-database text-sky-400 fa-3d-icon" /> Database Master RHK Semua Jabatan
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Total RHK Terdaftar: <b className="text-sky-300">{rhkList.length} Entri</b> | Tampil: <b className="text-amber-300">{filteredRhkDatabase.length} Data</b>
              </p>
              {rhkDbError && (
                <p className="text-[11px] font-mono text-rose-300 mt-1">
                  RTDB Error: {rhkDbError}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => exportJsonToExcel(filteredRhkDatabase, `Master_RHK_${selectedJabatanFilter}.xlsx`)}
                className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-3 py-2 rounded-xl text-xs flex items-center gap-1.5"
              >
                <i className="fa-solid fa-file-excel" /> Export Excel
              </button>
              <button
                type="button"
                onClick={handleClearAllRHK}
                className="bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-500/40 font-bold px-3 py-2 rounded-xl text-xs flex items-center gap-1.5"
              >
                <i className="fa-solid fa-trash-can" /> Kosongkan DB
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5">
              <label className="block text-xs font-bold text-sky-300 mb-1">Filter Berdasarkan Jabatan SDM</label>
              <select
                value={selectedJabatanFilter}
                onChange={(e) => setSelectedJabatanFilter(e.target.value)}
                className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold"
              >
                <option value="SEMUA JABATAN">SEMUA JABATAN (ALL)</option>
                {LIST_JABATAN_PKH.map((j) => (
                  <option key={j} value={j}>{j}</option>
                ))}
              </select>
            </div>
            <div className="md:col-span-7">
              <label className="block text-xs font-bold text-sky-300 mb-1">Cari Kata Kunci RHK / Laporan Harian</label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="Ketik kata kunci pencarian..."
                  value={searchQueryRHK}
                  onChange={(e) => setSearchQueryRHK(e.target.value)}
                  className="w-full p-3 pl-10 text-sm rounded-xl glossy-input"
                />
                <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-3.5 text-slate-400" />
              </div>
            </div>
          </div>

          <form onSubmit={handleAddSingleRhk} className="p-4 rounded-2xl bg-sky-950/40 border border-sky-500/30 space-y-3">
            <h4 className="text-xs font-bold text-sky-300">
              {editingRhkId ? 'Edit Entri RHK Selected' : 'Tambah Entri RHK Baru Manual'}
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <select
                  value={newRhkForm.jabatan}
                  onChange={(e) => setNewRhkForm({ ...newRhkForm, jabatan: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold"
                >
                  {LIST_JABATAN_PKH.map((j) => (
                    <option key={j} value={j}>{j}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-1">
                <input
                  type="text"
                  placeholder="No RHK"
                  value={newRhkForm.noRhk}
                  onChange={(e) => setNewRhkForm({ ...newRhkForm, noRhk: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl glossy-input"
                  required
                />
              </div>
              <div className="md:col-span-4">
                <input
                  type="text"
                  placeholder="Uraian Rencana Hasil Kerja (Parent RHK)..."
                  value={newRhkForm.rhk}
                  onChange={(e) => setNewRhkForm({ ...newRhkForm, rhk: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl glossy-input"
                  required
                />
              </div>
              <div className="md:col-span-4">
                <input
                  type="text"
                  placeholder="Pilihan Laporan Harian..."
                  value={newRhkForm.laporanHarian}
                  onChange={(e) => setNewRhkForm({ ...newRhkForm, laporanHarian: e.target.value })}
                  className="w-full p-2.5 text-xs rounded-xl glossy-input"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              {editingRhkId && (
                <button
                  type="button"
                  onClick={() => { setEditingRhkId(null); setNewRhkForm({ ...newRhkForm, rhk: '', laporanHarian: '' }); }}
                  className="px-3 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold"
                >
                  Batal Edit
                </button>
              )}
              <button type="submit" className="btn-3d-blue px-4 py-2 rounded-xl text-xs font-bold text-slate-950">
                {editingRhkId ? 'Update RHK' : '+ Simpan RHK Baru'}
              </button>
            </div>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar">
            <table className="w-full text-left text-xs text-slate-200">
              <thead className="bg-slate-900/95 text-sky-400 font-bold border-b border-sky-500/30">
                <tr>
                  <th className="p-3.5">Jabatan SDM</th>
                  <th className="p-3.5 text-center">No RHK</th>
                  <th className="p-3.5">Rencana Hasil Kerja (Parent RHK)</th>
                  <th className="p-3.5">Pilihan Laporan Harian Priority</th>
                  <th className="p-3.5 text-center">Target Tahunan</th>
                  <th className="p-3.5 text-center">Target Bulanan (Single)</th>
                  <th className="p-3.5 text-right">Aksi CRUD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredRhkDatabase.length > 0 ? (
                  filteredRhkDatabase.map((item) => (
                    <tr key={item.id} className="hover:bg-sky-500/10 transition-colors">
                      <td className="p-3.5 font-bold text-sky-300 whitespace-nowrap">{item.jabatan || item.role}</td>
                      <td className="p-3.5 text-center font-mono font-bold text-amber-300">{item.noRhk || 1}</td>
                      <td className="p-3.5 font-medium">{item.rhk}</td>
                      <td className="p-3.5 text-slate-300">{item.laporanHarian || item.rhk}</td>
                      <td className="p-3.5 text-center font-mono text-emerald-300 whitespace-nowrap">{item.targetTahunan || '12 laporan'}</td>
                      <td className="p-3.5 text-center font-mono font-bold text-sky-400 whitespace-nowrap">{item.targetBulanan || 1} / Bulan</td>
                      <td className="p-3.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => handleEditRHK(item)}
                          className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 border border-amber-500/40 rounded-lg font-bold text-[10px]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRHK(item.id)}
                          className="px-2 py-1 bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 border border-rose-500/40 rounded-lg font-bold text-[10px]"
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="7" className="p-8 text-center text-slate-500 font-medium">
                      Tidak ada data RHK yang sesuai filter. Unggah file `RHK_Gabungan_Jabatan UPDATE.xlsx` pada tab Upload.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: UPLOAD EXCEL */}
      {activeAdminTab === 'db-upload' && (
        <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-6">
          <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 flex items-center gap-2">
            <i className="fa-solid fa-cloud-arrow-up text-sky-400 fa-3d-icon" /> Upload Master Excel (Semua Jabatan Sekaligus)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-sky-300 mb-1">Kategori Database</label>
              <select value={selectedCategoryDB} onChange={(e) => setSelectedCategoryDB(e.target.value)} className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold">
                <option value="Master_RHK">Master RHK Kegiatan Priority</option>
                <option value="Database_Desa">Database Desa & Kecamatan</option>
                <option value="Master_Jabatan">Database Jabatan SDM</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-sky-300 mb-1">Mode Pemetaan Jabatan</label>
              <select value={targetRole} onChange={(e) => setTargetRole(e.target.value)} className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold">
                <option value="ALL_ROLES">✨ SEMUA JABATAN (Otomatis dari Berkas Excel)</option>
                {LIST_JABATAN_PKH.map((j) => (
                  <option key={j} value={j}>{j}</option>
                ))}
              </select>
            </div>
          </div>

          {uploadProgress.isUploading && (
            <div className="p-4 rounded-2xl bg-sky-950/60 border border-sky-400/40 space-y-2">
              <div className="flex justify-between items-center text-xs font-bold">
                <span className="text-sky-300">Memproses & Mengunggah Excel...</span>
                <span className="text-amber-300 font-mono">{uploadProgress.current} / {uploadProgress.total} ({uploadProgress.percentage}%)</span>
              </div>
              <div className="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden">
                <div className="h-full bg-gradient-to-r from-sky-500 to-emerald-400" style={{ width: `${uploadProgress.percentage}%` }} />
              </div>
            </div>
          )}

          <div className="p-5 rounded-2xl bg-sky-950/40 border border-sky-400/30 space-y-3">
            <h4 className="text-sm font-bold text-sky-300 flex items-center gap-2">
              <i className="fa-solid fa-file-excel text-emerald-400" /> Upload File Excel `RHK_Gabungan_Jabatan UPDATE.xlsx`
            </h4>
            <input
              type="file"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileUploadExcelRHK}
              disabled={uploadProgress.isUploading}
              className="block w-full text-xs text-slate-300 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-black file:bg-sky-500 file:text-slate-950 hover:file:bg-sky-400 cursor-pointer"
            />
          </div>

          <form onSubmit={handleUploadDatabaseText} className="space-y-4">
            <textarea
              rows="4"
              value={inputMasterData}
              onChange={(e) => setInputMasterData(e.target.value)}
              placeholder="Contoh:&#10;Melaksanakan supervisi Kebijakan Bantuan Sosial"
              className="w-full p-3 text-sm rounded-xl glossy-input font-mono"
            />
            <button type="submit" className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm shadow-xl">
              <i className="fa-solid fa-upload mr-2" /> Sync Manual ke Firebase Realtime
            </button>
          </form>
        </div>
      )}

      {/* TAB: USERS & KONFIRMASI WA */}
      {activeAdminTab === 'users' && (
        <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4">
          <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 flex items-center gap-2">
            <i className="fa-solid fa-users-gear text-sky-400 fa-3d-icon" /> Konfirmasi Pembayaran & Approval Token Realtime
          </h3>

          <div className="overflow-x-auto rounded-xl border border-sky-500/20 custom-scrollbar">
            <table className="w-full text-left text-xs text-slate-200">
              <thead className="bg-slate-900/90 text-sky-400 font-bold border-b border-sky-500/30">
                <tr>
                  <th className="p-3">Nama Pengguna & Email</th>
                  <th className="p-3">Jabatan</th>
                  <th className="p-3 text-center">Sisa Token</th>
                  <th className="p-3 text-left">Statistik (Beli & Pakai)</th>
                  <th className="p-3 text-center">Status Transaksi Pending</th>
                  <th className="p-3 text-right">Top-Up Direct</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {userList.map((u) => {
                  const pendingTx = transaksiList.find((t) => {
                    const st = String(t.status || '').toLowerCase();
                    return (
                      (t.email === u.email || t.userUid === u.uid) &&
                      (st.includes('pending') || st.includes('menunggu') || t.buktiTerkirim === true) &&
                      !st.includes('sukses') &&
                      !st.includes('disetujui') &&
                      !st.includes('ditolak')
                    );
                  });

                  const isHighlighted =
                    highlightedUid && (highlightedUid === u.uid || highlightedUid === u.email);

                  const userTx = transaksiList.filter(
                    (t) => (t.email === u.email || t.userUid === u.uid) && (t.status === 'Sukses' || t.status === 'Disetujui')
                  );
                  const totalBeliToken = userTx.reduce((acc, curr) => acc + (Number(curr.token) || 0), 0);
                  const totalBeliKali = userTx.length;
                  const totalGenerate = auditRows.filter(
                    (r) => r.isConsume && (r.userUid === u.uid || (u.email && r.email === u.email))
                  ).length || riwayatGlobal.filter(
                    (r) => r.uid === u.uid || (u.email && r.emailTarget === u.email)
                  ).length;

                  return (
                    <tr
                      key={u.uid}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-amber-500/20 ring-1 ring-inset ring-amber-400'
                          : pendingTx
                            ? 'bg-amber-500/5 hover:bg-amber-500/10'
                            : 'hover:bg-sky-500/5'
                      }`}
                    >
                      <td className="p-3 font-bold">
                        {u.nama}
                        <br />
                        <span className="text-[10px] text-slate-400 font-normal">{u.email}</span>
                      </td>
                      <td className="p-3 text-slate-300">{u.jabatanPKH || u.jabatanASN || '-'}</td>
                      <td className="p-3 text-center font-black text-sky-400 text-sm">{u.tokens ?? 0} Token</td>
                      <td className="p-3 text-left">
                        <div className="flex flex-col gap-1.5 text-[10px] text-slate-300 whitespace-nowrap">
                          <span className="bg-emerald-500/10 px-2 py-1.5 rounded border border-emerald-500/20 flex justify-between items-center gap-3">
                            <span><i className="fa-solid fa-cart-shopping text-emerald-400 mr-1" /> Beli Token</span>
                            <b className="text-emerald-300">{totalBeliKali}x ({totalBeliToken} Tkn)</b>
                          </span>
                          <span className="bg-rose-500/10 px-2 py-1.5 rounded border border-rose-500/20 flex justify-between items-center gap-3">
                            <span><i className="fa-solid fa-file-pdf text-rose-400 mr-1" /> Generate AI</span>
                            <b className="text-rose-300">{totalGenerate}x</b>
                          </span>
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        {pendingTx ? (
                          <div className="space-y-1">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 font-bold text-[10px]">
                              Pesanan {pendingTx.paketNama} (+{pendingTx.token} Token)
                            </span>
                            <br />
                            <button
                              type="button"
                              onClick={() => handleApproveToken(pendingTx.id, u.uid, pendingTx.token)}
                              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-3 py-1 rounded-lg text-[10px] shadow-lg"
                            >
                              <i className="fa-solid fa-circle-check mr-1" /> Konfirmasi Bayar & Tambah Token
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-500 font-semibold">Tidak Ada Transaksi Pending</span>
                        )}
                      </td>
                      <td className="p-3 text-right space-x-1 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleManualAddToken(u.uid, 10)}
                          className="px-2 py-1 bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 border border-sky-500/40 rounded-lg font-bold text-[10px]"
                        >
                          +10 Token
                        </button>
                        <button
                          type="button"
                          onClick={() => handleManualAddToken(u.uid, 50)}
                          className="px-2 py-1 bg-indigo-500/20 hover:bg-indigo-500/40 text-indigo-300 border border-indigo-500/40 rounded-lg font-bold text-[10px]"
                        >
                          +50 Token
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: KEUANGAN */}
      {activeAdminTab === 'keuangan' && (
        <div className="space-y-6">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <h3 className="text-xl font-bold text-sky-300 flex items-center gap-2">
              <i className="fa-solid fa-chart-line text-sky-400 fa-3d-icon" /> Analisa Pendapatan Keuangan & Penjualan Token
            </h3>
            <div className="flex gap-2">
              <select value={filterPeriode} onChange={(e) => setFilterPeriode(e.target.value)} className="p-2 text-xs rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold">
                <option value="Semua">Semua Waktu</option>
                <option value="Hari Ini">Hari Ini</option>
                <option value="Minggu Ini">Minggu Ini</option>
                <option value="Bulan Ini">Bulan Ini</option>
              </select>
              <button
                type="button"
                onClick={() => exportJsonToExcel(filteredTx, `Rekap_Keuangan_${filterPeriode}.xlsx`)}
                className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-3 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg"
              >
                <i className="fa-solid fa-file-excel" /> Export Excel
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="glossy-blue-card p-5 rounded-3xl border border-sky-500/30">
              <div className="text-xs text-slate-400 font-medium">Total Pendapatan Terkonfirmasi ({filterPeriode})</div>
              <div className="text-3xl font-black text-amber-300 mt-1">Rp {totalPendapatan.toLocaleString('id-ID')}</div>
            </div>
            <div className="glossy-blue-card p-5 rounded-3xl border border-sky-500/30">
              <div className="text-xs text-slate-400 font-medium">Total Token Terjual ({filterPeriode})</div>
              <div className="text-3xl font-black text-sky-400 mt-1">{totalTokenTerjual} Token</div>
            </div>
            <div className="glossy-blue-card p-5 rounded-3xl border border-sky-500/30">
              <div className="text-xs text-slate-400 font-medium">Rata-rata Transaksi Pembelian</div>
              <div className="text-3xl font-black text-emerald-300 mt-1">
                Rp{' '}
                {filteredTx.length > 0
                  ? Math.round(
                      totalPendapatan /
                        (filteredTx.filter((t) => t.status === 'Sukses' || t.status === 'Disetujui').length || 1)
                    ).toLocaleString('id-ID')
                  : 0}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: QRIS, WA & TARIF DINAMIS AUTO-MENU */}
      {activeAdminTab === 'qris-setting' && (
        <div className="max-w-6xl mx-auto glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-6">
          <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 flex items-center gap-2">
            <i className="fa-solid fa-sliders text-sky-400 fa-3d-icon" /> Pengaturan QRIS Gambar, WA Admin & Tarif Token Per Menu
          </h3>

          <form onSubmit={handleSavePaymentSettings} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
              <div>
                <label className="block text-xs font-bold text-sky-300 mb-1">Upload File Gambar Barcode QRIS</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleQrisImageUpload}
                  className="block w-full text-xs text-slate-300 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-black file:bg-sky-500 file:text-slate-950 hover:file:bg-sky-400 cursor-pointer"
                />
              </div>
              <div className="flex flex-col items-center">
                <span className="text-xs text-slate-400 mb-1 font-semibold">Preview Barcode QRIS:</span>
                {paymentSettings.qrisImageBase64 ? (
                  <img src={paymentSettings.qrisImageBase64} alt="QRIS Preview" className="w-36 h-36 object-contain rounded-xl border border-sky-400" />
                ) : (
                  <div className="w-36 h-36 rounded-xl bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-500 text-xs">Belum Ada Gambar</div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Nomor WhatsApp Admin (Format 62...)</label>
                <input
                  type="text"
                  value={paymentSettings.adminWaNumber}
                  onChange={(e) => setPaymentSettings({ ...paymentSettings, adminWaNumber: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Nama Bank / Rekening</label>
                <input
                  type="text"
                  value={paymentSettings.bankNama}
                  onChange={(e) => setPaymentSettings({ ...paymentSettings, bankNama: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">No. Rekening Bank</label>
                <input
                  type="text"
                  value={paymentSettings.rekeningNomor}
                  onChange={(e) => setPaymentSettings({ ...paymentSettings, rekeningNomor: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Atas Nama Pemilik Rekening</label>
                <input
                  type="text"
                  value={paymentSettings.rekeningAtasNama}
                  onChange={(e) => setPaymentSettings({ ...paymentSettings, rekeningAtasNama: e.target.value })}
                  className="w-full p-3 text-sm rounded-xl glossy-input"
                  required
                />
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-sky-500/20">
              <h4 className="text-sm font-bold text-cyan-300 flex items-center gap-2">
                <i className="fa-solid fa-coins text-amber-400" /> Tarif Token Otomatis Semua Menu (Bebas Diatur Admin)
              </h4>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {mergedMenus.map((m) => {
                  const rule = menuTokenRules[m.key] || m;
                  return (
                    <div key={m.key} className="p-4 rounded-2xl bg-slate-900/90 border border-cyan-500/25 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-white truncate">{m.label}</span>
                        <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 px-2.5 py-0.5 rounded shrink-0">
                          {m.key}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">Mode</label>
                          <select
                            value={rule.mode || 'flat'}
                            onChange={(e) => handleRuleChange(m.key, { mode: e.target.value })}
                            className="w-full h-10 px-2.5 text-xs rounded-xl glossy-input bg-slate-950 font-bold"
                          >
                            <option value="flat">Flat</option>
                            <option value="per_unit">Per Unit</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">Token</label>
                          <input
                            type="number"
                            min="0"
                            value={rule.cost ?? 0}
                            onChange={(e) => handleRuleChange(m.key, { cost: Number(e.target.value) })}
                            className="w-full h-10 px-2.5 text-xs rounded-xl glossy-input font-bold text-amber-300"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">Per X Unit</label>
                          <input
                            type="number"
                            min="1"
                            disabled={(rule.mode || 'flat') === 'flat'}
                            value={rule.unitSize ?? 1}
                            onChange={(e) => handleRuleChange(m.key, { unitSize: Number(e.target.value) })}
                            className="w-full h-10 px-2.5 text-xs rounded-xl glossy-input font-bold text-emerald-300 disabled:opacity-40"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-4 rounded-2xl bg-cyan-950/35 border border-cyan-400/30 grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-end">
                <input
                  type="text"
                  placeholder="key-menu (mis: rekap-bantuan)"
                  value={newMenuForm.key}
                  onChange={(e) => setNewMenuForm({ ...newMenuForm, key: e.target.value })}
                  className="h-10 px-3 text-xs rounded-xl glossy-input font-mono"
                />
                <input
                  type="text"
                  placeholder="Nama Menu Baru"
                  value={newMenuForm.label}
                  onChange={(e) => setNewMenuForm({ ...newMenuForm, label: e.target.value })}
                  className="h-10 px-3 text-xs rounded-xl glossy-input"
                />
                <select
                  value={newMenuForm.mode}
                  onChange={(e) => setNewMenuForm({ ...newMenuForm, mode: e.target.value })}
                  className="h-10 px-3 text-xs rounded-xl glossy-input bg-slate-900"
                >
                  <option value="flat">Flat</option>
                  <option value="per_unit">Per Unit</option>
                </select>
                <input
                  type="number"
                  min="0"
                  placeholder="Token"
                  value={newMenuForm.cost}
                  onChange={(e) => setNewMenuForm({ ...newMenuForm, cost: Number(e.target.value) })}
                  className="h-10 px-3 text-xs rounded-xl glossy-input text-amber-300 font-bold"
                />
                <button
                  type="button"
                  onClick={handleRegisterNewMenu}
                  className="h-10 px-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-xs"
                >
                  + Auto-Add Menu
                </button>
              </div>
            </div>

            <div className="space-y-3 pt-4 border-t border-sky-500/20">
              <h4 className="text-sm font-bold text-sky-300">Pengaturan Kustom Paket Token (Paket 1, 2, & 3)</h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {['paket1', 'paket2', 'paket3'].map((pKey, idx) => {
                  const pData = paymentSettings[pKey] || {
                    nama: `Paket ${idx + 1}`,
                    token: (idx + 1) * 10,
                    harga: (idx + 1) * 15000
                  };
                  return (
                    <div key={pKey} className="p-4 rounded-2xl bg-slate-900/90 border border-sky-500/30 space-y-3">
                      <b className="text-xs text-sky-400 block border-b border-slate-800 pb-1">Konfigurasi Paket {idx + 1}</b>
                      <div>
                        <label className="block text-[10px] text-slate-400">Nama Paket</label>
                        <input
                          type="text"
                          value={pData.nama}
                          onChange={(e) =>
                            setPaymentSettings({ ...paymentSettings, [pKey]: { ...pData, nama: e.target.value } })
                          }
                          className="w-full p-2 text-xs rounded-lg glossy-input"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400">Jumlah Token</label>
                        <input
                          type="number"
                          value={pData.token}
                          onChange={(e) =>
                            setPaymentSettings({
                              ...paymentSettings,
                              [pKey]: { ...pData, token: Number(e.target.value) }
                            })
                          }
                          className="w-full p-2 text-xs rounded-lg glossy-input font-bold text-sky-300"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400">Harga Paket (Rp)</label>
                        <input
                          type="number"
                          value={pData.harga}
                          onChange={(e) =>
                            setPaymentSettings({
                              ...paymentSettings,
                              [pKey]: { ...pData, harga: Number(e.target.value) }
                            })
                          }
                          className="w-full p-2 text-xs rounded-lg glossy-input font-bold text-amber-300"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              className="w-full btn-3d-blue py-4 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm shadow-xl mt-4"
            >
              <i className="fa-solid fa-floppy-disk mr-2" /> Simpan Semua Pengaturan QRIS, WA, Tarif & Paket Token
            </button>
          </form>
        </div>
      )}
    </div>
  );
}