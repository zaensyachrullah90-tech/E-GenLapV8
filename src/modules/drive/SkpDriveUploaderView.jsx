import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import JSZip from 'jszip';
import { db } from '../../config/firebase';
import { ref, update, get, push, onValue } from 'firebase/database';
import {
  consumeMenuTokens,
  refundMenuTokens,
  resolveUid,
  isSuperAdmin
} from '../../utils/tokenEngine';
import {
  getCachedUserDriveToken,
  requestUserDriveToken,
  clearCachedUserDriveToken,
  initSkpFoldersDirect,
  scanDriveContentsDirect,
  ensureSingleFolder,
  uploadFileAsOwner,
  updateDriveFileDirect,
  trashDriveFileDirect,
  resetDriveContentsDirect,
  stripDatesAndExtensions
} from '../../utils/googleDriveOauth';

const GAS_URL = 'https://script.google.com/macros/s/AKfycbxBe3YreOzUa4N-x9drTYCYHvzmzXFk2TSYmbJ6AXSIqxcfZAHqebv7N5Pk43iQYNzqdg/exec';
const BATCH_SIZE = 4;
const MAX_RETRY_PER_BATCH = 3;
const MAX_GAS_FALLBACK_BYTES = 12 * 1024 * 1024;
const RHK_BUCKETS = [
  'RHK 1', 'RHK 2', 'RHK 3', 'RHK 4', 'RHK 5',
  'RHK 6', 'RHK 7', 'RHK 8', 'RHK 9', 'LAIN-LAIN'
];

const getCurrentYearWita = () => {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Makassar',
      year: 'numeric'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    return y || String(new Date().getFullYear());
  } catch {
    return String(new Date().getFullYear());
  }
};

const MONTH_TOKENS = [
  { key: '01', label: '01. Januari', patterns: ['01', 'jan', 'januari'] },
  { key: '02', label: '02. Februari', patterns: ['02', 'feb', 'februari'] },
  { key: '03', label: '03. Maret', patterns: ['03', 'mar', 'maret'] },
  { key: '04', label: '04. April', patterns: ['04', 'apr', 'april'] },
  { key: '05', label: '05. Mei', patterns: ['05', 'mei', 'may'] },
  { key: '06', label: '06. Juni', patterns: ['06', 'jun', 'juni'] },
  { key: '07', label: '07. Juli', patterns: ['07', 'jul', 'juli'] },
  { key: '08', label: '08. Agustus', patterns: ['08', 'agu', 'ags', 'agustus'] },
  { key: '09', label: '09. September', patterns: ['09', 'sep', 'september'] },
  { key: '10', label: '10. Oktober', patterns: ['10', 'okt', 'oktober'] },
  { key: '11', label: '11. November', patterns: ['11', 'nov', 'nop', 'november'] },
  { key: '12', label: '12. Desember', patterns: ['12', 'des', 'dec', 'desember'] }
];

function sanitizeForFirebase(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirebase(item)).filter((item) => item !== undefined);
  }
  const clean = {};
  Object.keys(value).forEach((k) => {
    const v = sanitizeForFirebase(value[k]);
    if (v !== undefined) clean[k] = v;
  });
  return clean;
}

export default function SkpDriveUploaderView({ userProfile, ownerIdentity, setIsLoading, setActiveTab }) {
  const currentYear = useMemo(() => getCurrentYearWita(), []);

  const effectiveOwner = useMemo(() => {
    const uid = resolveUid(ownerIdentity) || resolveUid(userProfile) || '';
    return {
      uid,
      email: ownerIdentity?.email || userProfile?.ownerEmail || userProfile?.email || '',
      nama: ownerIdentity?.nama || userProfile?.ownerName || userProfile?.nama || 'User'
    };
  }, [ownerIdentity, userProfile]);

  const ownerKey = effectiveOwner.uid || effectiveOwner.email || '';

  const [oauthToken, setOauthToken] = useState(() => getCachedUserDriveToken(ownerKey, effectiveOwner.email));
  const [folderId, setFolderId] = useState('');
  const [tahunSkp, setTahunSkp] = useState(currentYear);
  const [availableYears, setAvailableYears] = useState([]);
  const [filesPerToken, setFilesPerToken] = useState(5);
  const [paymentSettings, setPaymentSettings] = useState({});
  const [remoteRules, setRemoteRules] = useState({});
  const [skpRules, setSkpRules] = useState({
    tahunDefault: currentYear,
    rootFolderTemplate: 'SKP TAHUNAN',
    rhkFolders: Array.from({ length: 9 }, (_, i) => ({ no: i + 1, nama: `RHK ${i + 1}` }))
  });

  const [activeSubTab, setActiveSubTab] = useState('upload');
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [uploadedFilesMeta, setUploadedFilesMeta] = useState([]);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [duplicateLogs, setDuplicateLogs] = useState([]);
  const [savedFolderLinks, setSavedFolderLinks] = useState([]);
  const [scanResult, setScanResult] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  const [tokenConfirmModal, setTokenConfirmModal] = useState(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [isResettingDrive, setIsResettingDrive] = useState(false);
  const [isDedupingDrive, setIsDedupingDrive] = useState(false);
  const [editingHistoryItem, setEditingHistoryItem] = useState(null);
  const [inlineRenameIdx, setInlineRenameIdx] = useState(null);
  const [inlineRenameValue, setInlineRenameValue] = useState('');

  const [resumeCheckpoint, setResumeCheckpoint] = useState(null);
  const isUploadingRef = useRef(false);
  const abortUploadRef = useRef(false);
  const autoScannedKeyRef = useRef('');

  const [driveContents, setDriveContents] = useState({
    scannedFolderName: '',
    scannedFolderUrl: '',
    totalFiles: 0,
    rhkCounts: { 'RHK 1': 0, 'RHK 2': 0, 'RHK 3': 0, 'RHK 4': 0, 'RHK 5': 0, 'RHK 6': 0, 'RHK 7': 0, 'RHK 8': 0, 'RHK 9': 0, 'LAIN-LAIN': 0 },
    folderSummary: [],
    files: []
  });
  const [filterRhkCrud, setFilterRhkCrud] = useState('ALL');
  const [searchCrud, setSearchCrud] = useState('');
  const [editingFile, setEditingFile] = useState(null);
  const [isScanningDrive, setIsScanningDrive] = useState(false);

  const [progressState, setProgressState] = useState({
    active: false, minimized: false, done: 0, total: 0,
    uploaded: 0, duplicateMoved: 0, failed: 0, percent: 0,
    currentFile: '', phase: ''
  });

  // Toast 3D Digital Modern (mendukung aksi konfirmasi langsung tanpa browser alert/confirm)
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const pushLoadingProgress = useCallback((payload) => {
    if (!setIsLoading) return;
    setIsLoading(payload || false);
  }, [setIsLoading]);

  const showToast = useCallback((type, title, message, options = {}) => {
    const duration = options.sticky ? 0 : (options.duration || 6500);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    const id = Date.now() + Math.random();
    setToast({
      id,
      type,
      title,
      message,
      duration,
      sticky: Boolean(options.sticky),
      actionLabel: options.actionLabel || '',
      actionTab: options.actionTab || '',
      confirmLabel: options.confirmLabel || '',
      cancelLabel: options.cancelLabel || 'Batal',
      onConfirm: options.onConfirm || null,
      onCancel: options.onCancel || null
    });
    if (duration > 0) {
      toastTimerRef.current = setTimeout(() => setToast(null), duration);
    }
  }, []);

  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

  const ensureOwnerDriveToken = useCallback(async (forcePrompt = false) => {
    if (!forcePrompt) {
      const cached = getCachedUserDriveToken(ownerKey, effectiveOwner.email);
      if (cached) {
        setOauthToken(cached);
        return cached;
      }
    }
    const token = await requestUserDriveToken({
      loginHint: effectiveOwner.email,
      ownerKey,
      prompt: forcePrompt ? 'consent' : ''
    });
    setOauthToken(token);
    return token;
  }, [ownerKey, effectiveOwner.email]);

  const extractFolderId = useCallback((input) => {
    if (!input) return '';
    if (input.includes('folders/')) {
      const parts = input.split('folders/');
      if (parts.length > 1) return parts[1].split(/[?&/]/)[0];
    }
    if (input.includes('id=')) {
      const parts = input.split('id=');
      if (parts.length > 1) return parts[1].split(/[?&/]/)[0];
    }
    return input.trim();
  }, []);

  const normalizedDriveLink = useMemo(() => {
    const cleanId = extractFolderId(folderId);
    return cleanId ? `https://drive.google.com/drive/folders/${cleanId}` : '';
  }, [folderId, extractFolderId]);

  const activeYear = useMemo(() => {
    const digits = String(tahunSkp || '').replace(/\D/g, '');
    return digits.length === 4 ? digits : currentYear;
  }, [tahunSkp, currentYear]);

  const driveDuplicateAnalysis = useMemo(() => {
    const groups = new Map();
    driveContents.files.forEach((f) => {
      const key = `${String(f.name || '').trim().toLowerCase()}__${Number(f.size) || 0}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    });
    const toDelete = [];
    groups.forEach((list) => {
      if (list.length > 1) {
        const sorted = list.slice().sort((a, b) => (Number(a.lastUpdated) || 0) - (Number(b.lastUpdated) || 0));
        for (let i = 1; i < sorted.length; i++) {
          toDelete.push(sorted[i]);
        }
      }
    });
    return {
      duplicateCount: toDelete.length,
      duplicateFiles: toDelete,
      duplicateIdSet: new Set(toDelete.map((x) => x.id))
    };
  }, [driveContents.files]);

  const getCheckpointStorageKey = useCallback(
    (uid, rootId, yr = activeYear) => `skp_resume_${encodeURIComponent(uid || ownerKey || 'anon')}_${rootId || 'default'}_${yr}`,
    [ownerKey, activeYear]
  );

  const normalizeName = (name) => String(name || '').trim().toLowerCase();

  const detectMonthLabel = useCallback((text) => {
    const s = String(text || '').toLowerCase();
    const numMatch = s.match(/(?:^|[/\s_-])(0[1-9]|1[0-2])[.\s_-](?:januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)/i);
    if (numMatch) {
      const found = MONTH_TOKENS.find((m) => m.key === numMatch[1]);
      if (found) return found.label;
    }
    for (const m of MONTH_TOKENS) {
      for (const p of m.patterns) {
        if (p.length >= 3 && new RegExp(`\\b${p}\\b`, 'i').test(s)) return m.label;
      }
    }
    return '00. Umum';
  }, []);

  const detectRhkFromNameAndPath = useCallback((fileName, relativePath) => {
    const rhkRegex = /\bRHK\s*[-_]?\s*([1-9])\b/i;
    const fileMatch = String(fileName || '').match(rhkRegex);
    if (fileMatch && fileMatch[1]) return { rhkNo: parseInt(fileMatch[1], 10), source: 'Nama File' };
    const pathMatch = String(relativePath || '').match(rhkRegex);
    if (pathMatch && pathMatch[1]) return { rhkNo: parseInt(pathMatch[1], 10), source: 'Folder Asal' };
    return { rhkNo: null, source: 'Tidak Terdeteksi' };
  }, []);

  const getRootFolderName = useCallback((yearOverride = null) => {
    const yr = String(yearOverride || activeYear).trim();
    const clean = stripDatesAndExtensions(skpRules.rootFolderTemplate || 'SKP TAHUNAN').toUpperCase();
    return clean.includes(yr) ? clean : `${clean} ${yr}`;
  }, [skpRules.rootFolderTemplate, activeYear]);

  const resolveSingleFolderName = useCallback((rhkNo, yearOverride = null) => {
    const yr = String(yearOverride || activeYear).trim();
    if (rhkNo) {
      const rule = skpRules.rhkFolders.find((r) => Number(r.no) === Number(rhkNo));
      const baseNum = rule?.no ? Number(rule.no) : Number(rhkNo);
      const customBase = stripDatesAndExtensions(rule?.nama || `RHK ${baseNum}`).replace(/\bTAHUN\b.*$/i, '').trim();
      const baseLabel = /^RHK\s*[1-9]$/i.test(customBase) ? `RHK ${baseNum}` : customBase.toUpperCase();
      return `${baseLabel} TAHUN ${yr}`;
    }
    return `LAIN-LAIN TAHUN ${yr}`;
  }, [skpRules.rhkFolders, activeYear]);

  const makeExactSignature = useCallback((name, size, yearOverride = null) => {
    const yr = String(yearOverride || activeYear).trim();
    return `${yr}__${normalizeName(name)}__${Number(size) || 0}`;
  }, [activeYear]);

  const extractYearsFromDriveData = useCallback((rawFiles = [], folderSummary = [], scannedFolderName = '') => {
    const yearSet = new Set();
    const rx = /\b(202\d|203\d)\b/g;
    const addFrom = (str) => {
      const matches = String(str || '').match(rx);
      if (matches) matches.forEach((y) => yearSet.add(y));
    };
    addFrom(scannedFolderName);
    (Array.isArray(folderSummary) ? folderSummary : []).forEach((fs) => addFrom(`${fs.name || ''} ${fs.label || ''}`));
    (Array.isArray(rawFiles) ? rawFiles : []).forEach((f) => addFrom(`${f.year || ''} ${f.folderName || ''} ${f.path || ''}`));
    return Array.from(yearSet).sort((a, b) => Number(b) - Number(a));
  }, []);

  const computeAccurateDriveStats = useCallback((rawFiles = [], folderSummary = [], targetYear = activeYear) => {
    const counts = {
      'RHK 1': 0, 'RHK 2': 0, 'RHK 3': 0, 'RHK 4': 0, 'RHK 5': 0,
      'RHK 6': 0, 'RHK 7': 0, 'RHK 8': 0, 'RHK 9': 0, 'LAIN-LAIN': 0
    };

    const filteredByYear = (Array.isArray(rawFiles) ? rawFiles : []).filter((f) => {
      const yrText = `${f.year || ''} ${f.tahun || ''} ${f.path || ''} ${f.folderName || ''} ${f.name || ''}`;
      const matchYears = yrText.match(/\b(202\d|203\d)\b/g);
      if (!matchYears || matchYears.length === 0) return true;
      return matchYears.includes(String(targetYear));
    });

    const normalizedFiles = filteredByYear.map((f) => {
      let bucket = f.rhkBucket;
      if (!RHK_BUCKETS.includes(bucket)) {
        const det = detectRhkFromNameAndPath(f.name, `${f.path || ''} ${f.folderName || ''}`);
        bucket = det.rhkNo ? `RHK ${det.rhkNo}` : 'LAIN-LAIN';
      }
      counts[bucket] = (counts[bucket] || 0) + 1;
      const monthLabel = f.monthLabel || detectMonthLabel(`${f.path || ''} ${f.folderName || ''} ${f.name || ''}`);
      return {
        ...f,
        size: Number(f.size) || 0,
        year: f.year || targetYear,
        rhkBucket: bucket,
        monthLabel
      };
    });

    const summaryWithExactCounts = (Array.isArray(folderSummary) ? folderSummary : []).map((fs) => {
      const bucket = RHK_BUCKETS.includes(fs.bucket)
        ? fs.bucket
        : detectRhkFromNameAndPath(fs.name || fs.label || '', '').rhkNo
          ? `RHK ${detectRhkFromNameAndPath(fs.name || fs.label || '', '').rhkNo}`
          : 'LAIN-LAIN';
      return {
        folderId: fs.folderId || '',
        label: fs.label || fs.name || resolveSingleFolderName(bucket === 'LAIN-LAIN' ? null : bucket.replace('RHK ', ''), targetYear),
        name: fs.name || fs.label || resolveSingleFolderName(bucket === 'LAIN-LAIN' ? null : bucket.replace('RHK ', ''), targetYear),
        bucket,
        fileCount: Number(bucket !== 'LAIN-LAIN' ? counts[bucket] : (fs.fileCount ?? 0)) || 0,
        url: fs.url || fs.link || '',
        link: fs.link || fs.url || ''
      };
    });

    return { totalFiles: normalizedFiles.length, rhkCounts: counts, folderSummary: summaryWithExactCounts, files: normalizedFiles };
  }, [activeYear, detectRhkFromNameAndPath, detectMonthLabel, resolveSingleFolderName]);

  const mergeFolderLinks = useCallback((incomingLinks = [], rootId = '', rootName = '', replaceExisting = false, targetYear = activeYear) => {
    const map = new Map();
    if (!replaceExisting) {
      savedFolderLinks.forEach((item) => { if (item?.link) map.set(normalizeName(item.label || item.link), item); });
    }
    if (rootId) {
      const rootUrl = `https://drive.google.com/drive/folders/${rootId}`;
      map.set(normalizeName(rootName || `SKP TAHUNAN ${targetYear}`), {
        label: rootName || `SKP TAHUNAN ${targetYear}`,
        link: rootUrl,
        folderId: rootId,
        isRoot: true,
        fileCount: 0,
        tahun: targetYear,
        updatedAt: Date.now()
      });
    }
    (Array.isArray(incomingLinks) ? incomingLinks : []).forEach((item) => {
      if (!item?.link) return;
      const label = item.label || item.name || `LAIN-LAIN TAHUN ${targetYear}`;
      map.set(normalizeName(label), {
        label,
        link: item.link,
        folderId: item.folderId || extractFolderId(item.link) || '',
        isRoot: Boolean(item.isRoot),
        fileCount: typeof item.fileCount === 'number' ? item.fileCount : 0,
        tahun: targetYear,
        updatedAt: Date.now()
      });
    });

    const list = Array.from(map.values());
    list.sort((a, b) => {
      if (a.isRoot && !b.isRoot) return -1;
      if (!a.isRoot && b.isRoot) return 1;
      return String(a.label).localeCompare(String(b.label));
    });
    return sanitizeForFirebase(list);
  }, [savedFolderLinks, activeYear, extractFolderId]);

  const appendDuplicateLogs = useCallback(async (entries = []) => {
    if (!entries.length) return;
    const stamped = entries.map((e, i) => ({
      id: `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
      name: e.name || 'File',
      size: Number(e.size) || 0,
      action: e.action || 'DIABAIKAN_ANTI_GANDA',
      reason: e.reason || 'Nama file dan ukuran sama persis',
      rhk: e.rhk || 'LAIN-LAIN',
      folderName: e.folderName || '',
      monthLabel: e.monthLabel || '00. Umum',
      tahun: activeYear,
      timestamp: Date.now()
    }));

    setDuplicateLogs((prev) => {
      const next = [...stamped, ...prev].slice(0, 300);
      if (effectiveOwner.uid) {
        update(ref(db, `users/${effectiveOwner.uid}`), sanitizeForFirebase({ skpDuplicateLogs: next }))
          .catch((err) => console.warn('Sync skpDuplicateLogs gagal:', err));
      }
      return next;
    });
  }, [effectiveOwner.uid, activeYear]);

  useEffect(() => {
    if (effectiveOwner.uid) {
      get(ref(db, `users/${effectiveOwner.uid}`)).then((snap) => {
        if (snap.exists()) {
          const data = snap.val();
          setFolderId(data.driveFolderId || '');
          if (Array.isArray(data.skpDriveHistory)) setUploadHistory(data.skpDriveHistory);
          if (Array.isArray(data.skpUploadedFiles)) setUploadedFilesMeta(data.skpUploadedFiles);
          if (Array.isArray(data.skpDuplicateLogs)) setDuplicateLogs(data.skpDuplicateLogs);
          if (Array.isArray(data.skpFolderLinks)) setSavedFolderLinks(data.skpFolderLinks);
        }
      }).catch((err) => console.warn('Load user SKP data gagal:', err));
    }

    const unsubPay = onValue(ref(db, 'settings/payment'), (snap) => {
      if (snap.exists()) {
        const val = snap.val() || {};
        setPaymentSettings(val);
        if (val.filesPerTokenSkpDrive) setFilesPerToken(Math.max(1, Number(val.filesPerTokenSkpDrive)));
      }
    });

    const unsubRules = onValue(ref(db, 'settings/skpDriveRules'), (snap) => {
      if (snap.exists()) {
        const val = snap.val();
        setSkpRules((prev) => ({
          ...prev,
          ...val,
          rhkFolders: Array.isArray(val.rhkFolders) && val.rhkFolders.length > 0 ? val.rhkFolders : prev.rhkFolders
        }));
      }
    });

    const unsubMenuRules = onValue(ref(db, 'settings/menuTokenRules'), (snap) => {
      setRemoteRules(snap.exists() ? snap.val() || {} : {});
    });

    return () => { unsubPay(); unsubRules(); unsubMenuRules(); };
  }, [effectiveOwner.uid]);

  useEffect(() => {
    const rootId = extractFolderId(folderId);
    if (!rootId) { setResumeCheckpoint(null); return; }
    try {
      const raw = localStorage.getItem(getCheckpointStorageKey(effectiveOwner.uid, rootId, activeYear));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.remainingSignatures?.length > 0) setResumeCheckpoint(parsed);
        else setResumeCheckpoint(null);
      } else setResumeCheckpoint(null);
    } catch { setResumeCheckpoint(null); }
  }, [folderId, effectiveOwner.uid, getCheckpointStorageKey, extractFolderId, activeYear]);

  const copyToClipboard = (text, keyLabel) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(keyLabel);
    showToast('info', 'Link Tersalin', `Link "${keyLabel}" berhasil disalin ke clipboard.`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const checkDuplicateInFolder = useCallback((name, size, _folderName, driveFilesOverride = null, metaOverride = null) => {
    const sig = makeExactSignature(name, size, activeYear);
    const metaList = metaOverride || uploadedFilesMeta;
    const driveList = driveFilesOverride || driveContents.files;

    const foundInDrive = driveList.find((f) => makeExactSignature(f.name, f.size, activeYear) === sig);
    if (foundInDrive) {
      return { dup: true, source: `Sudah ada di Drive ${activeYear} (${foundInDrive.folderName || 'Root'})` };
    }
    const inMeta = metaList.some((m) => makeExactSignature(m.name, m.size, m.tahun || activeYear) === sig);
    if (inMeta) return { dup: true, source: `Sudah ada di riwayat ${activeYear}` };
    return { dup: false, source: null };
  }, [uploadedFilesMeta, driveContents.files, makeExactSignature, activeYear]);

  const getFileExt = (name) => {
    const parts = String(name || '').split('.');
    return parts.length > 1 ? parts.pop().toUpperCase() : 'LAINNYA';
  };

  const buildQueueItem = useCallback((name, size, mimeType, relativePath, rawFile = null, base64Direct = null, driveFilesOverride = null, forceDuplicate = false) => {
    const detection = detectRhkFromNameAndPath(name, relativePath);
    const rhkBucket = detection.rhkNo ? `RHK ${detection.rhkNo}` : 'LAIN-LAIN';
    const monthLabel = detectMonthLabel(`${relativePath || ''} ${name || ''}`);
    const singleFolderName = resolveSingleFolderName(detection.rhkNo, activeYear);
    const dupCheck = forceDuplicate
      ? { dup: true, source: 'Duplikat dalam batch (nama & ukuran sama persis)' }
      : checkDuplicateInFolder(name, size, singleFolderName, driveFilesOverride);

    return {
      signature: makeExactSignature(name, size, activeYear),
      name,
      size: Number(size) || 0,
      ext: getFileExt(name),
      mimeType: mimeType || 'application/octet-stream',
      relativePath: relativePath || name,
      rhkNo: detection.rhkNo,
      rhkBucket,
      monthLabel,
      year: activeYear,
      folderName: singleFolderName,
      source: detection.source,
      subfolders: [singleFolderName],
      isDuplicate: dupCheck.dup,
      duplicateSource: dupCheck.source,
      rawFile,
      base64Direct
    };
  }, [detectRhkFromNameAndPath, detectMonthLabel, resolveSingleFolderName, activeYear, checkDuplicateInFolder, makeExactSignature]);

  const handleScanDriveContents = useCallback(async (silent = false, overrideFolderId = null, yearOverride = null) => {
    const rootId = extractFolderId(overrideFolderId || folderId);
    const targetYear = String(yearOverride || activeYear).trim();
    if (!rootId) {
      if (!silent) showToast('warning', 'ID Kosong', 'Masukkan Link atau ID Folder Google Drive terlebih dahulu.');
      return null;
    }

    const expectedRootName = getRootFolderName(targetYear);
    setIsScanningDrive(true);
    try {
      const token = getCachedUserDriveToken(ownerKey, effectiveOwner.email) || oauthToken;
      let res;
      if (token) {
        res = await scanDriveContentsDirect(token, rootId, expectedRootName);
      } else {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'SCAN_DRIVE_CONTENTS',
            folderId: rootId,
            rootFolderName: expectedRootName,
            tahunSkp: targetYear,
            userUid: effectiveOwner.uid,
            userEmail: effectiveOwner.email,
            ownerUid: effectiveOwner.uid,
            ownerEmail: effectiveOwner.email
          })
        });
        res = await response.json();
      }
      if (res.status !== 'success') throw new Error(res.message || 'Gagal scan Drive');

      const scannedUrl = res.scannedFolderUrl || `https://drive.google.com/drive/folders/${rootId}`;
      const scannedName = res.scannedFolderName || expectedRootName;

      const detectedYears = Array.isArray(res.availableYears) && res.availableYears.length > 0
        ? res.availableYears.map(String).sort((a, b) => Number(b) - Number(a))
        : extractYearsFromDriveData(res.files || [], res.folderSummary || [], scannedName);

      if (detectedYears.length > 0) {
        setAvailableYears(detectedYears);
      }

      const effectiveYear = (detectedYears.length > 0 && !detectedYears.includes(targetYear))
        ? detectedYears[0]
        : targetYear;

      if (effectiveYear !== tahunSkp && detectedYears.length > 0) {
        setTahunSkp(effectiveYear);
      }

      const stats = computeAccurateDriveStats(res.files || [], res.folderSummary || [], effectiveYear);

      setDriveContents({
        scannedFolderName: scannedName,
        scannedFolderUrl: scannedUrl,
        totalFiles: stats.totalFiles,
        rhkCounts: stats.rhkCounts,
        folderSummary: stats.folderSummary,
        files: stats.files
      });

      const linksFromSummary = stats.folderSummary.map((fs) => ({
        label: fs.label || fs.name || resolveSingleFolderName(fs.bucket === 'LAIN-LAIN' ? null : fs.bucket.replace('RHK ', ''), effectiveYear),
        link: fs.url || fs.link || scannedUrl,
        folderId: fs.folderId || rootId,
        fileCount: Number(fs.fileCount) || 0,
        isRoot: false
      }));

      const mergedLinks = mergeFolderLinks(
        res.rhkLinks?.length ? res.rhkLinks : linksFromSummary,
        res.rootFolderId || rootId,
        scannedName,
        true,
        effectiveYear
      );
      setSavedFolderLinks(mergedLinks);

      const syncedMeta = stats.files.map((f) => ({
        name: f.name,
        size: Number(f.size) || 0,
        tahun: effectiveYear,
        rhkBucket: f.rhkBucket || 'LAIN-LAIN',
        folderName: f.folderName || scannedName,
        monthLabel: f.monthLabel || '00. Umum',
        driveId: f.id
      }));
      setUploadedFilesMeta(syncedMeta);

      if (effectiveOwner.uid) {
        await update(
          ref(db, `users/${effectiveOwner.uid}`),
          sanitizeForFirebase({
            skpUploadedFiles: syncedMeta,
            skpFolderLinks: mergedLinks,
            skpRootFolderName: scannedName,
            [`skpFolderOwnerMap/${rootId}`]: {
              ownerUid: effectiveOwner.uid,
              ownerEmail: effectiveOwner.email,
              updatedAt: Date.now()
            }
          })
        ).catch((err) => console.warn('Sync metadata Drive gagal:', err));
      }

      if (!silent) {
        showToast('success', `Drive ${effectiveYear} Tersinkron`, `${stats.totalFiles} file & ${mergedLinks.length} link folder cocok dengan Drive.`);
      }
      return { driveFiles: stats.files, mergedLinks, folderSummary: stats.folderSummary };
    } catch (err) {
      if (!silent) showToast('error', 'Gagal Scan Drive', err.message);
      return null;
    } finally {
      setIsScanningDrive(false);
    }
  }, [extractFolderId, folderId, activeYear, tahunSkp, getRootFolderName, ownerKey, effectiveOwner, oauthToken, extractYearsFromDriveData, computeAccurateDriveStats, resolveSingleFolderName, mergeFolderLinks, showToast]);

  useEffect(() => {
    const cleanId = extractFolderId(folderId);
    const key = `${cleanId}__${activeYear}`;
    if (!cleanId || autoScannedKeyRef.current === key) return;
    autoScannedKeyRef.current = key;
    handleScanDriveContents(true, cleanId, activeYear);
  }, [folderId, activeYear, extractFolderId, handleScanDriveContents]);

  const handleSelectYear = useCallback(async (yr) => {
    const cleanYr = String(yr || '').replace(/\D/g, '').slice(0, 4);
    if (!cleanYr) return;
    setTahunSkp(cleanYr);
    const cleanId = extractFolderId(folderId);
    if (cleanId) {
      autoScannedKeyRef.current = `${cleanId}__${cleanYr}`;
      await handleScanDriveContents(false, cleanId, cleanYr);
    }
  }, [extractFolderId, folderId, handleScanDriveContents]);

  const executeDeleteDuplicatesInDrive = useCallback(async () => {
    const rootId = extractFolderId(folderId);
    if (!rootId || driveDuplicateAnalysis.duplicateCount === 0) return;

    setIsDedupingDrive(true);
    pushLoadingProgress({
      active: true,
      text: 'Menghapus File Duplikat di Google Drive...',
      stepLabel: `${driveDuplicateAnalysis.duplicateCount} file ganda`,
      progress: 30
    });

    try {
      const token = getCachedUserDriveToken(ownerKey, effectiveOwner.email) || oauthToken;
      let deletedCount = 0;

      if (token) {
        for (let i = 0; i < driveDuplicateAnalysis.duplicateFiles.length; i++) {
          const dupFile = driveDuplicateAnalysis.duplicateFiles[i];
          await trashDriveFileDirect(token, dupFile.id);
          deletedCount++;
          pushLoadingProgress({
            active: true,
            text: `Menghapus duplikat (${deletedCount}/${driveDuplicateAnalysis.duplicateCount})...`,
            stepLabel: dupFile.name,
            progress: Math.round((deletedCount / driveDuplicateAnalysis.duplicateCount) * 100)
          });
        }
      } else {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'DEDUPLICATE_DRIVE_FILES',
            folderId: rootId,
            rootFolderName: getRootFolderName(activeYear),
            tahunSkp: activeYear,
            userUid: effectiveOwner.uid,
            userEmail: effectiveOwner.email
          })
        });
        const res = await response.json();
        if (res.status !== 'success') throw new Error(res.message || 'Gagal hapus duplikat');
        deletedCount = Number(res.deletedCount) || 0;
      }

      showToast('success', 'Duplikat Dibersihkan', `${deletedCount} file duplikat dipindahkan ke Trash. 1 file asli tetap aman.`);
      await handleScanDriveContents(true, rootId, activeYear);
    } catch (err) {
      showToast('error', 'Gagal Hapus Duplikat', err.message);
    } finally {
      setIsDedupingDrive(false);
      pushLoadingProgress(false);
    }
  }, [extractFolderId, folderId, driveDuplicateAnalysis, pushLoadingProgress, ownerKey, effectiveOwner, oauthToken, getRootFolderName, activeYear, showToast, handleScanDriveContents]);

  const handleDeleteDuplicatesInDrive = () => {
    const rootId = extractFolderId(folderId);
    if (!rootId) return showToast('warning', 'ID Kosong', 'Masukkan ID / Link Folder Google Drive terlebih dahulu.');
    if (driveDuplicateAnalysis.duplicateCount === 0) {
      return showToast('info', 'Tidak Ada Duplikat', `Tidak ditemukan file duplikat (nama & ukuran sama persis) di tahun ${activeYear}.`);
    }

    showToast(
      'warning',
      `Konfirmasi Hapus ${driveDuplicateAnalysis.duplicateCount} Duplikat`,
      'Pindahkan salinan ganda (nama & ukuran sama persis) ke Trash Google Drive? 1 file asli tetap disimpan.',
      {
        sticky: true,
        confirmLabel: 'Ya, Pindahkan ke Trash',
        cancelLabel: 'Batal',
        onConfirm: () => {
          setToast(null);
          executeDeleteDuplicatesInDrive();
        }
      }
    );
  };

  const executeDeleteDriveFile = useCallback(async (fileObj) => {
    const rootId = extractFolderId(folderId);
    if (!rootId || !fileObj?.id) return;

    pushLoadingProgress({ active: true, text: 'Menghapus File...', stepLabel: fileObj.name, progress: 50 });
    try {
      const token = getCachedUserDriveToken(ownerKey, effectiveOwner.email) || oauthToken;
      if (token) {
        await trashDriveFileDirect(token, fileObj.id);
      } else {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'DELETE_FILE', folderId: rootId, fileId: fileObj.id,
            userUid: effectiveOwner.uid, userEmail: effectiveOwner.email
          })
        });
        const res = await response.json();
        if (res.status !== 'success') throw new Error(res.message);
      }
      showToast('success', 'Terhapus', `${fileObj.name} dipindahkan ke Trash.`);
      await handleScanDriveContents(true, rootId, activeYear);
    } catch (err) {
      showToast('error', 'Gagal Hapus', err.message);
    } finally {
      pushLoadingProgress(false);
    }
  }, [extractFolderId, folderId, pushLoadingProgress, ownerKey, effectiveOwner, oauthToken, showToast, handleScanDriveContents, activeYear]);

  const handleDeleteDriveFile = (fileObj) => {
    if (!fileObj?.id) return;
    showToast(
      'warning',
      'Hapus File ke Trash?',
      `File "${fileObj.name}" akan dipindahkan ke Trash Google Drive.`,
      {
        sticky: true,
        confirmLabel: 'Hapus',
        cancelLabel: 'Batal',
        onConfirm: () => {
          setToast(null);
          executeDeleteDriveFile(fileObj);
        }
      }
    );
  };

  const handleResetAllDrive = async (e) => {
    e.preventDefault();
    const rootId = extractFolderId(folderId);
    if (!rootId) return showToast('warning', 'ID Kosong', 'Masukkan ID / Link Folder Google Drive.');
    if (resetConfirmText.trim().toUpperCase() !== 'RESET') {
      return showToast('warning', 'Konfirmasi Kurang', 'Ketik RESET untuk menghapus seluruh isi Drive.');
    }

    setIsResettingDrive(true);
    pushLoadingProgress({ active: true, text: 'RESET TOTAL GOOGLE DRIVE...', stepLabel: 'Menghapus seluruh isi Drive', progress: 40 });

    try {
      const token = getCachedUserDriveToken(ownerKey, effectiveOwner.email) || oauthToken;
      let res;
      if (token) {
        res = await resetDriveContentsDirect(token, rootId);
      } else {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'RESET_DRIVE_CONTENTS', folderId: rootId,
            userUid: effectiveOwner.uid, userEmail: effectiveOwner.email
          })
        });
        res = await response.json();
      }
      if (res.status !== 'success') throw new Error(res.message || 'Gagal reset Drive');

      setDriveContents((prev) => ({
        ...prev, totalFiles: 0,
        rhkCounts: { 'RHK 1': 0, 'RHK 2': 0, 'RHK 3': 0, 'RHK 4': 0, 'RHK 5': 0, 'RHK 6': 0, 'RHK 7': 0, 'RHK 8': 0, 'RHK 9': 0, 'LAIN-LAIN': 0 },
        folderSummary: [], files: []
      }));
      setAvailableYears([]);
      setUploadedFilesMeta([]);
      setSelectedFiles([]);
      setScanResult(null);
      localStorage.removeItem(getCheckpointStorageKey(effectiveOwner.uid, rootId, activeYear));
      setResumeCheckpoint(null);

      const rootOnlyLink = mergeFolderLinks([], rootId, getRootFolderName(activeYear), true, activeYear);
      setSavedFolderLinks(rootOnlyLink);

      if (effectiveOwner.uid) {
        await update(ref(db, `users/${effectiveOwner.uid}`), sanitizeForFirebase({ skpUploadedFiles: [], skpFolderLinks: rootOnlyLink }));
        await push(ref(db, 'usage_logs'), sanitizeForFirebase({
          userUid: effectiveOwner.uid, ownerIdentity: effectiveOwner, nama: effectiveOwner.nama, email: effectiveOwner.email,
          menu: 'SKP Drive (RESET TOTAL)',
          keterangan: `Reset Drive ${rootId}: ${res.deletedFilesCount ?? 0} file & ${res.deletedFoldersCount ?? 0} folder ke Trash`,
          cost: 0, status: 'RESET_DRIVE', timestamp: Date.now()
        }));
      }

      setResetModalOpen(false);
      setResetConfirmText('');
      showToast('success', 'Reset Drive Selesai', `${res.deletedFilesCount ?? 0} file & ${res.deletedFoldersCount ?? 0} folder dipindah ke Trash.`);
    } catch (err) {
      showToast('error', 'Gagal Reset Drive', err.message);
    } finally {
      setIsResettingDrive(false);
      pushLoadingProgress(false);
    }
  };

  const handleSaveEditDriveFile = async (e) => {
    e.preventDefault();
    const rootId = extractFolderId(folderId);
    if (!editingFile?.id || !rootId) return;

    pushLoadingProgress({ active: true, text: 'Menyimpan Perubahan File...', stepLabel: editingFile.newName, progress: 55 });
    try {
      const token = getCachedUserDriveToken(ownerKey, effectiveOwner.email) || oauthToken;
      if (token) {
        await updateDriveFileDirect(token, editingFile.id, {
          newName: editingFile.newName,
          targetFolderId: editingFile.targetFolderId || ''
        });
      } else {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'UPDATE_FILE', folderId: rootId, fileId: editingFile.id,
            newName: editingFile.newName, targetFolderId: editingFile.targetFolderId || '',
            userUid: effectiveOwner.uid, userEmail: effectiveOwner.email
          })
        });
        const res = await response.json();
        if (res.status !== 'success') throw new Error(res.message);
      }

      setEditingFile(null);
      showToast('success', 'Tersimpan di Drive', 'Nama / folder file berhasil diperbarui.');
      await handleScanDriveContents(true, rootId, activeYear);
    } catch (err) {
      showToast('error', 'Gagal Update', err.message);
    } finally {
      pushLoadingProgress(false);
    }
  };

  const handleSaveHistoryRename = async (e) => {
    e.preventDefault();
    if (!editingHistoryItem) return;
    const nextLogs = duplicateLogs.map((item) =>
      item.id === editingHistoryItem.id ? { ...item, name: editingHistoryItem.newName.trim() } : item
    );
    setDuplicateLogs(nextLogs);
    if (effectiveOwner.uid) {
      await update(ref(db, `users/${effectiveOwner.uid}`), sanitizeForFirebase({ skpDuplicateLogs: nextLogs }));
    }
    setEditingHistoryItem(null);
    showToast('success', 'Nama Diperbarui', 'Nama file di riwayat berhasil diganti.');
  };

  const handleRenameQueueItem = (idx, newName) => {
    const trimmed = String(newName || '').trim();
    if (!trimmed) return;
    setSelectedFiles((prev) => prev.map((f, i) => {
      if (i !== idx) return f;
      const det = detectRhkFromNameAndPath(trimmed, f.relativePath);
      const rhkBucket = det.rhkNo ? `RHK ${det.rhkNo}` : 'LAIN-LAIN';
      const monthLabel = detectMonthLabel(`${f.relativePath} ${trimmed}`);
      const singleFolderName = resolveSingleFolderName(det.rhkNo, activeYear);
      return {
        ...f,
        name: trimmed,
        ext: getFileExt(trimmed),
        rhkNo: det.rhkNo,
        rhkBucket,
        monthLabel,
        folderName: singleFolderName,
        subfolders: [singleFolderName],
        signature: makeExactSignature(trimmed, f.size, activeYear)
      };
    }));
    setInlineRenameIdx(null);
    setInlineRenameValue('');
    showToast('info', 'Nama Diganti', `Nama file diubah menjadi "${trimmed}".`);
  };

  const handleSaveDriveSettings = async (e) => {
    e.preventDefault();
    const cleanId = extractFolderId(folderId);
    if (!cleanId) return showToast('warning', 'ID Kosong', 'Masukkan Link atau ID Folder Google Drive.');

    try {
      const mergedLinks = mergeFolderLinks([], cleanId, getRootFolderName(activeYear), false, activeYear);
      setSavedFolderLinks(mergedLinks);
      autoScannedKeyRef.current = `${cleanId}__${activeYear}`;

      if (effectiveOwner.uid) {
        await update(ref(db, `users/${effectiveOwner.uid}`), sanitizeForFirebase({
          driveFolderId: folderId,
          skpFolderLinks: mergedLinks,
          [`skpFolderOwnerMap/${cleanId}`]: {
            ownerUid: effectiveOwner.uid,
            ownerEmail: effectiveOwner.email,
            updatedAt: Date.now()
          }
        }));
      }
      showToast('success', 'Tersimpan', `ID Google Drive tersimpan & auto-sync tahun ${activeYear}.`);
      await handleScanDriveContents(true, cleanId, activeYear);
    } catch (err) {
      showToast('error', 'Gagal Simpan', err.message);
    }
  };

  const scanStats = useMemo(() => {
    const byExt = {};
    let newCount = 0;
    let dupeCount = 0;
    let totalBytes = 0;

    selectedFiles.forEach((f) => {
      byExt[f.ext] = (byExt[f.ext] || 0) + 1;
      totalBytes += Number(f.size) || 0;
      if (f.isDuplicate) dupeCount++;
      else newCount++;
    });

    return {
      total: selectedFiles.length,
      newCount,
      dupeCount,
      byExt,
      totalMB: (totalBytes / (1024 * 1024)).toFixed(2),
      estimatedTokens: newCount > 0 ? Math.ceil(newCount / filesPerToken) : 0
    };
  }, [selectedFiles, filesPerToken]);

  const filteredCrudFiles = useMemo(() => {
    return driveContents.files.filter((f) => {
      const matchRhk = filterRhkCrud === 'ALL' || f.rhkBucket === filterRhkCrud;
      const q = searchCrud.toLowerCase();
      const matchQ = !q || f.name.toLowerCase().includes(q) || (f.folderName || '').toLowerCase().includes(q);
      return matchRhk && matchQ;
    });
  }, [driveContents.files, filterRhkCrud, searchCrud]);

  const applyQueueWithFolderDedup = async (rawItems, latestDriveFiles = null) => {
    const seenInBatch = new Set();
    const queue = [];
    const dupEntries = [];

    for (const item of rawItems) {
      const det = detectRhkFromNameAndPath(item.name, item.relativePath);
      const rhkBucket = det.rhkNo ? `RHK ${det.rhkNo}` : 'LAIN-LAIN';
      const monthLabel = detectMonthLabel(`${item.relativePath || ''} ${item.name || ''}`);
      const singleFolderName = resolveSingleFolderName(det.rhkNo, activeYear);
      const sig = makeExactSignature(item.name, item.size, activeYear);
      const isBatchDup = seenInBatch.has(sig);
      seenInBatch.add(sig);

      const built = buildQueueItem(
        item.name, item.size, item.mimeType, item.relativePath,
        item.rawFile, item.base64Direct, latestDriveFiles, isBatchDup
      );

      if (built.isDuplicate) {
        dupEntries.push({
          name: item.name,
          size: item.size,
          action: 'DIABAIKAN_ANTI_GANDA',
          reason: `${built.duplicateSource} — tidak diupload ulang`,
          rhk: rhkBucket,
          folderName: singleFolderName,
          monthLabel
        });
      } else {
        queue.push(built);
      }
    }

    if (dupEntries.length > 0) await appendDuplicateLogs(dupEntries);
    setSelectedFiles(queue);

    const neededTokens = queue.length > 0 ? Math.ceil(queue.length / filesPerToken) : 0;
    const admin = isSuperAdmin(userProfile);
    const userToken = parseInt(userProfile?.tokens ?? userProfile?.token ?? 0, 10);

    if (queue.length === 0 && dupEntries.length > 0) {
      showToast('warning', 'Semua File Sudah Ada', `${dupEntries.length} file diabaikan karena nama & ukuran sama persis sudah ada di Drive.`);
    } else if (!admin && userToken < neededTokens) {
      showToast(
        'error',
        `Token Habis / Kurang (Butuh ${neededTokens} Token)`,
        `Terhitung ${queue.length} file baru (${dupEntries.length} duplikat diabaikan). Saldo Anda ${userToken} Token.`,
        { duration: 9500, actionLabel: 'Beli / Isi Token', actionTab: 'token' }
      );
    } else {
      showToast(
        'info',
        `Butuh ${neededTokens} Token (${queue.length} File Baru)`,
        `${dupEntries.length} duplikat otomatis diabaikan. Siap masuk folder RHK 1–9 TAHUN ${activeYear}.`
      );
    }
  };

  const handleFolderSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let latestDrive = driveContents.files;
    if (extractFolderId(folderId)) {
      const scanRes = await handleScanDriveContents(true, folderId, activeYear);
      if (scanRes?.driveFiles) latestDrive = scanRes.driveFiles;
    }
    const filtered = files
      .filter((f) => !f.name.startsWith('~$') && !f.name.startsWith('.'))
      .map((f) => ({
        name: f.name, size: f.size, mimeType: f.type,
        relativePath: f.webkitRelativePath || f.name,
        rawFile: f, base64Direct: null
      }));
    await applyQueueWithFolderDedup(filtered, latestDrive);
  };

  const handleArchiveSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.rar')) {
      e.target.value = '';
      showToast('error', 'RAR Diblokir', 'Format .RAR tidak didukung di browser. Ekstrak dulu atau kompres ke .ZIP.');
      return;
    }
    if (!lower.endsWith('.zip')) {
      e.target.value = '';
      showToast('warning', 'Format Tidak Didukung', 'Pilih file .ZIP atau gunakan Upload Folder.');
      return;
    }

    let latestDrive = driveContents.files;
    if (extractFolderId(folderId)) {
      const scanRes = await handleScanDriveContents(true, folderId, activeYear);
      if (scanRes?.driveFiles) latestDrive = scanRes.driveFiles;
    }

    setProgressState({
      active: true, minimized: false, done: 0, total: 1, uploaded: 0, duplicateMoved: 0, failed: 0,
      percent: 10, currentFile: file.name, phase: 'Mengekstrak arsip ZIP...'
    });

    try {
      const zip = await JSZip.loadAsync(file);
      const entries = [];
      zip.forEach((relativePath, zipEntry) => {
        if (!zipEntry.dir && !relativePath.includes('__MACOSX') && !relativePath.split('/').pop().startsWith('.')) {
          entries.push({ relativePath, zipEntry });
        }
      });

      const rawItems = [];
      for (let i = 0; i < entries.length; i++) {
        const { relativePath, zipEntry } = entries[i];
        const cleanName = relativePath.split('/').pop();
        const blob = await zipEntry.async('blob');
        const ext = cleanName.split('.').pop().toLowerCase();
        const mime = ext === 'pdf' ? 'application/pdf' : ext === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream';
        rawItems.push({ name: cleanName, size: blob.size, mimeType: mime, relativePath, rawFile: blob, base64Direct: null });
        setProgressState((prev) => ({
          ...prev, done: i + 1, total: entries.length,
          percent: Math.round(((i + 1) / Math.max(1, entries.length)) * 100), currentFile: cleanName
        }));
      }

      await applyQueueWithFolderDedup(rawItems, latestDrive);
    } catch (err) {
      showToast('error', 'Gagal Baca ZIP', err.message);
    } finally {
      setProgressState((prev) => ({ ...prev, active: false, phase: '' }));
    }
  };

  const handleScanAndInitFolders = async () => {
    const rootId = extractFolderId(folderId);
    if (!rootId) return showToast('warning', 'ID Kosong', 'Masukkan Link atau ID Folder Google Drive terlebih dahulu.');

    const expectedRootName = getRootFolderName(activeYear);
    const rhkFoldersPayload = Array.from({ length: 9 }, (_, i) => resolveSingleFolderName(i + 1, activeYear));

    pushLoadingProgress({ active: true, text: `Mengecek ${expectedRootName} & RHK 1–9 TAHUN ${activeYear}...`, stepLabel: `Tahun ${activeYear}`, progress: 30 });
    try {
      const existingScan = await handleScanDriveContents(true, rootId, activeYear);
      const existingNames = new Set(
        (existingScan?.mergedLinks || savedFolderLinks || [])
          .filter((l) => !l.isRoot)
          .map((l) => normalizeName(l.label))
      );

      const missingRhkFolders = rhkFoldersPayload.filter((name) => !existingNames.has(normalizeName(name)));

      if (missingRhkFolders.length === 0) {
        showToast('success', 'Folder Sudah Lengkap', `Seluruh folder ${expectedRootName} & RHK 1–9 TAHUN ${activeYear} sudah ada di Google Drive.`);
        return;
      }

      let res;
      try {
        const token = await ensureOwnerDriveToken(false);
        res = await initSkpFoldersDirect(token, rootId, expectedRootName, missingRhkFolders);
      } catch {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'INIT_SKP_FOLDERS',
            folderId: rootId,
            rootFolderName: expectedRootName,
            rhkFolders: missingRhkFolders,
            tahunSkp: activeYear,
            userUid: effectiveOwner.uid,
            userEmail: effectiveOwner.email
          })
        });
        res = await response.json();
      }
      if (res.status !== 'success') throw new Error(res.message);

      const rootUrl = res.rootFolderUrl || `https://drive.google.com/drive/folders/${rootId}`;
      setScanResult({ ...res, rootFolderUrl: rootUrl });
      const mergedLinks = mergeFolderLinks(res.rhkLinks || [], res.rootFolderId || rootId, expectedRootName, false, activeYear);
      setSavedFolderLinks(mergedLinks);

      if (effectiveOwner.uid) {
        await update(ref(db, `users/${effectiveOwner.uid}`), sanitizeForFirebase({
          driveFolderId: folderId,
          skpFolderLinks: mergedLinks,
          skpRootFolderName: expectedRootName
        }));
      }

      showToast('success', 'Folder Siap', `${res.createdCount} folder baru dibuat, ${rhkFoldersPayload.length - missingRhkFolders.length} sudah ada.`);
      await handleScanDriveContents(true, rootId, activeYear);
    } catch (err) {
      showToast('error', 'Gagal Scan', err.message);
    } finally {
      pushLoadingProgress(false);
    }
  };

  const toBase64 = (fileOrBlob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(fileOrBlob);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = (err) => reject(err);
  });

  const fetchBatchWithRetry = async (payload) => {
    let lastErr = null;
    for (let attempt = 1; attempt <= MAX_RETRY_PER_BATCH; attempt++) {
      try {
        const response = await fetch(GAS_URL, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (result.status !== 'success') throw new Error(result.message || 'Response GAS bukan success');
        return result;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 600 * attempt));
      }
    }
    throw lastErr || new Error('Batch gagal setelah retry');
  };

  const requestUploadApproval = (isResumeMode = false) => {
    const rootId = extractFolderId(folderId);
    if (!rootId) return showToast('warning', 'Folder Kosong', 'Masukkan Link / ID Folder Google Drive terlebih dahulu.');

    let filesToUpload = selectedFiles.filter((f) => !f.isDuplicate);
    if (isResumeMode && resumeCheckpoint) {
      const remSigs = new Set(resumeCheckpoint.remainingSignatures || []);
      const doneSigs = new Set(resumeCheckpoint.uploadedSignatures || []);
      filesToUpload = filesToUpload.filter((f) => remSigs.has(f.signature) && !doneSigs.has(f.signature));
    }

    if (filesToUpload.length === 0) {
      return showToast('info', 'Antrean Kosong', 'Tidak ada file baru untuk diupload (duplikat diabaikan).');
    }

    const admin = isSuperAdmin(userProfile);
    const userToken = parseInt(userProfile?.tokens ?? userProfile?.token ?? 0, 10);
    const neededTokens = Math.ceil(filesToUpload.length / filesPerToken);

    if (!admin && userToken < neededTokens) {
      showToast(
        'error',
        `Token Habis / Kurang (Butuh ${neededTokens} Token)`,
        `Butuh ${neededTokens} Token untuk ${filesToUpload.length} file baru, saldo Anda ${userToken} Token.`,
        { duration: 9500, actionLabel: 'Beli / Isi Token', actionTab: 'token' }
      );
      return;
    }

    setTokenConfirmModal({
      isResumeMode,
      totalFiles: filesToUpload.length,
      dupCount: selectedFiles.filter((f) => f.isDuplicate).length,
      neededTokens,
      userToken,
      isAdmin: admin
    });
  };

  const handleUploadAll = async (isResumeMode = false) => {
    if (isUploadingRef.current) return;
    const rootId = extractFolderId(folderId);
    if (!rootId) return;

    const uid = effectiveOwner.uid || resolveUid(userProfile);
    const checkpointKey = getCheckpointStorageKey(uid, rootId, activeYear);
    let filesToUpload = selectedFiles.filter((f) => !f.isDuplicate);
    let sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    let alreadyUploadedSigs = new Set();

    if (isResumeMode && resumeCheckpoint) {
      sessionId = resumeCheckpoint.sessionId || sessionId;
      alreadyUploadedSigs = new Set(resumeCheckpoint.uploadedSignatures || []);
      const remSigs = new Set(resumeCheckpoint.remainingSignatures || []);
      filesToUpload = filesToUpload.filter((f) => remSigs.has(f.signature) && !alreadyUploadedSigs.has(f.signature));
    }

    const admin = isSuperAdmin(userProfile);
    const userToken = parseInt(userProfile?.tokens ?? userProfile?.token ?? 0, 10);
    const maxAffordableFiles = admin ? filesToUpload.length : userToken * filesPerToken;

    if (!admin && userToken < 1) {
      showToast('error', 'Token Habis', 'Saldo token 0. Silakan isi token.', {
        duration: 9500, actionLabel: 'Beli / Isi Token', actionTab: 'token'
      });
      return;
    }

    const cappedQueue = admin ? filesToUpload : filesToUpload.slice(0, maxAffordableFiles);
    isUploadingRef.current = true;
    abortUploadRef.current = false;

    let activeOauthToken = '';
    try {
      activeOauthToken = await ensureOwnerDriveToken(false);
    } catch {
      activeOauthToken = '';
    }

    setProgressState({
      active: true, minimized: false, done: 0, total: cappedQueue.length,
      uploaded: 0, duplicateMoved: 0, failed: 0, percent: 0,
      currentFile: 'Menyiapkan batch...',
      phase: activeOauthToken
        ? `Upload Cepat ${activeYear} Drive User (Anti-Duplikat)`
        : 'Upload via GAS Fallback (Anti-Duplikat)'
    });

    const saveCheckpoint = (remainingList, uploadedSet) => {
      try {
        const cp = {
          sessionId, rootId, year: activeYear, updatedAt: Date.now(),
          uploadedSignatures: Array.from(uploadedSet),
          remainingSignatures: remainingList.map((x) => x.signature)
        };
        localStorage.setItem(checkpointKey, JSON.stringify(cp));
        setResumeCheckpoint(remainingList.length > 0 ? cp : null);
      } catch {}
    };

    let tokenTx = null;
    let tokenConsumed = false;

    try {
      const consumeRes = await consumeMenuTokens({
        uid,
        userProfile,
        ownerIdentity: effectiveOwner,
        paymentSettings,
        remoteRules,
        menuKey: 'skp-drive',
        fileCount: cappedQueue.length
      });

      if (consumeRes && consumeRes.ok === false) {
        showToast('error', 'Token Habis!', 'Saldo token tidak mencukupi untuk batch ini.', {
          duration: 9500, actionLabel: 'Beli / Isi Token', actionTab: 'token'
        });
        return;
      }
      tokenTx = consumeRes;
      tokenConsumed = Boolean(
        consumeRes?.consumed || Number(consumeRes?.amount ?? consumeRes?.deducted ?? 0) > 0
      );

      let totalUploaded = 0;
      let totalSkipped = 0;
      let totalFailed = 0;
      const allLinks = [];
      const newlyMeta = [];
      const folderIdCache = new Map();

      savedFolderLinks.forEach((l) => {
        if (!l.isRoot && l.folderId && l.label) {
          folderIdCache.set(normalizeName(l.label), l.folderId);
        }
      });
      driveContents.folderSummary.forEach((fs) => {
        if (fs.folderId && fs.name) {
          folderIdCache.set(normalizeName(fs.name), fs.folderId);
        }
      });

      const hasHugeFile = cappedQueue.some((f) => Number(f.size || 0) >= 25 * 1024 * 1024);
      const effectiveBatchSize = hasHugeFile ? 1 : BATCH_SIZE;

      for (let i = 0; i < cappedQueue.length; i += effectiveBatchSize) {
        if (abortUploadRef.current) break;

        const batch = cappedQueue.slice(i, i + effectiveBatchSize);
        setProgressState((prev) => ({ ...prev, currentFile: batch.map((b) => b.name).join(', ') }));

        try {
          let batchUploaded = 0;
          let batchSkipped = 0;

          if (activeOauthToken) {
            await Promise.all(
              batch.map(async (f) => {
                const targetFolderName = f.folderName || resolveSingleFolderName(f.rhkNo, activeYear);
                const cacheKey = normalizeName(targetFolderName);
                let targetParentId = folderIdCache.get(cacheKey);
                if (!targetParentId) {
                  targetParentId = await ensureSingleFolder(activeOauthToken, rootId, targetFolderName);
                  folderIdCache.set(cacheKey, targetParentId);
                }

                const created = await uploadFileAsOwner(
                  activeOauthToken,
                  targetParentId,
                  f.base64Direct || f.rawFile,
                  f.name,
                  f.mimeType,
                  effectiveOwner.email
                );

                batchUploaded++;
                allLinks.push({
                  label: targetFolderName,
                  kegiatan: targetFolderName,
                  folderId: targetParentId,
                  link: `https://drive.google.com/drive/folders/${targetParentId}` || created.webViewLink
                });
              })
            );
          } else {
            const filesPayload = [];
            for (const f of batch) {
              if (Number(f.size || 0) > MAX_GAS_FALLBACK_BYTES) {
                throw new Error(`File "${f.name}" melebihi batas GAS fallback (12 MB). Hubungkan OAuth Drive User terlebih dahulu.`);
              }
              const targetFolderName = f.folderName || resolveSingleFolderName(f.rhkNo, activeYear);
              filesPayload.push({
                name: f.name,
                size: f.size,
                signature: f.signature,
                kegiatan: targetFolderName,
                tahunSkp: activeYear,
                mimeType: f.mimeType,
                base64: f.base64Direct ? f.base64Direct : await toBase64(f.rawFile),
                subfolders: [targetFolderName],
                skipIfExactDuplicate: true,
                forceReplace: false
              });
            }

            const result = await fetchBatchWithRetry({
              action: 'UPLOAD_SKP_BATCH',
              idempotencyKey: `${sessionId}_b${i}`,
              folderId: rootId,
              tahunSkp: activeYear,
              userUid: uid,
              userEmail: effectiveOwner.email,
              ownerUid: uid,
              ownerEmail: effectiveOwner.email,
              sessionId,
              filesPerToken,
              files: filesPayload
            });

            batchUploaded = typeof result.uploadedCount === 'number' ? result.uploadedCount : 0;
            batchSkipped = typeof result.skippedCount === 'number' ? result.skippedCount : 0;
            if (Array.isArray(result.folderLinks)) allLinks.push(...result.folderLinks);
          }

          totalUploaded += batchUploaded;
          totalSkipped += batchSkipped;

          batch.forEach((b) => {
            alreadyUploadedSigs.add(b.signature);
            newlyMeta.push({
              name: b.name,
              size: b.size,
              tahun: activeYear,
              rhkBucket: b.rhkBucket,
              folderName: b.folderName,
              monthLabel: b.monthLabel,
              ownerEmail: effectiveOwner.email,
              ownerMode: activeOauthToken ? 'USER_OAUTH_FAST' : 'GAS_HOST_FALLBACK',
              timestamp: Date.now()
            });
          });

          saveCheckpoint(cappedQueue.slice(i + effectiveBatchSize), alreadyUploadedSigs);
        } catch {
          totalFailed += batch.length;
          saveCheckpoint(cappedQueue.slice(i), alreadyUploadedSigs);
        }

        const processed = Math.min(i + batch.length, cappedQueue.length);
        setProgressState((prev) => ({
          ...prev, done: processed, uploaded: totalUploaded, duplicateMoved: totalSkipped,
          failed: totalFailed, percent: Math.round((processed / cappedQueue.length) * 100)
        }));
      }

      if (totalUploaded === 0 && tokenConsumed) {
        await refundMenuTokens({
          uid,
          userProfile,
          ownerIdentity: effectiveOwner,
          menuKey: 'skp-drive',
          fileCount: cappedQueue.length,
          tx: tokenTx,
          reason: 'Tidak ada file baru terupload (gagal atau seluruhnya duplikat)'
        });
        tokenConsumed = false;
      }

      const combinedMeta = [...uploadedFilesMeta];
      newlyMeta.forEach((m) => {
        const sig = makeExactSignature(m.name, m.size, m.tahun || activeYear);
        if (!combinedMeta.some((x) => makeExactSignature(x.name, x.size, x.tahun || activeYear) === sig)) {
          combinedMeta.push(m);
        }
      });
      setUploadedFilesMeta(combinedMeta);

      const actualCost = admin || totalUploaded === 0 ? 0 : Number(tokenTx?.amount ?? tokenTx?.deducted ?? Math.ceil(totalUploaded / filesPerToken));

      if (uid) {
        const userRef = ref(db, `users/${uid}`);
        const newHist = [...uploadHistory];
        allLinks.forEach((item) => {
          if (!newHist.some((h) => h.link === item.link)) newHist.unshift({ ...item, timestamp: Date.now() });
        });
        const mergedLinks = mergeFolderLinks(allLinks, rootId, getRootFolderName(activeYear), false, activeYear);
        setSavedFolderLinks(mergedLinks);
        setUploadHistory(newHist.slice(0, 60));

        await update(userRef, sanitizeForFirebase({
          driveFolderId: folderId,
          skpDriveHistory: newHist.slice(0, 60),
          skpUploadedFiles: combinedMeta,
          skpFolderLinks: mergedLinks
        }));

        await push(ref(db, 'usage_logs'), sanitizeForFirebase({
          userUid: uid, ownerIdentity: effectiveOwner, nama: effectiveOwner.nama, email: effectiveOwner.email,
          menu: 'SKP Drive (Folder/ZIP)', sessionId,
          txId: tokenTx?.txId || tokenTx?.ledgerId || null,
          keterangan: `Upload SKP ${activeYear}: ${totalUploaded} terupload, ${totalSkipped} duplikat diabaikan, ${totalFailed} gagal`,
          cost: actualCost,
          status: totalUploaded > 0 ? 'BERHASIL' : 'DIABAIKAN_OR_REFUND',
          timestamp: Date.now()
        }));
      }

      if (totalFailed === 0 && !abortUploadRef.current) {
        localStorage.removeItem(checkpointKey);
        setResumeCheckpoint(null);
        setSelectedFiles([]);
      }

      showToast(
        totalFailed === 0 ? 'success' : 'warning',
        totalFailed === 0 ? 'Upload Selesai' : 'Upload Sebagian (Bisa Resume)',
        `${totalUploaded} terupload, ${totalSkipped} duplikat diabaikan, ${totalFailed} gagal. Token: ${actualCost}.`
      );
      await handleScanDriveContents(true, rootId, activeYear);
    } catch (err) {
      if (tokenConsumed) {
        try {
          await refundMenuTokens({
            uid,
            userProfile,
            ownerIdentity: effectiveOwner,
            menuKey: 'skp-drive',
            fileCount: cappedQueue.length,
            tx: tokenTx,
            reason: err?.message || 'Error upload SKP Drive setelah token terpotong'
          });
        } catch (refundErr) {
          console.error('Refund SKP Drive gagal:', refundErr);
        }
      }
      showToast('error', 'Upload Gagal', `${err.message} (Token di-refund/aman)`);
    } finally {
      isUploadingRef.current = false;
      setProgressState((prev) => ({ ...prev, active: false }));
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 relative">
      {/* TOAST 3D DIGITAL MODERN (PENGGANTI TOTAL POPUP BROWSER) */}
      {toast && (
        <div
          key={toast.id}
          className={`fixed top-5 right-5 z-[9999] max-w-md w-[93vw] rounded-2xl border backdrop-blur-2xl overflow-hidden transition-all duration-300 ${
            toast.type === 'success'
              ? 'bg-gradient-to-br from-slate-950/95 via-emerald-950/75 to-slate-950/95 border-emerald-400/70 text-emerald-50 shadow-[0_18px_45px_rgba(16,185,129,0.32),inset_0_1px_0_rgba(255,255,255,0.16)]'
              : toast.type === 'error'
                ? 'bg-gradient-to-br from-slate-950/95 via-rose-950/75 to-slate-950/95 border-rose-400/70 text-rose-50 shadow-[0_18px_45px_rgba(244,63,94,0.35),inset_0_1px_0_rgba(255,255,255,0.16)]'
                : toast.type === 'warning'
                  ? 'bg-gradient-to-br from-slate-950/95 via-amber-950/75 to-slate-950/95 border-amber-400/70 text-amber-50 shadow-[0_18px_45px_rgba(245,158,11,0.35),inset_0_1px_0_rgba(255,255,255,0.16)]'
                  : 'bg-gradient-to-br from-slate-950/95 via-sky-950/75 to-slate-950/95 border-sky-400/70 text-sky-50 shadow-[0_18px_45px_rgba(14,165,233,0.35),inset_0_1px_0_rgba(255,255,255,0.16)]'
          }`}
        >
          <div className="p-4 flex items-start gap-3.5">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-b from-slate-800/90 to-slate-950 border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] flex items-center justify-center shrink-0 mt-0.5">
              <i className={`fa-solid ${
                toast.type === 'success' ? 'fa-circle-check text-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                  : toast.type === 'error' ? 'fa-circle-xmark text-rose-400 drop-shadow-[0_0_8px_rgba(251,113,133,0.7)]'
                    : toast.type === 'warning' ? 'fa-triangle-exclamation text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.7)]'
                      : 'fa-bolt text-sky-400 drop-shadow-[0_0_8px_rgba(56,189,248,0.7)]'
              } text-lg`} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-black uppercase tracking-wider flex items-center gap-2">
                <span className="truncate">{toast.title}</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/10 font-mono text-white/80 shrink-0">3D OS</span>
              </div>
              <div className="text-[11px] text-slate-300 mt-1 leading-relaxed">{toast.message}</div>

              {(toast.onConfirm || (toast.actionLabel && toast.actionTab && setActiveTab)) && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {toast.onConfirm && (
                    <>
                      <button
                        type="button"
                        onClick={toast.onConfirm}
                        className="px-3.5 py-1.5 rounded-xl bg-gradient-to-b from-rose-400 to-rose-600 hover:from-rose-300 text-white text-[10px] font-black uppercase tracking-wider shadow-[0_6px_16px_rgba(225,29,72,0.45)] transition-all"
                      >
                        <i className="fa-solid fa-trash-can mr-1" /> {toast.confirmLabel || 'Ya, Lanjutkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (toast.onCancel) toast.onCancel();
                          setToast(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 text-slate-200 border border-white/15 text-[10px] font-bold transition-all"
                      >
                        {toast.cancelLabel || 'Batal'}
                      </button>
                    </>
                  )}
                  {toast.actionLabel && toast.actionTab && setActiveTab && (
                    <button
                      type="button"
                      onClick={() => { setActiveTab(toast.actionTab); setToast(null); }}
                      className="px-3 py-1.5 rounded-xl bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 text-[10px] font-black uppercase tracking-wider shadow-[0_6px_16px_rgba(245,158,11,0.4)]"
                    >
                      <i className="fa-solid fa-coins mr-1" /> {toast.actionLabel}
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
            >
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
          {!toast.sticky && toast.duration > 0 && (
            <div className="h-1 w-full bg-slate-950/90">
              <div
                className={`h-full transition-all ease-linear ${
                  toast.type === 'success' ? 'bg-emerald-400' : toast.type === 'error' ? 'bg-rose-400' : toast.type === 'warning' ? 'bg-amber-400' : 'bg-sky-400'
                }`}
                style={{ width: '100%', transitionDuration: `${toast.duration}ms` }}
              />
            </div>
          )}
        </div>
      )}

      {tokenConfirmModal && (
        <div className="fixed inset-0 z-[999] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full p-6 rounded-3xl bg-slate-900 border border-sky-400/50 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-amber-300">
              <i className="fa-solid fa-coins text-2xl" />
              <h4 className="text-base font-black uppercase tracking-wider">Persetujuan Potongan Token</h4>
            </div>
            <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-slate-400">Owner Upload</span><b className="text-sky-300 font-mono truncate max-w-[200px]">{effectiveOwner.email || effectiveOwner.nama}</b></div>
              <div className="flex justify-between"><span className="text-slate-400">Tahun Target</span><b className="text-amber-300 font-mono">{activeYear}</b></div>
              <div className="flex justify-between"><span className="text-slate-400">File Baru Diupload</span><b className="text-white">{tokenConfirmModal.totalFiles} File</b></div>
              <div className="flex justify-between"><span className="text-slate-400">Duplikat Diabaikan</span><b className="text-amber-300">{tokenConfirmModal.dupCount} File</b></div>
              <div className="flex justify-between"><span className="text-slate-400">Saldo Token Anda</span><b className="text-emerald-300">{tokenConfirmModal.isAdmin ? 'Unlimited' : `${tokenConfirmModal.userToken} Token`}</b></div>
              <div className="flex justify-between border-t border-slate-800 pt-2"><span className="text-slate-300 font-bold">Estimasi Potongan Token</span><b className="text-rose-400 font-mono">{tokenConfirmModal.isAdmin ? '0 (Admin)' : `${tokenConfirmModal.neededTokens} Token`}</b></div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTokenConfirmModal(null)} className="px-4 py-2.5 rounded-xl bg-slate-800 text-xs font-bold text-slate-300">Batal</button>
              <button
                type="button"
                onClick={() => {
                  const resume = tokenConfirmModal.isResumeMode;
                  setTokenConfirmModal(null);
                  handleUploadAll(resume);
                }}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black"
              >
                Setuju & Upload Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {resetModalOpen && (
        <div className="fixed inset-0 z-[999] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <form onSubmit={handleResetAllDrive} className="max-w-md w-full p-6 rounded-3xl bg-slate-900 border border-rose-500/50 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <i className="fa-solid fa-radiation text-2xl" />
              <h4 className="text-base font-black uppercase tracking-wider">Reset Total Google Drive</h4>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Ketik <b className="text-rose-300 font-mono">RESET</b> untuk memindahkan seluruh isi folder ke Trash.
            </p>
            <input
              type="text" value={resetConfirmText} onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="Ketik RESET" className="w-full p-3 text-xs rounded-xl bg-slate-950 border border-rose-500/40 font-mono text-white" required
            />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={isResettingDrive} onClick={() => { setResetModalOpen(false); setResetConfirmText(''); }} className="px-4 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-300">Batal</button>
              <button type="submit" disabled={isResettingDrive} className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black">
                {isResettingDrive ? 'Menghapus...' : 'Hapus Semua Isi Drive'}
              </button>
            </div>
          </form>
        </div>
      )}

      {progressState.active && !progressState.minimized && (
        <div className="p-4 rounded-2xl bg-sky-950/90 border border-sky-400/60 shadow-xl space-y-3">
          <div className="flex justify-between items-start gap-2">
            <div>
              <div className="text-xs font-black text-sky-300 flex items-center gap-2"><i className="fa-solid fa-spinner animate-spin" /> {progressState.phase}</div>
              <div className="text-[10px] text-slate-300 mt-0.5 truncate max-w-lg font-mono">{progressState.currentFile}</div>
            </div>
            <div className="flex gap-1.5">
              <button onClick={() => { abortUploadRef.current = true; }} className="px-2.5 py-1 rounded-lg bg-amber-900/80 text-[10px] font-bold text-amber-200 border border-amber-500/40">Jeda (Resume)</button>
              <button onClick={() => setProgressState((prev) => ({ ...prev, minimized: true }))} className="px-2.5 py-1 rounded-lg bg-slate-800 text-[10px] font-bold text-slate-200 border border-slate-600"><i className="fa-solid fa-xmark mr-1" /> Tutup</button>
            </div>
          </div>
          <div className="w-full h-3 bg-slate-900 rounded-full overflow-hidden border border-sky-500/30">
            <div className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300" style={{ width: `${progressState.percent}%` }} />
          </div>
          <div className="flex flex-wrap justify-between items-center text-[10px] font-bold gap-2">
            <span className="text-amber-300 font-mono text-xs">{progressState.percent}% Selesai</span>
            <span className="text-emerald-300">Sudah: {progressState.done} / {progressState.total}</span>
            <span className="text-sky-300">Belum: {Math.max(0, progressState.total - progressState.done)}</span>
            <span className="text-amber-200">Duplikat Diabaikan: {progressState.duplicateMoved}</span>
            {progressState.failed > 0 && <span className="text-rose-400">Gagal: {progressState.failed}</span>}
          </div>
        </div>
      )}

      {progressState.active && progressState.minimized && (
        <button onClick={() => setProgressState((prev) => ({ ...prev, minimized: false }))} className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full bg-sky-600 text-white text-xs font-black shadow-2xl border border-sky-300 flex items-center gap-2 animate-pulse">
          <i className="fa-solid fa-spinner animate-spin" /> Proses ({progressState.percent}%) — Buka
        </button>
      )}

      <div className="glossy-blue-card p-5 sm:p-6 rounded-3xl border border-sky-400/30 bg-gradient-to-b from-slate-900/95 via-slate-950/95 to-slate-950 shadow-[0_20px_50px_rgba(2,132,199,0.18)] space-y-6">
        <div className="border-b border-sky-500/20 pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <h3 className="text-xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-sky-300 via-cyan-200 to-emerald-300 flex items-center gap-2">
              <i className="fa-solid fa-folder-tree text-emerald-400 drop-shadow" /> SKP Drive Manager (RHK 1–9 TAHUN {activeYear})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] text-slate-400 font-mono">
                Owner Aktif: <span className="text-emerald-300">{effectiveOwner.email || effectiveOwner.nama}</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await ensureOwnerDriveToken(true);
                    showToast('success', 'OAuth Drive Terhubung', 'Perizinan tersimpan; upload berikutnya tidak perlu izin ulang.');
                    if (folderId) handleScanDriveContents(true, folderId, activeYear);
                  } catch (err) {
                    showToast('error', 'OAuth Gagal', err.message);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold shadow-sm transition-all"
              >
                <i className="fa-brands fa-google mr-1" />
                {oauthToken ? 'Hubungkan Ulang Drive User' : 'Hubungkan Drive User (Sekali OAuth)'}
              </button>
              {oauthToken && (
                <button
                  type="button"
                  onClick={() => {
                    clearCachedUserDriveToken(ownerKey);
                    setOauthToken('');
                    showToast('info', 'OAuth Dilepas', 'Token OAuth Drive user dihapus dari browser.');
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-bold"
                >
                  Putus OAuth
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 xl:flex xl:flex-wrap items-center gap-1.5">
            {[
              { id: 'upload', label: 'Upload Folder/ZIP', icon: 'fa-cloud-arrow-up' },
              { id: 'drive-crud', label: `Isi Drive & CRUD (${driveContents.totalFiles})`, icon: 'fa-table-list' },
              { id: 'links', label: `Copy Link (${savedFolderLinks.length})`, icon: 'fa-link' },
              { id: 'settings-id', label: 'Pengaturan ID Drive', icon: 'fa-gear' },
              { id: 'history', label: `Riwayat & Ganda (${uploadHistory.length + duplicateLogs.length})`, icon: 'fa-clock-rotate-left' }
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => { setActiveSubTab(t.id); if (t.id === 'drive-crud' && folderId) handleScanDriveContents(true, folderId, activeYear); }}
                className={`text-xs px-3 py-2 rounded-xl border font-bold transition-all text-center ${
                  activeSubTab === t.id
                    ? 'bg-gradient-to-b from-sky-400/35 to-sky-600/25 border-sky-300/70 text-sky-100 shadow-[0_6px_18px_rgba(56,189,248,0.25)]'
                    : 'bg-slate-900/80 hover:bg-slate-800 border-slate-700/80 text-slate-300'
                }`}
              >
                <i className={`fa-solid ${t.icon} mr-1`} /> {t.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="text-xs px-3 py-2 rounded-xl border border-rose-500/50 bg-gradient-to-b from-rose-900/80 to-rose-950/90 hover:from-rose-800 text-rose-200 font-bold shadow"
            >
              <i className="fa-solid fa-trash-can mr-1" /> Reset Drive
            </button>
            <span className="text-xs bg-slate-950/90 px-3 py-2 rounded-xl border border-amber-400/40 text-amber-300 font-bold text-center shadow-inner">
              <i className="fa-solid fa-coins text-amber-400 mr-1" /> 1 Tkn / {filesPerToken} File
            </span>
          </div>
        </div>

        <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-slate-900/90 via-slate-900/70 to-sky-950/40 border border-sky-400/25 shadow-inner space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="text-xs font-black text-sky-300 flex items-center gap-2 flex-wrap">
              <i className="fa-brands fa-google-drive text-amber-400 text-sm" />
              Rekap File di Google Drive:
              <span className="px-2.5 py-0.5 rounded-lg bg-slate-950/90 text-white border border-sky-500/30 font-mono">
                {driveContents.scannedFolderName || getRootFolderName(activeYear)}
              </span>
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 font-mono">
                Total: {driveContents.totalFiles} File
              </span>
              {driveDuplicateAnalysis.duplicateCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-400/40 font-mono">
                  Duplikat: {driveDuplicateAnalysis.duplicateCount}
                </span>
              )}
              {normalizedDriveLink && (
                <a href={driveContents.scannedFolderUrl || normalizedDriveLink} target="_blank" rel="noreferrer" className="px-2.5 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/40 hover:underline">
                  Buka Link Folder →
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeYear}
                onChange={(e) => handleSelectYear(e.target.value)}
                disabled={availableYears.length === 0 || isScanningDrive}
                className="px-3 py-1.5 rounded-xl bg-slate-950/90 border border-amber-400/50 text-amber-300 text-xs font-black font-mono focus:outline-none"
                title="Hanya menampilkan tahun yang sudah ada foldernya di Google Drive"
              >
                {availableYears.length > 0 ? (
                  availableYears.map((yr) => (
                    <option key={yr} value={yr} className="bg-slate-950 text-amber-300">
                      Tahun {yr}
                    </option>
                  ))
                ) : (
                  <option value={activeYear} className="bg-slate-950 text-slate-400">
                    {isScanningDrive ? 'Memindai...' : `Belum ada folder (${activeYear})`}
                  </option>
                )}
              </select>

              <button
                type="button"
                onClick={handleDeleteDuplicatesInDrive}
                disabled={isDedupingDrive || driveDuplicateAnalysis.duplicateCount === 0}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black border transition-all ${
                  driveDuplicateAnalysis.duplicateCount > 0
                    ? 'bg-rose-600/90 hover:bg-rose-500 text-white border-rose-300/60 shadow-[0_4px_14px_rgba(225,29,72,0.35)]'
                    : 'bg-slate-900/70 text-slate-500 border-slate-700 cursor-not-allowed'
                }`}
              >
                <i className={`fa-solid ${isDedupingDrive ? 'fa-spinner fa-spin' : 'fa-clone'} mr-1`} />
                {isDedupingDrive ? 'Membersihkan...' : `Hapus Duplikat (${driveDuplicateAnalysis.duplicateCount})`}
              </button>

              <button
                type="button" onClick={() => handleScanDriveContents(false, folderId, activeYear)} disabled={isScanningDrive}
                className="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-400/40 text-[11px] font-bold"
              >
                <i className={`fa-solid fa-rotate ${isScanningDrive ? 'fa-spin' : ''} mr-1`} />
                {isScanningDrive ? 'Sinkron...' : 'Sinkron'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
            {RHK_BUCKETS.map((bucket) => {
              const cardTitle = bucket === 'LAIN-LAIN' ? `LAIN-LAIN TAHUN ${activeYear}` : `${bucket} TAHUN ${activeYear}`;
              const isActiveFilter = filterRhkCrud === bucket && activeSubTab === 'drive-crud';
              return (
                <button
                  key={bucket}
                  type="button"
                  onClick={() => {
                    setFilterRhkCrud(bucket);
                    setActiveSubTab('drive-crud');
                    if (folderId) handleScanDriveContents(true, folderId, activeYear);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all relative overflow-hidden ${
                    isActiveFilter
                      ? 'bg-gradient-to-br from-sky-500/30 to-emerald-500/20 border-sky-300 shadow-[0_8px_22px_rgba(14,165,233,0.28)]'
                      : 'bg-gradient-to-b from-slate-900/95 to-slate-950/95 hover:border-sky-400/70 border-slate-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                  }`}
                >
                  <div className="text-[10px] font-black tracking-wide text-sky-200 truncate">{cardTitle}</div>
                  <div className="text-lg font-black text-amber-300 mt-1 font-mono">
                    {driveContents.rhkCounts?.[bucket] || 0}{' '}
                    <span className="text-[10px] font-sans font-semibold text-slate-400">file</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {resumeCheckpoint && resumeCheckpoint.remainingSignatures?.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-950/60 border border-amber-400/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-200">
              <b>Upload Terjeda / Terputus ({activeYear}):</b> Masih ada <b>{resumeCheckpoint.remainingSignatures.length}</b> file belum terupload.
            </div>
            <button type="button" onClick={() => requestUploadApproval(true)} className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black shrink-0">
              <i className="fa-solid fa-play mr-1" /> Lanjutkan Upload (Resume)
            </button>
          </div>
        )}

        {activeSubTab === 'upload' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 p-4 rounded-2xl bg-slate-900/75 border border-sky-500/25 shadow-inner">
              <div className="md:col-span-6">
                <label className="block text-xs font-bold text-sky-300 mb-1">Link atau ID Folder Google Drive Utama (Milik User)</label>
                <input type="text" value={folderId} onChange={(e) => setFolderId(e.target.value)} placeholder="https://drive.google.com/drive/folders/..." className="w-full p-3 text-xs rounded-xl glossy-input font-mono text-slate-100" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-sky-300 mb-1">Tahun SKP</label>
                <input
                  type="text"
                  value={tahunSkp}
                  onChange={(e) => setTahunSkp(e.target.value)}
                  onBlur={() => { if (extractFolderId(folderId)) handleScanDriveContents(true, folderId, activeYear); }}
                  className="w-full p-3 text-xs rounded-xl glossy-input font-mono font-bold text-amber-300 text-center"
                />
              </div>
              <div className="md:col-span-4 flex items-end">
                <button type="button" onClick={handleScanAndInitFolders} className="w-full py-3 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-600 hover:from-emerald-300 text-slate-950 font-black text-xs shadow-[0_8px_24px_rgba(16,185,129,0.3)] transition-all">
                  <i className="fa-solid fa-magnifying-glass-plus mr-1" /> Scan & Siapkan RHK 1–9 TAHUN {activeYear}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-sky-400/45 rounded-2xl p-6 bg-gradient-to-b from-slate-900/80 to-slate-950/90 hover:border-sky-300 cursor-pointer transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                <input type="file" webkitdirectory="true" directory="true" multiple onChange={handleFolderSelect} className="hidden" />
                <i className="fa-solid fa-folder-open text-3xl text-amber-400 mb-2 drop-shadow" />
                <span className="text-sm font-bold text-white">Upload Folder Langsung</span>
                <span className="text-[10px] text-slate-400 mt-1 text-center">Masuk ke RHK 1–9 TAHUN {activeYear} (Anti-Duplikat nama & ukuran)</span>
              </label>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-emerald-400/45 rounded-2xl p-6 bg-gradient-to-b from-slate-900/80 to-slate-950/90 hover:border-emerald-300 cursor-pointer transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                <input type="file" accept=".zip" onChange={handleArchiveSelect} className="hidden" />
                <i className="fa-solid fa-file-zipper text-3xl text-emerald-400 mb-2 drop-shadow" />
                <span className="text-sm font-bold text-white">Upload Arsip (.ZIP)</span>
                <span className="text-[10px] text-slate-400 mt-1 text-center">Ekstrak .ZIP otomatis & susun ke RHK 1–9 TAHUN {activeYear}</span>
              </label>
            </div>

            {selectedFiles.length > 0 && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-2xl bg-slate-900/85 border border-sky-500/25">
                    <div className="text-[10px] text-slate-400 font-bold">Total File Siap</div>
                    <div className="text-xl font-black text-white">{scanStats.total} File</div>
                    <div className="text-[9px] text-slate-500">{scanStats.totalMB} MB</div>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-emerald-950/45 border border-emerald-500/35">
                    <div className="text-[10px] text-emerald-300 font-bold">File Baru</div>
                    <div className="text-xl font-black text-emerald-400">{scanStats.newCount} File</div>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-amber-950/45 border border-amber-500/35">
                    <div className="text-[10px] text-amber-300 font-bold">Duplikat Diabaikan</div>
                    <div className="text-xl font-black text-amber-400">{scanStats.dupeCount} File</div>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-rose-950/45 border border-rose-500/35">
                    <div className="text-[10px] text-rose-300 font-bold">Estimasi Token</div>
                    <div className="text-xl font-black text-rose-400">{scanStats.estimatedTokens} Token</div>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto custom-scrollbar rounded-xl border border-slate-700/60 bg-slate-900/40 divide-y divide-slate-800">
                  {selectedFiles.map((f, idx) => (
                    <div key={idx} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0 flex-1">
                        {inlineRenameIdx === idx ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={inlineRenameValue}
                              onChange={(e) => setInlineRenameValue(e.target.value)}
                              className="flex-1 px-2 py-1 rounded bg-slate-950 border border-sky-400 text-white text-xs font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameQueueItem(idx, inlineRenameValue)}
                              className="px-2 py-1 rounded bg-emerald-500 text-slate-950 text-[10px] font-black"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => { setInlineRenameIdx(null); setInlineRenameValue(''); }}
                              className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-[10px] font-bold"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="font-bold text-white truncate">{f.name} <span className="text-[9px] text-slate-400">({(f.size / 1024).toFixed(1)} KB)</span></div>
                            <div className="text-[10px] text-emerald-400 truncate font-mono">Folder: {f.folderName}</div>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setInlineRenameIdx(idx);
                            setInlineRenameValue(f.name);
                          }}
                          className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[9px] font-bold"
                        >
                          Ganti Nama
                        </button>
                        <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          {f.rhkBucket}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  onClick={() => requestUploadApproval(false)}
                  disabled={!folderId || progressState.active}
                  className="w-full btn-3d-blue py-4 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm shadow-xl disabled:opacity-50"
                >
                  <i className="fa-brands fa-google-drive mr-2" />
                  {progressState.active ? `Mengunggah (${progressState.percent}%)...` : `Upload Semua ${scanStats.newCount} File Baru (${scanStats.estimatedTokens} Token • TAHUN ${activeYear})`}
                </button>
              </div>
            )}
          </div>
        )}

        {activeSubTab === 'drive-crud' && (
          <div className="space-y-4">
            <div className="flex flex-col md:flex-row gap-3">
              <select value={filterRhkCrud} onChange={(e) => setFilterRhkCrud(e.target.value)} className="p-2.5 text-xs rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold">
                <option value="ALL">Semua Folder RHK TAHUN {activeYear}</option>
                {RHK_BUCKETS.map((b) => (
                  <option key={b} value={b}>
                    {b === 'LAIN-LAIN' ? `LAIN-LAIN TAHUN ${activeYear}` : `${b} TAHUN ${activeYear}`} ({driveContents.rhkCounts?.[b] || 0})
                  </option>
                ))}
              </select>
              <input type="text" value={searchCrud} onChange={(e) => setSearchCrud(e.target.value)} placeholder={`Cari nama file di Google Drive ${activeYear}...`} className="flex-1 p-2.5 text-xs rounded-xl glossy-input" />
            </div>

            {editingFile && (
              <form onSubmit={handleSaveEditDriveFile} className="p-4 rounded-2xl bg-sky-950/60 border border-sky-400/50 space-y-3">
                <div className="text-xs font-black text-sky-300">Ganti Nama / Pindah Folder di Google Drive</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input type="text" value={editingFile.newName} onChange={(e) => setEditingFile({ ...editingFile, newName: e.target.value })} className="p-2.5 text-xs rounded-xl glossy-input" required />
                  <select value={editingFile.targetFolderId || ''} onChange={(e) => setEditingFile({ ...editingFile, targetFolderId: e.target.value })} className="p-2.5 text-xs rounded-xl glossy-input bg-slate-900 text-slate-100">
                    <option value="">Tetap di Folder Saat Ini</option>
                    {savedFolderLinks.filter((l) => !l.isRoot && l.folderId).map((l, i) => <option key={i} value={l.folderId}>{l.label}</option>)}
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setEditingFile(null)} className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-bold text-slate-300">Batal</button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-black">Simpan Perubahan</button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-2xl border border-sky-500/20 max-h-96 overflow-y-auto custom-scrollbar">
              <table className="w-full text-left text-xs text-slate-200 min-w-[680px]">
                <thead className="bg-slate-950 text-sky-400 font-bold border-b border-sky-500/30 sticky top-0">
                  <tr>
                    <th className="p-3">Nama File</th>
                    <th className="p-3">RHK</th>
                    <th className="p-3">Folder Drive</th>
                    <th className="p-3 text-right">Ukuran</th>
                    <th className="p-3 text-right">Aksi CRUD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 bg-slate-900/40">
                  {filteredCrudFiles.length > 0 ? filteredCrudFiles.map((f) => {
                    const isDup = driveDuplicateAnalysis.duplicateIdSet.has(f.id);
                    return (
                      <tr key={f.id} className={`hover:bg-sky-500/10 ${isDup ? 'bg-rose-950/25' : ''}`}>
                        <td className="p-3 font-bold text-white max-w-[260px] truncate">
                          {f.name}
                          {isDup && <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 text-[9px] font-black">DUPLIKAT</span>}
                        </td>
                        <td className="p-3"><span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">{f.rhkBucket} TAHUN {activeYear}</span></td>
                        <td className="p-3 text-[10px] text-slate-400">{f.folderName}</td>
                        <td className="p-3 text-right font-mono text-[10px] text-slate-300">{(f.size / 1024).toFixed(1)} KB</td>
                        <td className="p-3 text-right whitespace-nowrap space-x-1.5">
                          <a href={f.url} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg bg-slate-800 text-sky-300 text-[10px] font-bold">Lihat</a>
                          <button type="button" onClick={() => setEditingFile({ id: f.id, name: f.name, newName: f.name, targetFolderId: f.folderId })} className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-bold">Ganti Nama/Pindah</button>
                          <button type="button" onClick={() => handleDeleteDriveFile(f)} className="px-2 py-1 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[10px] font-bold">Hapus</button>
                        </td>
                      </tr>
                    );
                  }) : <tr><td colSpan="5" className="p-8 text-center text-slate-500">Belum ada file terbaca untuk tahun {activeYear}.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeSubTab === 'links' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {savedFolderLinks.length > 0 ? savedFolderLinks.map((item, idx) => (
              <div key={idx} className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${item.isRoot ? 'bg-emerald-950/30 border-emerald-500/40 md:col-span-2' : 'bg-slate-950/70 border-slate-700'}`}>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white truncate">{item.label} <span className="text-[10px] text-amber-300">({item.fileCount ?? 0} file)</span></div>
                  <div className="text-[9px] text-sky-400 font-mono truncate">{item.link}</div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button type="button" onClick={() => copyToClipboard(item.link, item.label)} className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black ${copiedKey === item.label ? 'bg-emerald-500 text-slate-950' : 'bg-sky-500/20 text-sky-300 border border-sky-500/40'}`}>
                    {copiedKey === item.label ? 'Tersalin' : 'Copy'}
                  </button>
                  <a href={item.link} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-200 text-[10px] font-bold">Buka</a>
                </div>
              </div>
            )) : <div className="md:col-span-2 text-center text-xs text-slate-500 py-6">Belum ada link folder.</div>}
          </div>
        )}

        {activeSubTab === 'settings-id' && (
          <form onSubmit={handleSaveDriveSettings} className="p-5 rounded-2xl bg-slate-900/70 border border-sky-500/30 space-y-4 max-w-2xl">
            <h4 className="text-sm font-black text-sky-300">Pengaturan ID / Link Folder Google Drive Utama</h4>
            <input type="text" value={folderId} onChange={(e) => setFolderId(e.target.value)} placeholder="https://drive.google.com/drive/folders/..." className="w-full p-3 text-xs rounded-xl glossy-input font-mono text-white" />
            {normalizedDriveLink && (
              <div className="p-3 rounded-xl bg-slate-950 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2">
                <a href={normalizedDriveLink} target="_blank" rel="noreferrer" className="text-xs text-emerald-300 font-mono truncate hover:underline">{normalizedDriveLink}</a>
                <button type="button" onClick={() => copyToClipboard(normalizedDriveLink, 'Root Folder Drive')} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-[10px] font-black">
                  {copiedKey === 'Root Folder Drive' ? 'Tersalin!' : 'Copy Link Drive'}
                </button>
              </div>
            )}
            <button type="submit" className="btn-3d-blue px-5 py-3 rounded-xl text-xs font-black text-slate-950">
              <i className="fa-solid fa-floppy-disk mr-1" /> Simpan & Auto-Sync Drive
            </button>
          </form>
        )}

        {activeSubTab === 'history' && (
          <div className="space-y-4">
            {editingHistoryItem && (
              <form onSubmit={handleSaveHistoryRename} className="p-4 rounded-2xl bg-sky-950/60 border border-sky-400/50 flex flex-col sm:flex-row gap-2">
                <input type="text" value={editingHistoryItem.newName} onChange={(e) => setEditingHistoryItem({ ...editingHistoryItem, newName: e.target.value })} className="flex-1 p-2.5 text-xs rounded-xl glossy-input" required />
                <button type="submit" className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-black">Simpan Nama</button>
                <button type="button" onClick={() => setEditingHistoryItem(null)} className="px-3 py-2 rounded-xl bg-slate-800 text-xs font-bold text-slate-300">Batal</button>
              </form>
            )}

            <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-500/30 max-h-72 overflow-y-auto custom-scrollbar space-y-2">
              <div className="text-xs font-black text-amber-300 mb-2">Riwayat File Duplikat Diabaikan ({duplicateLogs.length})</div>
              {duplicateLogs.length > 0 ? duplicateLogs.map((d) => (
                <div key={d.id} className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">{d.name} <span className="text-[10px] text-slate-400">({(d.size / 1024).toFixed(1)} KB • {d.monthLabel})</span></div>
                    <div className="text-[10px] text-amber-200/90">{d.reason}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button type="button" onClick={() => setEditingHistoryItem({ id: d.id, newName: d.name })} className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[9px] font-bold">Ganti Nama</button>
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-black">{d.action}</span>
                  </div>
                </div>
              )) : <div className="text-xs text-slate-500 italic text-center py-3">Belum ada riwayat file ganda.</div>}
            </div>

            <div className="p-4 rounded-2xl bg-slate-900/80 border border-sky-500/30 max-h-64 overflow-y-auto custom-scrollbar space-y-2">
              <div className="text-xs font-black text-sky-300 mb-2">Riwayat Folder Upload ({uploadHistory.length})</div>
              {uploadHistory.length > 0 ? uploadHistory.map((h, i) => (
                <div key={i} className="flex items-center justify-between text-xs border-b border-slate-800 pb-2">
                  <span className="font-bold text-amber-300">{h.kegiatan || h.label}</span>
                  <a href={h.link} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline truncate max-w-[320px]">{h.link}</a>
                </div>
              )) : <div className="text-xs text-slate-500 italic text-center py-4">Belum ada riwayat upload.</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}