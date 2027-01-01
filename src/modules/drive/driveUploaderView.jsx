import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { db } from '../../config/firebase';
import { ref, update, get, push, onValue, set } from 'firebase/database';
import {
  getCachedUserDriveToken,
  requestUserDriveToken,
  clearCachedUserDriveToken,
  ensureSingleFolder,
  uploadFileAsOwner,
  extractActivityOnly,
  listDriveExactFileKeys
} from '../../utils/googleDriveOauth';

const GAS_URL = 'https://script.google.com/macros/s/AKfycbxBe3YreOzUa4N-x9drTYCYHvzmzXFk2TSYmbJ6AXSIqxcfZAHqebv7N5Pk43iQYNzqdg/exec';
const SUPER_ADMIN_EMAIL = 'zaensyachrullah90@gmail.com';

const MONTH_NAMES = [
  '01. Januari', '02. Februari', '03. Maret', '04. April', '05. Mei', '06. Juni',
  '07. Juli', '08. Agustus', '09. September', '10. Oktober', '11. November', '12. Desember'
];

const MONTH_ALIAS_MAP = [
  { idx: 0, keys: ['jan', 'januari'] },
  { idx: 1, keys: ['feb', 'februari'] },
  { idx: 2, keys: ['mar', 'maret'] },
  { idx: 3, keys: ['apr', 'april'] },
  { idx: 4, keys: ['mei', 'may'] },
  { idx: 5, keys: ['jun', 'juni'] },
  { idx: 6, keys: ['jul', 'juli'] },
  { idx: 7, keys: ['agu', 'ags', 'agustus'] },
  { idx: 8, keys: ['sep', 'sept', 'september'] },
  { idx: 9, keys: ['okt', 'oktober'] },
  { idx: 10, keys: ['nov', 'nop', 'november'] },
  { idx: 11, keys: ['des', 'dec', 'desember'] }
];

const RHK_KEYS = ['RHK 1', 'RHK 2', 'RHK 3', 'RHK 4', 'RHK 5', 'RHK 6', 'RHK 7', 'RHK 8', 'RHK 9'];

// Riwayat otomatis dihapus setelah tanggal 15 pada bulan berikutnya
function isHistoryExpiredAfter15thNextMonth(timestamp, nowMs = Date.now()) {
  if (!timestamp) return false;
  const created = new Date(timestamp);
  if (Number.isNaN(created.getTime())) return false;

  const cutoff = new Date(created.getFullYear(), created.getMonth() + 1, 15, 23, 59, 59, 999);
  return nowMs > cutoff.getTime();
}

function pruneExpiredHistory(list = [], nowMs = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => !isHistoryExpiredAfter15thNextMonth(item?.timestamp, nowMs));
}

function getMonthCode(monthLabel = '') {
  const m = String(monthLabel || '').match(/^(\d{2})/);
  return m ? m[1] : '';
}

function normalizeSmartText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\.(pdf|xlsx|xls|doc|docx)$/i, '')
    .replace(/\b(rhk\s*[-_]?\s*[1-9]|skp\s*(19|20)\d{2})\b/gi, ' ')
    .replace(/\b\d{1,2}[-./]\d{1,2}[-./](?:19|20)?\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}\b/g, ' ')
    .replace(/[.;:,/\\\-–—−_()[\]{}'"`~!?@#$%^&*+=|<>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanActivityTitle(raw) {
  return String(raw || '')
    .replace(/\.(pdf|xlsx|xls|doc|docx)$/i, '')
    .replace(/\bRHK\s*[-_]?\s*[1-9]\b/gi, '')
    .replace(/\bSKP\s*(19|20)\d{2}\b/gi, '')
    .replace(/(?:^|[\s\-–—−]+)\d{1,2}[-./]\d{1,2}[-./](?:19|20)?\d{2}(?=$|[\s\-–—−]+)/g, ' ')
    .replace(/(?:^|[\s\-–—−]+)(?:19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}(?=$|[\s\-–—−]+)/g, ' ')
    .replace(/[;:,]+/g, ' ')
    .replace(/\s*[–—−]+\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—−/.;:]+|[\s\-–—−/.;:]+$/g, '')
    .trim();
}

function findMatchingDailyActivity(candidateTitle, dailyActivities = []) {
  const normCandidate = normalizeSmartText(candidateTitle);
  if (!normCandidate || !Array.isArray(dailyActivities) || dailyActivities.length === 0) {
    return null;
  }

  let best = null;
  let bestScore = 0;

  for (const act of dailyActivities) {
    const title = typeof act === 'string' ? act : (act?.kegiatan || act?.judul || act?.nama || act?.title || '');
    const normAct = normalizeSmartText(title);
    if (!normAct) continue;

    if (normAct === normCandidate) {
      return { title: cleanActivityTitle(title), rhk: act?.rhk || null, score: 1 };
    }

    if (normAct.length >= 10 && normCandidate.length >= 10 && (normAct.includes(normCandidate) || normCandidate.includes(normAct))) {
      const score = 0.92;
      if (score > bestScore) {
        bestScore = score;
        best = { title: cleanActivityTitle(title), rhk: act?.rhk || null, score };
      }
      continue;
    }

    const aTokens = new Set(normCandidate.split(' ').filter((w) => w.length >= 3));
    const bTokens = new Set(normAct.split(' ').filter((w) => w.length >= 3));
    if (aTokens.size && bTokens.size) {
      let inter = 0;
      aTokens.forEach((t) => { if (bTokens.has(t)) inter++; });
      const jaccard = inter / Math.max(aTokens.size, bTokens.size);
      if (jaccard >= 0.8 && jaccard > bestScore) {
        bestScore = jaccard;
        best = { title: cleanActivityTitle(title), rhk: act?.rhk || null, score: jaccard };
      }
    }
  }

  return best;
}

export default function DriveUploaderView({ userProfile, ownerIdentity, setIsLoading }) {
  const effectiveOwner = useMemo(() => ({
    uid: ownerIdentity?.uid || userProfile?.ownerUid || userProfile?.uid || '',
    email: ownerIdentity?.email || userProfile?.ownerEmail || userProfile?.email || '',
    nama: ownerIdentity?.nama || userProfile?.ownerName || userProfile?.nama || 'User'
  }), [ownerIdentity, userProfile]);
  const ownerKey = effectiveOwner.uid || effectiveOwner.email || '';

  const [realtimeTokens, setRealtimeTokens] = useState(
    Number(userProfile?.tokens ?? userProfile?.token ?? 0) || 0
  );
  const [isRealtimeAdmin, setIsRealtimeAdmin] = useState(
    String(userProfile?.role || '').toLowerCase() === 'admin' ||
    userProfile?.jabatanASN === 'ADMIN_SUPER' ||
    String(effectiveOwner.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL
  );

  useEffect(() => {
    const baseTokens = Number(userProfile?.tokens ?? userProfile?.token ?? 0) || 0;
    const baseAdmin =
      String(userProfile?.role || '').toLowerCase() === 'admin' ||
      userProfile?.jabatanASN === 'ADMIN_SUPER' ||
      String(effectiveOwner.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
    setRealtimeTokens(baseTokens);
    setIsRealtimeAdmin(baseAdmin);

    if (!effectiveOwner.uid) return;
    const userRef = ref(db, `users/${effectiveOwner.uid}`);
    const unsub = onValue(userRef, (snap) => {
      if (!snap.exists()) return;
      const val = snap.val() || {};
      const rawTokens = val.tokens !== undefined ? val.tokens : val.token;
      if (rawTokens !== undefined) setRealtimeTokens(Number(rawTokens) || 0);
      setIsRealtimeAdmin(
        String(val.role || '').toLowerCase() === 'admin' ||
        val.jabatanASN === 'ADMIN_SUPER' ||
        String(val.email || effectiveOwner.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL
      );
    });
    return () => unsub();
  }, [effectiveOwner.uid, effectiveOwner.email, userProfile?.role, userProfile?.jabatanASN, userProfile?.tokens, userProfile?.token]);

  const [folderId, setFolderId] = useState('');
  const [tahunSkp, setTahunSkp] = useState('2026');
  const [namingPattern, setNamingPattern] = useState('RHK {rhk} - {kegiatan} - {tanggal}');
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [uploadProgress, setUploadProgress] = useState('');

  const [dailyActivities, setDailyActivities] = useState([]);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [rhkFolderLinks, setRhkFolderLinks] = useState({});
  const [rhkMonthLinks, setRhkMonthLinks] = useState({});
  const [driveExistingKeys, setDriveExistingKeys] = useState(new Set());
  const [driveScanStatus, setDriveScanStatus] = useState('IDLE'); // IDLE | SCANNED | NO_TOKEN
  const [showHistory, setShowHistory] = useState(false);
  const [showFormatGuide, setShowFormatGuide] = useState(false);

  // Filter Panel Link RHK + Bulan (blueprint terkunci)
  const [linkFilterRhk, setLinkFilterRhk] = useState('All');
  const [linkFilterMonth, setLinkFilterMonth] = useState('All');

  // Filter Tabel Riwayat
  const [filterMonth, setFilterMonth] = useState('All');

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((type, title, message, duration = 6000) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), type, title, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, duration);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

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

  const normalizeYear = useCallback((y) => {
    const clean = String(y || '').replace(/\D/g, '');
    if (clean.length === 4) return clean;
    if (clean.length === 2) {
      const n = parseInt(clean, 10);
      return String(n >= 70 ? 1900 + n : 2000 + n);
    }
    return String(new Date().getFullYear());
  }, []);

  const parseFlexibleDate = useCallback((rawStr) => {
    if (!rawStr) return null;
    const s = String(rawStr).trim();

    let m = s.match(/\b(20\d{2}|19\d{2})[-./\s](\d{1,2})[-./\s](\d{1,2})\b/);
    if (m) {
      const month = parseInt(m[2], 10);
      if (month >= 1 && month <= 12) {
        return { year: normalizeYear(m[1]), monthIdx: month - 1, day: m[3].padStart(2, '0') };
      }
    }

    m = s.match(/\b(\d{1,2})[-./\s](\d{1,2})[-./\s](\d{2,4})\b/);
    if (m) {
      const month = parseInt(m[2], 10);
      if (month >= 1 && month <= 12) {
        return { year: normalizeYear(m[3]), monthIdx: month - 1, day: m[1].padStart(2, '0') };
      }
    }

    const lower = s.toLowerCase();
    for (const entry of MONTH_ALIAS_MAP) {
      for (const k of entry.keys) {
        if (new RegExp(`\\b${k}\\b`, 'i').test(lower)) {
          const yr = s.match(/\b(20\d{2}|19\d{2})\b/);
          return { year: yr ? yr[1] : normalizeYear(tahunSkp), monthIdx: entry.idx, day: '01' };
        }
      }
    }

    return null;
  }, [normalizeYear, tahunSkp]);

  const parseFilenameToArchivePath = useCallback((filename, yearOverride = '2026', activitiesOverride = null) => {
    const extMatch = String(filename || '').match(/(\.[^.]+)$/);
    const ext = extMatch ? extMatch[1] : '.pdf';
    const baseWithoutExt = String(filename || '').replace(/\.[^.]+$/, '').trim();

    const dateInfo = parseFlexibleDate(baseWithoutExt);
    const year = dateInfo?.year || normalizeYear(yearOverride || tahunSkp);
    const monthLabel = dateInfo ? MONTH_NAMES[dateInfo.monthIdx] : '00. Umum';

    const rhkMatch = baseWithoutExt.match(/\bRHK\s*[-_]?\s*([1-9])\b/i);
    const rhkNo = rhkMatch ? rhkMatch[1] : null;
    const rhkFolder = rhkNo ? `RHK ${rhkNo}` : 'LAIN-LAIN';

    let extractedActivity = extractActivityOnly(filename, rhkFolder);
    extractedActivity = cleanActivityTitle(extractedActivity);

    const sourceList = activitiesOverride || dailyActivities;
    const matchedDb = findMatchingDailyActivity(extractedActivity || baseWithoutExt, sourceList);

    const finalKegiatan = matchedDb?.title || extractedActivity || 'Kegiatan Umum';
    const resolvedRhkNo = rhkNo || (String(matchedDb?.rhk || '').match(/[1-9]/)?.[0] ?? null);
    const finalRhkFolder = resolvedRhkNo ? `RHK ${resolvedRhkNo}` : 'LAIN-LAIN';

    const dateStr = dateInfo
      ? `${dateInfo.day}-${String(dateInfo.monthIdx + 1).padStart(2, '0')}-${year}`
      : `01-01-${year}`;

    const hasFullFormat = /\bRHK\s*[-_]?\s*[1-9]\b/i.test(baseWithoutExt) && baseWithoutExt.includes(' - ');
    const suggestedName = hasFullFormat
      ? `${baseWithoutExt}${ext}`
      : `${namingPattern
          .replace(/\{rhk\}/gi, resolvedRhkNo || '0')
          .replace(/\{kegiatan\}/gi, finalKegiatan)
          .replace(/\{tanggal\}/gi, dateStr)
          .replace(/\{tahun\}/gi, year)
          .replace(/\{bulan\}/gi, monthLabel)}${ext}`;

    const yearFolder = `SKP ${year}`;
    const folderPath = [yearFolder, finalRhkFolder, monthLabel, finalKegiatan];
    const smartKey = `${year}__${finalRhkFolder.toLowerCase()}__${monthLabel.toLowerCase()}__${normalizeSmartText(finalKegiatan)}`;

    return {
      valid: true,
      year,
      rhkNo: resolvedRhkNo,
      rhkFolder: finalRhkFolder,
      monthLabel,
      kegiatan: finalKegiatan,
      smartKey,
      matchedFromDb: Boolean(matchedDb),
      suggestedName,
      folderPath,
      folders: folderPath
    };
  }, [parseFlexibleDate, normalizeYear, tahunSkp, dailyActivities, namingPattern]);

  const scanDriveFolderExactFiles = useCallback(async (rawFolderInput, interactivePrompt = false) => {
    const cleanId = extractFolderId(rawFolderInput);
    if (!cleanId) {
      setDriveExistingKeys(new Set());
      setDriveScanStatus('IDLE');
      return new Set();
    }

    let token = getCachedUserDriveToken(ownerKey, effectiveOwner.email);
    if (!token && interactivePrompt && import.meta.env.VITE_GOOGLE_CLIENT_ID) {
      try {
        token = await requestUserDriveToken({
          loginHint: effectiveOwner.email,
          ownerKey,
          prompt: ''
        });
      } catch {
        token = null;
      }
    }

    if (!token) {
      setDriveScanStatus('NO_TOKEN');
      return new Set();
    }

    try {
      const keys = await listDriveExactFileKeys(token, cleanId);
      setDriveExistingKeys(keys);
      setDriveScanStatus('SCANNED');
      return keys;
    } catch (err) {
      if (err?.status === 401) {
        clearCachedUserDriveToken(ownerKey);
        if (interactivePrompt && import.meta.env.VITE_GOOGLE_CLIENT_ID) {
          try {
            const refreshed = await requestUserDriveToken({
              loginHint: effectiveOwner.email,
              ownerKey,
              prompt: 'consent'
            });
            const keys = await listDriveExactFileKeys(refreshed, cleanId);
            setDriveExistingKeys(keys);
            setDriveScanStatus('SCANNED');
            return keys;
          } catch {}
        }
      }
      setDriveScanStatus('NO_TOKEN');
      return new Set();
    }
  }, [extractFolderId, ownerKey, effectiveOwner.email]);

  // Cek duplikat HANYA berdasarkan isi aktual Google Drive (bukan cache riwayat)
  const evaluateDriveDuplicate = useCallback((file, parsed, driveKeysSet) => {
    const size = Number(file.size) || 0;
    const rawKey = `${String(file.name || '').trim().toLowerCase()}__${size}`;
    const suggestedKey = `${String(parsed.suggestedName || file.name).trim().toLowerCase()}__${size}`;
    return driveKeysSet.has(rawKey) || driveKeysSet.has(suggestedKey);
  }, []);

  useEffect(() => {
    const unsubConfig = onValue(ref(db, 'settings/driveArchiveFormat'), (snap) => {
      if (snap.exists()) {
        const cfg = snap.val();
        if (cfg.tahunDefault) setTahunSkp(String(cfg.tahunDefault));
        if (cfg.namingPattern) setNamingPattern(String(cfg.namingPattern));
      }
    });

    if (!effectiveOwner.uid) return () => unsubConfig();

    const fetchInitData = async () => {
      try {
        const userRef = ref(db, `users/${effectiveOwner.uid}`);
        const snapshot = await get(userRef);
        if (snapshot.exists()) {
          const data = snapshot.val();
          const savedFolder = data.driveFolderId || '';
          setFolderId(savedFolder);

          const rawHistory = Array.isArray(data.driveUploadHistory) ? data.driveUploadHistory : [];
          const validHistory = pruneExpiredHistory(rawHistory);
          setUploadHistory(validHistory);

          // Bersihkan otomatis riwayat yang sudah lewat 15 hari bulan berikutnya di RTDB
          if (validHistory.length !== rawHistory.length || Array.isArray(data.driveUploadedFiles)) {
            await update(userRef, {
              driveUploadHistory: validHistory.length ? validHistory : null,
              driveUploadedFiles: null
            }).catch(() => {});
          }

          if (data.driveRhkFolderLinks && typeof data.driveRhkFolderLinks === 'object') {
            setRhkFolderLinks(data.driveRhkFolderLinks);
          }
          if (data.driveRhkMonthLinks && typeof data.driveRhkMonthLinks === 'object') {
            setRhkMonthLinks(data.driveRhkMonthLinks);
          }
          if (data.driveArchiveFormat?.tahunDefault) setTahunSkp(String(data.driveArchiveFormat.tahunDefault));
          if (data.driveArchiveFormat?.namingPattern) setNamingPattern(String(data.driveArchiveFormat.namingPattern));
          if (savedFolder) scanDriveFolderExactFiles(savedFolder, false);
        }

        const candidatePaths = [
          `kegiatan_harian/${effectiveOwner.uid}`,
          `daily_activities/${effectiveOwner.uid}`,
          `users/${effectiveOwner.uid}/kegiatanHarian`,
          `users/${effectiveOwner.uid}/dailyActivities`
        ];
        const collected = [];
        for (const p of candidatePaths) {
          const s = await get(ref(db, p)).catch(() => null);
          if (s?.exists()) {
            const val = s.val();
            if (Array.isArray(val)) collected.push(...val);
            else if (val && typeof val === 'object') collected.push(...Object.values(val));
          }
        }
        if (collected.length > 0) setDailyActivities(collected);
      } catch (err) {
        console.error('Gagal memuat data Arsip G-Drive dari Firebase:', err);
        showToast('warning', 'Database Tertunda', 'Gagal memuat riwayat/kegiatan harian dari Firebase.');
      }
    };

    fetchInitData();
    return () => unsubConfig();
  }, [effectiveOwner.uid, showToast, scanDriveFolderExactFiles]);

  useEffect(() => {
    if (selectedFiles.length === 0) return;
    setSelectedFiles((prev) => prev.map((f) => {
      const parsed = parseFilenameToArchivePath(f.name, tahunSkp, dailyActivities);
      const isDriveDup = evaluateDriveDuplicate(f, parsed, driveExistingKeys);
      return {
        ...f,
        ...parsed,
        isDuplicate: f.duplicateSource === 'BATCH' || isDriveDup,
        duplicateSource: isDriveDup ? 'DRIVE_FOLDER' : (f.duplicateSource === 'BATCH' ? 'BATCH' : null)
      };
    }));
  }, [tahunSkp, namingPattern, dailyActivities, driveExistingKeys, parseFilenameToArchivePath, evaluateDriveDuplicate]);

  const handleSaveDashboardFormatSync = async () => {
    const cleanId = extractFolderId(folderId);
    const payload = {
      tahunDefault: normalizeYear(tahunSkp),
      namingPattern: namingPattern.trim() || 'RHK {rhk} - {kegiatan} - {tanggal}',
      hierarchyTemplate: 'SKP {tahun} > RHK {rhk} > {bulan} > {kegiatan}',
      updatedAt: Date.now()
    };

    try {
      await update(ref(db, 'settings/driveArchiveFormat'), payload).catch(() => {});
      if (effectiveOwner.uid) {
        await update(ref(db, `users/${effectiveOwner.uid}`), {
          ...(cleanId ? { driveFolderId: folderId } : {}),
          driveArchiveFormat: payload
        });
      }
      if (cleanId) scanDriveFolderExactFiles(folderId, true);
      showToast('success', 'Format Tersinkron', 'Format nama & struktur folder tersimpan ke dashboard.');
    } catch (err) {
      showToast('error', 'Gagal Sinkron', err.message);
    }
  };

  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files || []);
    const seenExact = new Set();
    const driveKeysSet = await scanDriveFolderExactFiles(folderId, true);

    const filesWithMeta = files.map((file) => {
      const parsed = parseFilenameToArchivePath(file.name, tahunSkp, dailyActivities);
      const size = Number(file.size) || 0;
      const rawKey = `${file.name.trim().toLowerCase()}__${size}`;
      const suggestedKey = `${String(parsed.suggestedName || file.name).trim().toLowerCase()}__${size}`;

      const isBatchDup = seenExact.has(rawKey) || seenExact.has(suggestedKey);
      seenExact.add(rawKey);
      seenExact.add(suggestedKey);

      const isDriveDup = evaluateDriveDuplicate(file, parsed, driveKeysSet);

      return {
        rawFile: file,
        name: file.name,
        size,
        isDuplicate: isBatchDup || isDriveDup,
        duplicateSource: isDriveDup ? 'DRIVE_FOLDER' : (isBatchDup ? 'BATCH' : null),
        ...parsed
      };
    });

    setSelectedFiles(filesWithMeta);
  };

  const toBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = (error) => reject(error);
  });

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    showToast('info', 'Tersalin', 'Link Folder berhasil disalin ke clipboard.');
  };

  const fetchWithRetry = async (url, options, retries = 2, delay = 1500, timeoutMs = 45000) => {
    for (let i = 0; i < retries; i++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(timer);
        return response;
      } catch (err) {
        clearTimeout(timer);
        if (i === retries - 1) throw err;
        setUploadProgress(`Koneksi lambat/terputus! Retry otomatis ke-${i + 1}...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  };

  const handleUpload = async () => {
    const rootId = extractFolderId(folderId);

    if (!rootId) return showToast('warning', 'Folder Kosong', 'Silakan masukkan Link atau ID Folder Google Drive terlebih dahulu.');
    if (selectedFiles.length === 0) return showToast('warning', 'Belum Ada File', 'Pilih minimal 1 file untuk diarsipkan.');

    setIsLoading(true);
    setUploadProgress('Membaca isi folder Google Drive & mengecek duplikat (nama + ukuran)...');

    try {
      let activeOauthToken = getCachedUserDriveToken(ownerKey, effectiveOwner.email);
      if (!activeOauthToken && import.meta.env.VITE_GOOGLE_CLIENT_ID) {
        try {
          activeOauthToken = await requestUserDriveToken({
            loginHint: effectiveOwner.email,
            ownerKey,
            prompt: ''
          });
        } catch {}
      }

      const freshDriveKeys = activeOauthToken
        ? await scanDriveFolderExactFiles(folderId, false)
        : new Set();

      const recheckedFiles = selectedFiles.map((f) => {
        const parsed = f.folderPath?.length ? f : parseFilenameToArchivePath(f.name, tahunSkp, dailyActivities);
        const isDriveDup = activeOauthToken ? evaluateDriveDuplicate(f, parsed, freshDriveKeys) : false;
        return {
          ...f,
          ...parsed,
          isDuplicate: f.duplicateSource === 'BATCH' || isDriveDup,
          duplicateSource: isDriveDup ? 'DRIVE_FOLDER' : (f.duplicateSource === 'BATCH' ? 'BATCH' : null)
        };
      });
      setSelectedFiles(recheckedFiles);

      const uploadableFiles = recheckedFiles.filter((f) => !f.isDuplicate);
      const rejectedCount = recheckedFiles.length - uploadableFiles.length;

      if (uploadableFiles.length === 0) {
        setIsLoading(false);
        setUploadProgress('');
        return showToast('warning', 'Semua Ganda Ditolak', `Seluruh ${rejectedCount} file sama persis (nama & ukuran) di Google Drive ditolak otomatis.`);
      }

      const requiredTokens = Math.ceil(uploadableFiles.length / 3);
      const fallbackToken = parseInt(userProfile?.token !== undefined ? userProfile?.token : (userProfile?.tokens || 0), 10);
      const userToken = Number.isFinite(realtimeTokens) ? realtimeTokens : fallbackToken;
      const isAdmin = isRealtimeAdmin || String(userProfile?.role).toLowerCase() === 'admin' || userProfile?.jabatanASN === 'ADMIN_SUPER';

      if (!isAdmin && userToken < requiredTokens) {
        setIsLoading(false);
        setUploadProgress('');
        return showToast('error', 'Token Tidak Cukup', `Butuh ${requiredTokens} token untuk ${uploadableFiles.length} file baru. Saldo Anda: ${userToken}.`);
      }

      setUploadProgress('Mengecek & Menyiapkan Folder SKP > RHK > Bulan > Kegiatan...');

      const tasks = [
        effectiveOwner.uid
          ? update(ref(db, `users/${effectiveOwner.uid}`), { driveFolderId: folderId }).catch(() => {})
          : Promise.resolve()
      ];

      const BATCH_SIZE = 4;
      const allFolderLinksData = [];
      const folderCache = new Map();
      const nextRhkLinks = { ...rhkFolderLinks };
      const nextRhkMonthLinks = { ...rhkMonthLinks };
      let totalUploadedCount = 0;
      let totalFailedCount = 0;

      const ensureNestedArchivePath = async (token, parentRootId, parsed) => {
        let currentParentId = parentRootId;
        let cacheKey = parentRootId;
        let currentRhkKey = '';

        for (let idx = 0; idx < parsed.folderPath.length; idx++) {
          const seg = parsed.folderPath[idx];
          cacheKey = `${cacheKey}::${seg}`;
          let nextId = folderCache.get(cacheKey);
          if (!nextId) {
            nextId = await ensureSingleFolder(token, currentParentId, seg);
            folderCache.set(cacheKey, nextId);
          }
          currentParentId = nextId;

          // Simpan link level RHK (idx 1)
          if (idx === 1 && /^RHK\s*[1-9]$/i.test(seg)) {
            currentRhkKey = seg.toUpperCase().replace(/\s+/g, ' ');
            nextRhkLinks[currentRhkKey] = `https://drive.google.com/drive/folders/${nextId}`;
          }

          // Simpan link level RHK + Bulan (idx 2), misal: "RHK 1__12"
          if (idx === 2 && currentRhkKey) {
            const mCode = getMonthCode(seg);
            if (mCode) {
              nextRhkMonthLinks[`${currentRhkKey}__${mCode}`] = `https://drive.google.com/drive/folders/${nextId}`;
            }
          }
        }
        return currentParentId;
      };

      for (let i = 0; i < uploadableFiles.length; i += BATCH_SIZE) {
        const batch = uploadableFiles.slice(i, i + BATCH_SIZE);
        setUploadProgress(`Gelombang ${Math.floor(i / BATCH_SIZE) + 1} (File ${i + 1}–${Math.min(i + BATCH_SIZE, uploadableFiles.length)} / ${uploadableFiles.length})...`);

        try {
          if (activeOauthToken) {
            let batchUploaded = 0;
            for (const fileObj of batch) {
              const parsed = fileObj.folderPath?.length
                ? fileObj
                : parseFilenameToArchivePath(fileObj.name, tahunSkp, dailyActivities);

              let targetParentId;
              try {
                targetParentId = await ensureNestedArchivePath(activeOauthToken, rootId, parsed);
              } catch (err401) {
                if (err401?.status === 401) {
                  clearCachedUserDriveToken(ownerKey);
                  activeOauthToken = await requestUserDriveToken({ loginHint: effectiveOwner.email, ownerKey, prompt: 'consent' });
                  folderCache.clear();
                  targetParentId = await ensureNestedArchivePath(activeOauthToken, rootId, parsed);
                } else {
                  throw err401;
                }
              }

              let created;
              try {
                created = await uploadFileAsOwner(
                  activeOauthToken,
                  targetParentId,
                  fileObj.rawFile,
                  parsed.suggestedName || fileObj.name,
                  fileObj.rawFile.type || 'application/pdf',
                  effectiveOwner.email
                );
              } catch (uploadErr) {
                if (uploadErr?.status === 401) {
                  clearCachedUserDriveToken(ownerKey);
                  activeOauthToken = await requestUserDriveToken({ loginHint: effectiveOwner.email, ownerKey, prompt: 'consent' });
                  folderCache.clear();
                  targetParentId = await ensureNestedArchivePath(activeOauthToken, rootId, parsed);
                  created = await uploadFileAsOwner(
                    activeOauthToken,
                    targetParentId,
                    fileObj.rawFile,
                    parsed.suggestedName || fileObj.name,
                    fileObj.rawFile.type || 'application/pdf',
                    effectiveOwner.email
                  );
                } else {
                  throw uploadErr;
                }
              }

              batchUploaded++;
              totalUploadedCount++;
              allFolderLinksData.push({
                kegiatan: `${parsed.folderPath.join(' / ')}`,
                rhk: parsed.rhkFolder,
                bulan: parsed.monthLabel,
                tahun: parsed.year,
                smartKey: parsed.smartKey,
                link: `https://drive.google.com/drive/folders/${targetParentId}` || created.webViewLink
              });
            }

            if (batchUploaded > 0 && effectiveOwner.uid && !isAdmin) {
              await fetchWithRetry(GAS_URL, {
                method: 'POST',
                redirect: 'follow',
                body: JSON.stringify({
                  action: 'DEDUCT_TOKEN_ONLY',
                  folderId: rootId,
                  userUid: effectiveOwner.uid,
                  userEmail: effectiveOwner.email,
                  uploadedCount: batchUploaded,
                  filesPerToken: 3
                }),
                headers: { 'Content-Type': 'text/plain;charset=utf-8' }
              }).catch(() => {});
            }
          } else {
            const filesPayload = await Promise.all(batch.map(async (fileObj) => {
              const parsed = fileObj.folderPath?.length
                ? fileObj
                : parseFilenameToArchivePath(fileObj.name, tahunSkp, dailyActivities);
              return {
                name: parsed.suggestedName || fileObj.name,
                size: fileObj.size,
                kegiatan: parsed.kegiatan,
                mimeType: fileObj.rawFile.type || 'application/pdf',
                base64: await toBase64(fileObj.rawFile),
                subfolders: parsed.folderPath,
                skipIfExactDuplicate: true,
                forceReplace: false
              };
            }));

            const response = await fetchWithRetry(GAS_URL, {
              method: 'POST',
              redirect: 'follow',
              body: JSON.stringify({
                folderId: rootId,
                userUid: effectiveOwner.uid,
                userEmail: effectiveOwner.email,
                ownerUid: effectiveOwner.uid,
                ownerEmail: effectiveOwner.email,
                files: filesPayload
              }),
              headers: { 'Content-Type': 'text/plain;charset=utf-8' }
            });

            const result = await response.json();
            if (result.status !== 'success') {
              throw new Error(`Server menolak gelombang ke-${Math.floor(i / BATCH_SIZE) + 1}: ${result.message}`);
            }

            if (typeof result.uploadedCount === 'number') totalUploadedCount += result.uploadedCount;
            else totalUploadedCount += batch.length;

            if (Array.isArray(result.folderLinks)) {
              allFolderLinksData.push(...result.folderLinks);
            }
          }
        } catch {
          totalFailedCount += batch.length;
        }

        if (i + BATCH_SIZE < uploadableFiles.length) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }

      if (allFolderLinksData.length === 0) {
        const fallbackRootLink = `https://drive.google.com/drive/folders/${rootId}`;
        uploadableFiles.forEach((f) => {
          allFolderLinksData.push({ kegiatan: f.folderPath.join(' / '), link: fallbackRootLink });
        });
      }

      setRhkFolderLinks(nextRhkLinks);
      setRhkMonthLinks(nextRhkMonthLinks);

      const newHistory = pruneExpiredHistory([...uploadHistory]);
      if (effectiveOwner.uid && allFolderLinksData.length > 0) {
        allFolderLinksData.forEach((newLinkObj) => {
          const stamped = { ...newLinkObj, timestamp: Date.now() };
          const existingIndex = newHistory.findIndex((h) => (h.smartKey && h.smartKey === stamped.smartKey) || h.kegiatan === stamped.kegiatan);
          if (existingIndex > -1) newHistory[existingIndex] = stamped;
          else newHistory.push(stamped);
        });
        setUploadHistory(newHistory);
      }

      const shouldDeductToken = totalUploadedCount > 0;
      const actualCost = shouldDeductToken ? Math.ceil(totalUploadedCount / 3) : 0;

      if (effectiveOwner.uid) {
        const userRef = ref(db, `users/${effectiveOwner.uid}`);
        const snap = await get(userRef);

        const finalDbPayload = {
          driveUploadHistory: newHistory,
          driveUploadedFiles: null,
          driveRhkFolderLinks: nextRhkLinks,
          driveRhkMonthLinks: nextRhkMonthLinks
        };

        if (snap.exists() && shouldDeductToken && !activeOauthToken) {
          const userData = snap.val();
          const isUserAdmin = String(userData.role).toLowerCase() === 'admin' || userData.jabatanASN === 'ADMIN_SUPER';
          if (!isUserAdmin) {
            const freshToken = parseInt(userData.token !== undefined ? userData.token : (userData.tokens || 0), 10);
            const sisaTokenBaru = Math.max(0, freshToken - actualCost);
            finalDbPayload.token = sisaTokenBaru;
            finalDbPayload.tokens = sisaTokenBaru;
          }
        }

        tasks.push(update(userRef, finalDbPayload).catch(() => {}));
        tasks.push(push(ref(db, 'usage_logs'), {
          userUid: effectiveOwner.uid,
          nama: effectiveOwner.nama,
          email: effectiveOwner.email,
          menu: 'Arsip G-Drive',
          keterangan: `Arsip Hierarki (${activeOauthToken ? 'USER_OAUTH' : 'GAS_FALLBACK'}) ${totalUploadedCount} terupload, ${rejectedCount} ganda ditolak, ${totalFailedCount} gagal`,
          cost: actualCost,
          status: shouldDeductToken ? 'BERHASIL' : 'GAGAL_TOKEN_AMAN',
          timestamp: Date.now()
        }).catch(() => {}));
      }

      await Promise.allSettled(tasks);
      if (activeOauthToken) scanDriveFolderExactFiles(folderId, false);

      if (shouldDeductToken) {
        showToast(
          totalFailedCount === 0 ? 'success' : 'warning',
          'Upload Selesai',
          `${totalUploadedCount} file terupload, ${rejectedCount} ganda ditolak, ${totalFailedCount} gagal. ${actualCost} Token terpotong.`
        );
      } else {
        showToast('error', 'Upload Gagal', `Tidak ada file yang terupload (${totalFailedCount} gagal). Token AMAN (0 dipotong).`);
      }

      if (totalFailedCount === 0) setSelectedFiles([]);
      setShowHistory(true);
    } catch (error) {
      let customErrorMsg = error?.name === 'AbortError'
        ? 'Waktu unggah habis (timeout). Coba kurangi jumlah file per upload.'
        : (error?.message || 'Gagal upload.');

      if (customErrorMsg.includes('Failed to fetch') || customErrorMsg.includes('NetworkError') || customErrorMsg.includes('ERR_NAME_NOT_RESOLVED')) {
        customErrorMsg = 'Koneksi jaringan terputus total.';
      }

      try {
        await push(ref(db, 'usage_logs'), {
          userUid: effectiveOwner.uid || 'Unknown',
          nama: effectiveOwner.nama,
          email: effectiveOwner.email,
          menu: 'Arsip G-Drive',
          keterangan: `Gagal upload. Error: ${customErrorMsg.substring(0, 50)}`,
          cost: 0,
          status: 'GAGAL',
          timestamp: Date.now()
        });
      } catch {}

      showToast('error', 'Upload Gagal', `${customErrorMsg} (Token AMAN, 0 dipotong)`);
    } finally {
      setIsLoading(false);
      setUploadProgress('');
    }
  };

  const handleClearHistory = async () => {
    if (window.confirm('Hapus seluruh riwayat di database? (File di G-Drive TIDAK terhapus)')) {
      setUploadHistory([]);
      setDriveExistingKeys(new Set());

      if (effectiveOwner.uid) {
        await Promise.allSettled([
          set(ref(db, `users/${effectiveOwner.uid}/driveUploadHistory`), null),
          set(ref(db, `users/${effectiveOwner.uid}/driveUploadedFiles`), null)
        ]);
      }

      try {
        Object.keys(localStorage).forEach((k) => {
          if (k.toLowerCase().includes('drive') || k.toLowerCase().includes('egenlap_history')) {
            localStorage.removeItem(k);
          }
        });
        Object.keys(sessionStorage).forEach((k) => {
          if (k.toLowerCase().includes('drive') || k.toLowerCase().includes('egenlap_history')) {
            sessionStorage.removeItem(k);
          }
        });
      } catch {}

      if (folderId) {
        await scanDriveFolderExactFiles(folderId, false);
      }

      setSelectedFiles((prev) => prev.map((f) => ({
        ...f,
        isDuplicate: f.duplicateSource === 'BATCH',
        duplicateSource: f.duplicateSource === 'BATCH' ? 'BATCH' : null
      })));

      showToast('info', 'Riwayat Terhapus Bersih', 'Seluruh riwayat di database & cache lokal telah dihapus.');
    }
  };

  // Blueprint kartu Link RHK terfilter (RHK + Bulan)
  const displayedRhkLinks = useMemo(() => {
    const keys = linkFilterRhk === 'All' ? RHK_KEYS : [linkFilterRhk];
    const selectedMonthObj = linkFilterMonth === 'All'
      ? null
      : MONTH_NAMES.find((m) => m.startsWith(`${linkFilterMonth}.`));

    return keys.map((rhkKey) => {
      if (linkFilterMonth !== 'All') {
        const directMonthLink = rhkMonthLinks[`${rhkKey}__${linkFilterMonth}`] || '';
        return {
          key: `${rhkKey}__${linkFilterMonth}`,
          label: `${rhkKey} — ${selectedMonthObj || linkFilterMonth}`,
          link: directMonthLink
        };
      }
      return {
        key: rhkKey,
        label: rhkKey,
        link: rhkFolderLinks[rhkKey] || ''
      };
    });
  }, [linkFilterRhk, linkFilterMonth, rhkFolderLinks, rhkMonthLinks]);

  const filteredHistory = pruneExpiredHistory(uploadHistory).filter((item) => {
    if (filterMonth === 'All') return true;
    if (item.bulan) return String(item.bulan).startsWith(`${filterMonth}.`);
    if (!item.timestamp) return false;
    const date = new Date(item.timestamp);
    const monthStr = (date.getMonth() + 1).toString().padStart(2, '0');
    return monthStr === filterMonth;
  }).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  const toastStyles = {
    success: 'border-emerald-400/50 bg-slate-900/95 text-emerald-200 shadow-[0_12px_35px_rgba(16,185,129,0.28)]',
    error: 'border-rose-400/50 bg-slate-950/95 text-rose-200 shadow-[0_12px_35px_rgba(244,63,94,0.3)]',
    warning: 'border-amber-400/50 bg-slate-900/95 text-amber-200 shadow-[0_12px_35px_rgba(245,158,11,0.25)]',
    info: 'border-sky-400/50 bg-slate-900/95 text-sky-200 shadow-[0_12px_35px_rgba(56,189,248,0.25)]'
  };

  const toastIcons = {
    success: 'fa-circle-check text-emerald-400',
    error: 'fa-circle-xmark text-rose-400',
    warning: 'fa-triangle-exclamation text-amber-400',
    info: 'fa-circle-info text-sky-400'
  };

  const uploadableCount = selectedFiles.filter((f) => !f.isDuplicate).length;

  return (
    <div className="max-w-4xl mx-auto space-y-6 relative">
      {toast && (
        <div
          key={toast.id}
          style={{ animation: 'toastSlideIn 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards' }}
          className={`fixed top-5 right-5 z-[9999] max-w-sm w-[90vw] p-4 rounded-2xl border backdrop-blur-xl flex items-start gap-3 transition-all ${toastStyles[toast.type] || toastStyles.info}`}
        >
          <style>{`
            @keyframes toastSlideIn {
              0% { opacity: 0; transform: translateY(-14px) scale(0.96); }
              100% { opacity: 1; transform: translateY(0) scale(1); }
            }
          `}</style>
          <i className={`fa-solid ${toastIcons[toast.type] || toastIcons.info} text-xl mt-0.5 shrink-0`}></i>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-black tracking-wide uppercase">{toast.title}</div>
            <div className="text-[11px] text-slate-200 mt-0.5 leading-snug">{toast.message}</div>
          </div>
          <button onClick={() => setToast(null)} className="text-slate-400 hover:text-white text-xs px-1 transition-colors" aria-label="Tutup notifikasi">
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
      )}

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 shadow-2xl">
        <div className="border-b border-sky-500/20 pb-4 mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-bold text-sky-300 flex items-center">
              <i className="fa-brands fa-google-drive text-sky-400 fa-3d-icon mr-2"></i> Smart Auto-Archive G-Drive
            </h3>
            <p className="text-[10px] text-slate-400 mt-1 font-mono">
              Owner Aktif: <span className="text-emerald-300">{effectiveOwner.email || effectiveOwner.nama}</span> • Ref Kegiatan Harian: <span className="text-sky-300">{dailyActivities.length} item</span> • Sisa Token: <span className="text-amber-300">{isRealtimeAdmin ? '∞ Unlimited' : `${realtimeTokens} Token`}</span> • Cek Ganda: <span className="text-sky-300">{driveScanStatus === 'SCANNED' ? `Drive (${driveExistingKeys.size} file)` : 'Live Drive'}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowFormatGuide(!showFormatGuide)}
              className="text-xs bg-slate-800/80 hover:bg-slate-700 px-3 py-2 rounded-xl border border-emerald-500/30 text-emerald-300 font-bold"
            >
              <i className="fa-solid fa-sliders mr-1"></i> Format Dashboard
            </button>

            <button
              type="button"
              onClick={() => setShowHistory(!showHistory)}
              className="text-xs bg-slate-800/80 hover:bg-slate-700 px-4 py-2 rounded-xl border border-sky-500/30 text-sky-300 font-bold shadow-md transition-all flex items-center gap-2"
            >
              <i className={`fa-solid fa-folder-${showHistory ? 'open text-amber-400' : 'closed text-sky-400'}`}></i>
              History Link Drive {showHistory ? <i className="fa-solid fa-chevron-up text-[10px]"></i> : <i className="fa-solid fa-chevron-down text-[10px]"></i>}
            </button>

            <span className="text-xs bg-rose-950/80 px-3 py-2 rounded-xl border border-rose-500/50 text-rose-300 font-bold shadow-lg flex items-center">
              <i className="fa-solid fa-coins text-amber-400 mr-1 animate-pulse"></i> Tarif: 1 Token / 3 File
            </span>
          </div>
        </div>

        {/* Link Folder RHK 1-9 dengan Filter RHK + Bulan (langsung mengarah ke folder target) */}
        <div className="mb-6 p-4 bg-slate-900/70 rounded-2xl border border-sky-500/25">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
            <div>
              <div className="text-xs font-bold text-sky-300">
                <i className="fa-solid fa-folder-tree text-amber-400 mr-1"></i> Link Folder RHK 1–9
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                Filter RHK &amp; Bulan untuk langsung membuka folder Drive tujuan • Riwayat otomatis terhapus tgl 15 bulan berikutnya
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                value={linkFilterRhk}
                onChange={(e) => setLinkFilterRhk(e.target.value)}
                className="bg-slate-950 text-[10px] text-amber-300 border border-amber-500/30 rounded-lg px-2 py-1.5 font-bold focus:outline-none focus:border-amber-400"
              >
                <option value="All">Semua RHK</option>
                {RHK_KEYS.map((rk) => (
                  <option key={rk} value={rk}>{rk}</option>
                ))}
              </select>

              <select
                value={linkFilterMonth}
                onChange={(e) => setLinkFilterMonth(e.target.value)}
                className="bg-slate-950 text-[10px] text-sky-300 border border-sky-500/30 rounded-lg px-2 py-1.5 font-bold focus:outline-none focus:border-sky-400"
              >
                <option value="All">Semua Bulan (Root RHK)</option>
                {MONTH_NAMES.map((label, idx) => (
                  <option key={label} value={String(idx + 1).padStart(2, '0')}>{label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className={`grid gap-2 ${displayedRhkLinks.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
            {displayedRhkLinks.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-[10px] font-mono"
              >
                <span className="font-bold text-amber-300 truncate">{item.label}</span>
                {item.link ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-400 hover:text-sky-300 font-bold"
                      title={item.link}
                    >
                      Buka Link
                    </a>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(item.link)}
                      className="text-slate-300 hover:text-white px-1.5 py-0.5 rounded bg-slate-800"
                      title="Salin Link"
                    >
                      <i className="fa-solid fa-copy"></i>
                    </button>
                  </div>
                ) : (
                  <span className="text-slate-600 italic shrink-0">Belum ada</span>
                )}
              </div>
            ))}
          </div>
        </div>

        {showFormatGuide && (
          <div className="mb-6 p-4 bg-slate-900/85 rounded-2xl border border-emerald-500/30 space-y-3">
            <div className="text-xs font-bold text-emerald-300">
              Sinkronisasi Format Nama File & Struktur Folder dengan Dashboard
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <label className="block text-[10px] text-slate-400 mb-1">Tahun SKP</label>
                <input
                  type="text"
                  value={tahunSkp}
                  onChange={(e) => setTahunSkp(e.target.value)}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-mono text-amber-300"
                />
              </div>
              <div className="md:col-span-6">
                <label className="block text-[10px] text-slate-400 mb-1">Pola Format Nama File</label>
                <input
                  type="text"
                  value={namingPattern}
                  onChange={(e) => setNamingPattern(e.target.value)}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-mono text-white"
                />
              </div>
              <div className="md:col-span-3 flex items-end">
                <button
                  type="button"
                  onClick={handleSaveDashboardFormatSync}
                  className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black"
                >
                  Simpan & Sync
                </button>
              </div>
            </div>
            <div className="text-[10px] text-slate-400 font-mono">
              Hierarki Drive: <span className="text-emerald-300">SKP {normalizeYear(tahunSkp)} &gt; RHK 1-9 &gt; 01. Januari..12. Desember &gt; Kegiatan (Smart Dedup)</span>
            </div>
          </div>
        )}

        {showHistory && (
          <div className="mb-6 animate-fade-in-down">
            <div className="p-4 bg-slate-900/80 rounded-2xl border border-amber-500/30 shadow-inner">
              <div className="flex flex-col md:flex-row justify-between md:items-center border-b border-slate-700/50 pb-3 mb-3 gap-3">
                <h4 className="text-[12px] font-bold text-amber-300">
                  <i className="fa-solid fa-clock-rotate-left mr-1"></i> Rekap Link Folder Laporan Harian
                </h4>

                <div className="flex items-center gap-2">
                  <select
                    value={filterMonth}
                    onChange={(e) => setFilterMonth(e.target.value)}
                    className="bg-slate-950 text-[10px] text-sky-300 border border-sky-500/30 rounded-lg p-1.5 focus:outline-none focus:border-sky-400"
                  >
                    <option value="All">Semua Bulan</option>
                    {MONTH_NAMES.map((label, idx) => (
                      <option key={label} value={String(idx + 1).padStart(2, '0')}>{label}</option>
                    ))}
                  </select>

                  {uploadHistory.length > 0 && (
                    <button onClick={handleClearHistory} className="text-[10px] text-rose-400 hover:text-rose-300 font-bold bg-rose-950/50 px-2.5 py-1.5 rounded-lg border border-rose-500/30 transition-all flex items-center">
                      <i className="fa-solid fa-trash mr-1"></i> Reset Riwayat
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-[250px] overflow-y-auto custom-scrollbar pr-1 rounded-lg">
                {filteredHistory.length > 0 ? (
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-900/95 backdrop-blur-sm z-10">
                      <tr className="border-b border-slate-700 text-[10px] text-sky-400">
                        <th className="p-2 font-bold whitespace-nowrap">Tanggal</th>
                        <th className="p-2 font-bold w-1/2">Path SKP / RHK / Bulan / Kegiatan</th>
                        <th className="p-2 font-bold">Link Drive</th>
                        <th className="p-2 font-bold text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHistory.map((item, idx) => (
                        <tr key={idx} className="border-b border-slate-800/50 hover:bg-slate-800/60 transition-colors">
                          <td className="p-2 text-[10px] text-amber-300 whitespace-nowrap font-mono">
                            {item.timestamp ? new Date(item.timestamp).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'}
                          </td>
                          <td className="p-2">
                            <span className="text-[11px] text-slate-200 font-bold leading-tight block" title={item.kegiatan}>
                              {item.kegiatan}
                            </span>
                          </td>
                          <td className="p-2">
                            <a href={item.link} target="_blank" rel="noopener noreferrer" className="text-[9px] text-sky-400 hover:text-sky-300 truncate font-mono block max-w-[150px] md:max-w-[200px]">
                              {item.link}
                            </a>
                          </td>
                          <td className="p-2 text-center align-middle">
                            <button
                              onClick={() => copyToClipboard(item.link)}
                              className="bg-sky-900/40 hover:bg-sky-500 border border-sky-500/30 text-sky-300 hover:text-white px-2 py-1.5 rounded-lg inline-flex items-center justify-center gap-1 transition-all shadow-sm active:scale-95"
                              title="Copy Link Folder"
                            >
                              <i className="fa-solid fa-copy text-[10px]"></i> <span className="text-[9px] font-bold">COPY</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="text-center text-[10px] text-slate-500 py-6 italic border border-dashed border-slate-700 rounded-xl bg-slate-900/30">
                    <i className="fa-solid fa-folder-open text-3xl text-slate-700 mb-2 block"></i>
                    Belum ada history folder pada bulan ini. Lakukan upload file terlebih dahulu.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
          <div className="md:col-span-6 flex flex-col space-y-4 max-h-[500px]">
            <div className="p-5 bg-slate-900/60 rounded-2xl border border-sky-500/30 shrink-0 shadow-inner relative overflow-hidden">
              <div className="absolute top-0 right-0 w-2 h-full bg-emerald-500/20"></div>
              <label className="block text-xs font-bold text-sky-300 mb-2"><i className="fa-solid fa-link text-emerald-400 mr-1"></i> Root Folder Utama (Bisa Link / ID)</label>
              <input
                type="text"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                onBlur={() => scanDriveFolderExactFiles(folderId, true)}
                placeholder="Contoh: https://drive.google.com/drive/folders/1A2b3C..."
                className="w-full p-3 text-xs rounded-xl glossy-input font-mono font-bold text-slate-200 border-slate-600 focus:border-sky-500"
              />
              <div className="mt-3 flex items-center gap-2">
                <span className="text-[10px] text-slate-400 font-bold">Tahun SKP:</span>
                <input
                  type="text"
                  value={tahunSkp}
                  onChange={(e) => setTahunSkp(e.target.value)}
                  className="w-24 p-1.5 text-xs rounded-lg glossy-input font-mono font-bold text-amber-300 text-center"
                />
                <button
                  type="button"
                  onClick={() => scanDriveFolderExactFiles(folderId, true)}
                  className="ml-auto px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-sky-500/30 text-[10px] font-bold text-sky-300"
                >
                  <i className="fa-solid fa-rotate mr-1"></i> Scan Ulang Drive
                </button>
              </div>
              <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
                *Alur: <b>SKP {normalizeYear(tahunSkp)} &gt; RHK 1–9 &gt; 01. Januari..12. Desember &gt; Kegiatan</b>. Cek duplikat membaca isi folder Google Drive (nama &amp; ukuran persis).
              </p>
            </div>

            <div className="glossy-blue-card p-5 rounded-2xl border border-sky-500/20 text-xs text-slate-300 space-y-2 shadow-sm">
              <p className="font-bold text-sky-400"><i className="fa-solid fa-robot mr-1"></i> Smart Archive Rules</p>
              <p className="text-[10px] leading-relaxed border-t border-slate-700/50 pt-3 mt-2">
                Format nama file:<br />
                <b className="text-amber-300 font-mono text-[9px] block my-1.5 bg-slate-900 p-1.5 rounded border border-slate-700">RHK 9 - Berperan aktif dalam memanfaatkan, menggunakan, melibatkan dan menyebarkan Media Sosial untuk menyampaikan semua program di Kementerian Sosial - 30-12-2026.pdf</b>
                Folder kegiatan: <b className="text-emerald-400 font-mono text-[9px]">Berperan aktif ... Kementerian Sosial</b> (tanpa tanggal, di dalam <span className="text-sky-300">SKP 2026 / RHK 9 / 12. Desember</span>).
              </p>
            </div>
          </div>

          <div className="md:col-span-6 flex flex-col space-y-4 max-h-[500px]">
            <div className="flex flex-col items-center justify-center border-2 border-dashed border-sky-500/40 rounded-2xl p-6 bg-slate-900/50 hover:bg-slate-900/80 transition-all cursor-pointer h-32 shrink-0 group shadow-inner">
              <input type="file" multiple accept=".pdf,.xlsx,.xls,.doc,.docx" onChange={handleFileChange} className="hidden" id="driveInputFile" />

              <label htmlFor="driveInputFile" className="flex flex-col items-center cursor-pointer w-full text-center h-full justify-center">
                <div className="h-10 w-10 rounded-full bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                  <i className="fa-solid fa-file-pdf text-xl text-sky-400 fa-3d-icon"></i>
                </div>
                <span className="text-sm font-bold text-slate-200 group-hover:text-sky-300 transition-colors">Pilih File Arsip untuk Diklasifikasi</span>
                <span className="text-[9px] text-slate-400 mt-1">(Blok banyak file sekaligus • Tolak ganda otomatis)</span>
              </label>
            </div>

            {selectedFiles.length > 0 && (
              <div className="flex-grow overflow-y-auto custom-scrollbar pr-2 space-y-2 border border-slate-700/50 rounded-xl p-3 bg-slate-900/30">
                <div className="flex justify-between items-center sticky top-0 bg-slate-900/95 backdrop-blur-sm pb-2 z-10 mb-2 border-b border-slate-700/50">
                  <span className="text-[10px] text-sky-400 font-bold">
                    <i className="fa-solid fa-list-check text-emerald-400 mr-1"></i> Antrean ({uploadableCount} Baru / {selectedFiles.length} Total)
                  </span>
                  <span className="text-[9px] font-bold text-white bg-rose-600 px-2 py-1 rounded-md shadow-md">
                    Biaya: {Math.ceil(uploadableCount / 3)} Token
                  </span>
                </div>

                {selectedFiles.map((file, i) => (
                  <div key={i} className={`p-2.5 bg-slate-950/70 rounded-xl border ${file.isDuplicate ? 'border-rose-500/40' : 'border-sky-500/20'} shadow-sm relative overflow-hidden`}>
                    <div className="text-[10px] text-white font-bold truncate mb-1 pr-6" title={file.suggestedName || file.name}>
                      <i className={`fa-solid fa-file-pdf ${file.isDuplicate ? 'text-rose-400' : 'text-emerald-400'} mr-1`}></i> {file.suggestedName || file.name}
                    </div>
                    {file.matchedFromDb && (
                      <div className="text-[9px] text-sky-300 font-bold">
                        <i className="fa-solid fa-database mr-1"></i> Cocok dengan database kegiatan harian
                      </div>
                    )}
                    {file.isDuplicate && (
                      <div className="text-[9px] font-bold text-rose-400 mt-1">
                        <i className="fa-solid fa-ban"></i> Ditolak: File sama persis (nama &amp; ukuran) {file.duplicateSource === 'DRIVE_FOLDER' ? 'di folder Google Drive' : 'di antrean yang sama'}
                      </div>
                    )}
                    <div className="text-[8px] font-mono text-emerald-400 flex flex-wrap items-center gap-1 mt-1.5">
                      <i className="fa-solid fa-folder-open text-amber-500 mr-0.5"></i>
                      {(file.folderPath || []).map((f, idx) => (
                        <span key={idx} className="bg-slate-900 px-1.5 py-0.5 rounded border border-slate-700 text-slate-300">{f}</span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-auto pt-3 shrink-0">
              <button
                onClick={handleUpload}
                disabled={uploadableCount === 0 || !folderId}
                className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 shadow-[0_10px_20px_rgba(14,165,233,0.2)] disabled:opacity-40 disabled:grayscale uppercase text-xs transition-all hover:scale-[1.02] hover:shadow-[0_15px_25px_rgba(14,165,233,0.4)] active:scale-95 flex items-center justify-center gap-2"
              >
                <i className="fa-brands fa-google-drive text-blue-700 text-lg"></i>
                Upload ke Google Drive (Tolak Ganda)
              </button>
              {uploadProgress && (
                <p className="text-center text-[10px] text-amber-300 font-bold mt-3 animate-pulse">
                  <i className="fa-solid fa-cloud-arrow-up mr-1"></i> {uploadProgress}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}