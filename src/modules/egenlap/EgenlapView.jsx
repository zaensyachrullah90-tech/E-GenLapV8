import React, { useState, useMemo, useEffect, useRef } from 'react';
import { db } from '../../config/firebase';
import { ref, onValue, update, push, serverTimestamp } from 'firebase/database';
import { executeFullGeneratePDF } from '../../utils/pdfEngine';
import MenuTokenCard from '../../components/MenuTokenCard';
import { useRealtimeTokenState } from '../../hooks/useRealtimeTokenState';
import {
  consumeMenuTokens,
  refundMenuTokens,
  calculateDynamicMenuCost,
  isSuperAdmin
} from '../../utils/tokenEngine';

const DRAFT_CACHE_KEY = 'egenlap_form_draft_cache';
const RHK_CACHE_KEY = 'egenlap_master_rhk_cache_v1';

function isFirebaseSentinel(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Object.prototype.hasOwnProperty.call(value, '.sv')
  );
}

function sanitizeForFirebase(value, seen = new WeakSet()) {
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return null;
  }
  if (value === null || typeof value !== 'object') {
    return Number.isNaN(value) ? null : value;
  }
  if (isFirebaseSentinel(value)) {
    return value;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (seen.has(value)) {
    return null;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirebase(item, seen));
  }

  const cleaned = {};
  Object.entries(value).forEach(([k, v]) => {
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
      return;
    }
    cleaned[k] = sanitizeForFirebase(v, seen);
  });
  return cleaned;
}

function normalizeRhkSnapshot(data) {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.filter(Boolean).map((item, idx) => ({
      id: String(idx),
      ...(typeof item === 'object' && item !== null ? item : { rhk: item })
    }));
  }
  return Object.keys(data).map((key) => ({
    id: key,
    ...(typeof data[key] === 'object' && data[key] !== null ? data[key] : { rhk: data[key] })
  }));
}

function readCachedRhkList() {
  try {
    const raw = localStorage.getItem(RHK_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.rows)) return parsed.rows;
    return [];
  } catch {
    return [];
  }
}

function writeCachedRhkList(rows) {
  try {
    localStorage.setItem(
      RHK_CACHE_KEY,
      JSON.stringify({ updatedAt: Date.now(), rows })
    );
  } catch {
    // Abaikan error quota localStorage
  }
}

export default function EgenlapView({
  userProfile,
  ownerIdentity,
  paymentSettings: paymentProp,
  remoteRules: rulesProp,
  onBuyToken,
  onNavigateToken,
  setIsLoading,
  showToast
}) {
  const initialCachedRhk = useMemo(() => readCachedRhkList(), []);
  const [dbMasterRhk, setDbMasterRhk] = useState(() => initialCachedRhk);
  const [dbStatus, setDbStatus] = useState(() => ({
    rhkState: initialCachedRhk.length > 0 ? 'cached' : 'ready',
    rhkCount: initialCachedRhk.length,
    matchedCount: initialCachedRhk.length,
    errorMsg: '',
    dbUrl: db?.app?.options?.databaseURL || '(tidak terdeteksi)'
  }));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showTokenModal, setShowTokenModal] = useState(false);
  const submitLockRef = useRef(false);

  const {
    uid: activeUid,
    balance: liveBalance,
    dbUser,
    paymentSettings,
    remoteRules
  } = useRealtimeTokenState(userProfile, ownerIdentity, paymentProp, rulesProp);

  const adminFlag = isSuperAdmin(userProfile, ownerIdentity, dbUser);
  const tokenCalc = useMemo(
    () => calculateDynamicMenuCost('egenlap', paymentSettings, remoteRules, 1),
    [paymentSettings, remoteRules]
  );
  const tokenCost = adminFlag ? 0 : tokenCalc.cost;
  const isTokenInsufficient = !adminFlag && liveBalance < tokenCost;

  const notify = (type, title, message) => {
    if (typeof showToast === 'function') {
      showToast(type, title, message, { duration: 6000 });
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('egenlap:toast', { detail: { type, title, message } })
      );
    }
  };

  const handleGoToTopUp = () => {
    setShowTokenModal(false);
    if (typeof onBuyToken === 'function') {
      onBuyToken('egenlap', tokenCost);
      return;
    }
    if (typeof onNavigateToken === 'function') {
      onNavigateToken();
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('egenlap:navigate', { detail: { tab: 'token', menuKey: 'egenlap' } })
      );
      window.dispatchEvent(
        new CustomEvent('egenlap:token-empty', { detail: { required: tokenCost, balance: liveBalance } })
      );
    }
  };

  const getCachedValue = (key, fallback) => {
    try {
      const saved = localStorage.getItem(DRAFT_CACHE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return parsed[key] !== undefined ? parsed[key] : fallback;
      }
    } catch {
      // Abaikan error cache localStorage
    }
    return fallback;
  };

  const [suratList, setSuratList] = useState(() =>
    getCachedValue('suratList', [{ dasar: '', perihal: '', tanggalSurat: '' }])
  );
  const [rhkSelect, setRhkSelect] = useState(() => getCachedValue('rhkSelect', ''));
  const [subLaporanSelect, setSubLaporanSelect] = useState(() => getCachedValue('subLaporanSelect', ''));
  const [tanggal, setTanggal] = useState(() => getCachedValue('tanggal', ''));
  const [waktu, setWaktu] = useState(() => getCachedValue('waktu', ''));
  const [lokasi, setLokasi] = useState(() => getCachedValue('lokasi', ''));

  const [graduasiList, setGraduasiList] = useState(() =>
    getCachedValue('graduasiList', [
      { no: 1, nik: '', nama: '', desa: '', kec: '', jenisGraduasi: 'Graduasi Mandiri Sejahtera', ket: '' }
    ])
  );
  const [p2k2List, setP2K2List] = useState(() =>
    getCachedValue('p2k2List', [
      { kelompok: '', modul: 'Modul 1: Pengasuhan & Pendidikan Anak', hadir: '', absen: '' }
    ])
  );
  const [supervisiList, setSupervisiList] = useState(() =>
    getCachedValue('supervisiList', [{ pendamping: '', wilayah: '', kendala: '', solusi: '' }])
  );
  const [hasilUmum, setHasilUmum] = useState(() => getCachedValue('hasilUmum', ''));
  const [catatanUmum, setCatatanUmum] = useState(() => getCachedValue('catatanUmum', ''));

  const [fotoList, setFotoList] = useState([]);
  const [lampiranList, setLampiranList] = useState([]);

  const fotoReplaceInputRef = useRef(null);
  const lampiranReplaceInputRef = useRef(null);
  const [fotoReplaceIdx, setFotoReplaceIdx] = useState(null);
  const [lampiranReplaceIdx, setLampiranReplaceIdx] = useState(null);

  useEffect(() => {
    try {
      const draftData = {
        suratList,
        rhkSelect,
        subLaporanSelect,
        tanggal,
        waktu,
        lokasi,
        hasilUmum,
        catatanUmum,
        graduasiList,
        p2k2List,
        supervisiList
      };
      localStorage.setItem(DRAFT_CACHE_KEY, JSON.stringify(draftData));
    } catch (e) {
      console.warn('[DRAFT CACHE] Gagal menyimpan draft ke localStorage:', e);
    }
  }, [
    suratList,
    rhkSelect,
    subLaporanSelect,
    tanggal,
    waktu,
    lokasi,
    hasilUmum,
    catatanUmum,
    graduasiList,
    p2k2List,
    supervisiList
  ]);

  const handleClearFormCache = () => {
    if (!window.confirm('Apakah Anda yakin ingin mengosongkan riwayat draft pengisian pada perangkat ini?')) {
      return;
    }
    localStorage.removeItem(DRAFT_CACHE_KEY);
    setSuratList([{ dasar: '', perihal: '', tanggalSurat: '' }]);
    setRhkSelect('');
    setSubLaporanSelect('');
    setTanggal('');
    setWaktu('');
    setLokasi('');
    setHasilUmum('');
    setCatatanUmum('');
    setGraduasiList([
      { no: 1, nik: '', nama: '', desa: '', kec: '', jenisGraduasi: 'Graduasi Mandiri Sejahtera', ket: '' }
    ]);
    setP2K2List([{ kelompok: '', modul: 'Modul 1: Pengasuhan & Pendidikan Anak', hadir: '', absen: '' }]);
    setSupervisiList([{ pendamping: '', wilayah: '', kendala: '', solusi: '' }]);
    notify('success', 'Cache Dibersihkan', 'Riwayat draft pengisian pada perangkat ini berhasil dihapus.');
  };

  useEffect(() => {
    const rhkRef = ref(db, 'master_rhk');
    const unsubscribe = onValue(
      rhkRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const list = normalizeRhkSnapshot(snapshot.val());
          setDbMasterRhk(list);
          writeCachedRhkList(list);
          setDbStatus((prev) => ({
            ...prev,
            rhkState: 'synced',
            rhkCount: list.length,
            errorMsg: ''
          }));
        } else {
          setDbMasterRhk([]);
          writeCachedRhkList([]);
          setDbStatus((prev) => ({
            ...prev,
            rhkState: 'empty',
            rhkCount: 0,
            errorMsg: 'Node master_rhk kosong / tidak ada'
          }));
        }
      },
      (error) => {
        console.error('[master_rhk error]', error.code, error.message);
        const cachedFallback = readCachedRhkList();
        if (cachedFallback.length > 0) {
          setDbMasterRhk(cachedFallback);
          setDbStatus((prev) => ({
            ...prev,
            rhkState: 'cached-fallback',
            rhkCount: cachedFallback.length,
            errorMsg: `${error.code || 'ERROR'}: ${error.message}`
          }));
        } else {
          setDbStatus((prev) => ({
            ...prev,
            rhkState: 'error',
            rhkCount: 0,
            errorMsg: `${error.code || 'ERROR'}: ${error.message}`
          }));
        }
      }
    );
    return () => unsubscribe();
  }, []);

  const smartRhkDatabase = useMemo(() => {
    const userJabatan = String(
      userProfile?.jabatanPKH || userProfile?.jabatanASN || userProfile?.jabatan || ''
    )
      .toUpperCase()
      .trim();

    const isKatim =
      userJabatan.includes('KATIM') ||
      userJabatan.includes('KABKOT') ||
      userJabatan.includes('KORKAB') ||
      userJabatan.includes('KORWIL') ||
      userJabatan.includes('SUPERVISOR') ||
      userJabatan.includes('LEADER');

    const defaultOptions = [
      {
        value: 'Pemberdayaan & Graduasi KPM PKH',
        label: 'RHK 1: Pemberdayaan & Graduasi KPM PKH',
        noRhk: '1',
        subOptions: [
          'Verifikasi & Pendampingan KPM Graduasi Mandiri Sejahtera',
          'Penilaian Kelayakan Usaha KPM Sejahtera',
          'Edukasi Kemandirian Ekonomi KPM PKH'
        ]
      },
      {
        value: 'Pertemuan Peningkatan Kemampuan Keluarga (P2K2)',
        label: 'RHK 2: Pertemuan Peningkatan Kemampuan Keluarga (P2K2)',
        noRhk: '2',
        subOptions: [
          'P2K2 Modul Pengelolaan Keuangan & Perencanaan Usaha',
          'P2K2 Modul Kesehatan & Gizi (Pencegahan Stunting)',
          'P2K2 Modul Pengasuhan dan Pendidikan Anak',
          'P2K2 Modul Perlindungan Anak & Disabilitas'
        ]
      }
    ];

    if (isKatim) {
      defaultOptions.unshift({
        value: 'Supervisi, Pembinaan & Manajemen SDM PKH Kabupaten',
        label: 'RHK 1: Supervisi, Pembinaan & Manajemen SDM PKH Kabupaten',
        noRhk: '1',
        subOptions: [
          'Supervisi & Monitoring Fieldwork Pendamping PKH Kecamatan',
          'Pembinaan Kedisiplinan, Etika & Evaluasi SKP SDM PKH',
          'Rapat Koordinasi Rekapitulasi & Progress Report Kabupaten',
          'Bimbingan Teknis Administrasi & Pelaporan E-GenLap AI'
        ]
      });
    }

    if (dbMasterRhk && dbMasterRhk.length > 0) {
      const matchedRows = dbMasterRhk.filter((item) => {
        const itemJabatan = String(item.jabatan || item.role || '').toUpperCase().trim();
        if (!itemJabatan || itemJabatan === 'SEMUA JABATAN' || itemJabatan === 'ALL') return true;
        if (!userJabatan) return true;
        return (
          itemJabatan === userJabatan ||
          userJabatan.includes(itemJabatan) ||
          itemJabatan.includes(userJabatan)
        );
      });

      const activeRows = matchedRows.length > 0 ? matchedRows : dbMasterRhk;
      const groupedMap = new Map();

      activeRows.forEach((row) => {
        const parentTitle = String(
          row.rhk || row.parentRhk || row.label || row.namaRhk || row.judulRhk || row.kegiatan || row.uraian || ''
        ).trim();
        const subTitle = String(
          row.laporanHarian || row.subLaporan || row.subRhk || row.aktivitas || row.laporan || ''
        ).trim();
        if (!parentTitle) return;

        if (!groupedMap.has(parentTitle)) {
          const cleanNoRhk = row.noRhk !== undefined && row.noRhk !== null ? String(row.noRhk).trim() : '';
          const alreadyHasPrefix = parentTitle.toUpperCase().startsWith('RHK ');
          groupedMap.set(parentTitle, {
            value: parentTitle,
            label: cleanNoRhk && !alreadyHasPrefix ? `RHK ${cleanNoRhk}: ${parentTitle}` : parentTitle,
            noRhk: cleanNoRhk || '1',
            subOptions: []
          });
        }
        if (subTitle && !groupedMap.get(parentTitle).subOptions.includes(subTitle)) {
          groupedMap.get(parentTitle).subOptions.push(subTitle);
        }
      });

      if (groupedMap.size > 0) {
        return Array.from(groupedMap.values());
      }
    }

    return defaultOptions;
  }, [dbMasterRhk, userProfile]);

  useEffect(() => {
    setDbStatus((prev) => ({
      ...prev,
      matchedCount: dbMasterRhk.length
    }));
  }, [dbMasterRhk]);

  useEffect(() => {
    if (!smartRhkDatabase || smartRhkDatabase.length === 0) return;

    const currentMatch = smartRhkDatabase.find(
      (r) => (typeof r === 'object' ? r.value : r) === rhkSelect
    );

    if (!rhkSelect || !currentMatch) {
      const first = smartRhkDatabase[0];
      const initialVal = typeof first === 'object' ? first.value : first;
      setRhkSelect(initialVal);
      setSubLaporanSelect(first?.subOptions?.[0] || '');
    }
  }, [smartRhkDatabase, rhkSelect]);

  const activeSubOptions = useMemo(() => {
    const matched = smartRhkDatabase.find((r) => (typeof r === 'object' ? r.value : r) === rhkSelect);
    return matched && typeof matched === 'object' ? matched.subOptions || [] : [];
  }, [rhkSelect, smartRhkDatabase]);

  const selectedRhkMeta = useMemo(
    () => smartRhkDatabase.find((r) => (typeof r === 'object' ? r.value : r) === rhkSelect) || null,
    [smartRhkDatabase, rhkSelect]
  );

  useEffect(() => {
    if (rhkSelect && activeSubOptions.length > 0 && !activeSubOptions.includes(subLaporanSelect)) {
      setSubLaporanSelect(activeSubOptions[0]);
    }
  }, [rhkSelect, activeSubOptions, subLaporanSelect]);

  const activeTextForForm = String(subLaporanSelect || rhkSelect).toUpperCase();

  const showP2k2Form =
    activeTextForForm.includes('P2K2') ||
    activeTextForForm.includes('KEMAMPUAN KELUARGA') ||
    activeTextForForm.includes('MODUL') ||
    activeTextForForm.includes('FDS');

  const showGraduasiForm =
    activeTextForForm.includes('GRADUASI') ||
    activeTextForForm.includes('KEMANDIRIAN') ||
    activeTextForForm.includes('PPSE') ||
    activeTextForForm.includes('KELAYAKAN USAHA') ||
    activeTextForForm.includes('BANSOS') ||
    activeTextForForm.includes('VERIFIKASI KOMITMEN');

  const showSupervisiForm =
    activeTextForForm.includes('SUPERVISI') ||
    activeTextForForm.includes('MONEV') ||
    activeTextForForm.includes('MONITORING') ||
    activeTextForForm.includes('PEMBINAAN') ||
    activeTextForForm.includes('EVALUASI') ||
    activeTextForForm.includes('DIREKTIF PIMPINAN');

  const handleTambahSurat = () =>
    setSuratList((prev) => [...prev, { dasar: '', perihal: '', tanggalSurat: '' }]);
  const handleSuratChange = (idx, field, val) => {
    setSuratList((prev) => {
      const updated = [...prev];
      updated[idx] = { ...updated[idx], [field]: val };
      return updated;
    });
  };

  const handleTambahGraduasi = () =>
    setGraduasiList((prev) => [
      ...prev,
      { no: prev.length + 1, nik: '', nama: '', desa: '', kec: '', jenisGraduasi: 'Graduasi Mandiri Sejahtera', ket: '' }
    ]);
  const handleGraduasiChange = (idx, field, val) => {
    setGraduasiList((prev) => {
      const updated = [...prev];
      updated[idx] = { ...updated[idx], [field]: val };
      return updated;
    });
  };

  const handleTambahP2K2 = () =>
    setP2K2List((prev) => [
      ...prev,
      { kelompok: '', modul: 'Modul 1: Pengasuhan & Pendidikan Anak', hadir: '', absen: '' }
    ]);
  const handleP2K2Change = (idx, field, val) => {
    setP2K2List((prev) => {
      const updated = [...prev];
      updated[idx] = { ...updated[idx], [field]: val };
      return updated;
    });
  };

  const handleTambahSupervisi = () =>
    setSupervisiList((prev) => [...prev, { pendamping: '', wilayah: '', kendala: '', solusi: '' }]);
  const handleSupervisiChange = (idx, field, val) => {
    setSupervisiList((prev) => {
      const updated = [...prev];
      updated[idx] = { ...updated[idx], [field]: val };
      return updated;
    });
  };

  const processImageFile = (file, maxW, maxH, callback) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let w = img.width;
        let h = img.height;
        if (w > maxW) {
          h *= maxW / w;
          w = maxW;
        }
        if (h > maxH) {
          w *= maxH / h;
          h = maxH;
        }
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(img, 0, 0, w, h);
        callback(canvas.toDataURL('image/jpeg', 0.7));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  };

  const handleFotoUpload = (e) => {
    const files = Array.from(e.target.files || []);
    files.forEach((f) => {
      if (fotoList.length >= 40) return;
      processImageFile(f, 800, 800, (base64) => {
        setFotoList((prev) => (prev.length < 40 ? [...prev, base64] : prev));
      });
    });
    e.target.value = '';
  };

  const handleLampiranUpload = (e) => {
    const files = Array.from(e.target.files || []);
    files.forEach((f) => {
      if (lampiranList.length >= 10) return;
      processImageFile(f, 1200, 1200, (base64) => {
        setLampiranList((prev) => (prev.length < 10 ? [...prev, base64] : prev));
      });
    });
    e.target.value = '';
  };

  const handleHapusFoto = (idx) => setFotoList((prev) => prev.filter((_, i) => i !== idx));
  const handleMintaGantiFoto = (idx) => {
    setFotoReplaceIdx(idx);
    fotoReplaceInputRef.current?.click();
  };
  const handleGantiFotoFile = (e) => {
    const file = e.target.files?.[0];
    const targetIdx = fotoReplaceIdx;
    if (file && targetIdx !== null) {
      processImageFile(file, 800, 800, (base64) => {
        setFotoList((prev) => {
          const updated = [...prev];
          updated[targetIdx] = base64;
          return updated;
        });
      });
    }
    e.target.value = '';
    setFotoReplaceIdx(null);
  };

  const handleHapusLampiran = (idx) => setLampiranList((prev) => prev.filter((_, i) => i !== idx));
  const handleMintaGantiLampiran = (idx) => {
    setLampiranReplaceIdx(idx);
    lampiranReplaceInputRef.current?.click();
  };
  const handleGantiLampiranFile = (e) => {
    const file = e.target.files?.[0];
    const targetIdx = lampiranReplaceIdx;
    if (file && targetIdx !== null) {
      processImageFile(file, 1200, 1200, (base64) => {
        setLampiranList((prev) => {
          const updated = [...prev];
          updated[targetIdx] = base64;
          return updated;
        });
      });
    }
    e.target.value = '';
    setLampiranReplaceIdx(null);
  };

  const handleGenerateSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting) return;

    if (!userProfile || !userProfile.nama) {
      notify('warning', 'Biodata Belum Lengkap', 'Harap isi Biodata di menu Pengaturan terlebih dahulu.');
      return;
    }

    if (!activeUid) {
      notify('error', 'Gagal Database', 'ID User tidak terdeteksi oleh sistem. Token tidak terpotong.');
      return;
    }

    if (!tokenCalc.enabled) {
      notify('warning', 'Menu Nonaktif', 'Fitur E-GenLap AI sedang dinonaktifkan oleh admin.');
      return;
    }

    if (isTokenInsufficient) {
      setShowTokenModal(true);
      notify(
        'warning',
        'Token Habis / Tidak Cukup',
        `Saldo Anda ${liveBalance} token, butuh ${tokenCost} token. Silakan isi token terlebih dahulu.`
      );
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);

    const updateProgress = ({ progress, stepLabel }) => {
      setIsLoading?.((prev) => ({
        active: true,
        text: 'MENYUSUN LAPORAN E-GENLAP AI...',
        stepLabel: stepLabel || prev?.stepLabel || 'Memproses...',
        progress: typeof progress === 'number' ? progress : prev?.progress ?? 10
      }));
    };

    setIsLoading?.({
      active: true,
      text: 'MENYUSUN LAPORAN E-GENLAP AI...',
      stepLabel: 'Validasi token & akses database',
      progress: 10
    });

    let chargedAmount = 0;

    try {
      const txResult = await consumeMenuTokens({
        uid: activeUid,
        userProfile,
        ownerIdentity,
        paymentSettings,
        remoteRules,
        menuKey: 'egenlap',
        fileCount: 1,
        meta: {
          kegiatan: subLaporanSelect || rhkSelect,
          tanggalLaporan: tanggal,
          lokasi
        }
      });

      if (!txResult.ok) {
        setShowTokenModal(true);
        notify('warning', 'Token Tidak Cukup', txResult.message || 'Token tidak cukup untuk memproses laporan ini.');
        return;
      }

      updateProgress({ progress: 28, stepLabel: 'Merakit payload & kunci anti-halusinasi...' });

      chargedAmount = txResult.bypassed ? 0 : txResult.cost;
      const saldoSetelahPotong = txResult.bypassed ? liveBalance : txResult.remaining;

      const jabatanCheck = String(userProfile.jabatanPKH || userProfile.jabatan || '').toUpperCase();

      let autoPromptAI = `[INSTRUKSI MUTLAK EDITOR KEMENSOS RI]:
Anda HANYA BOLEH menulis laporan yang SANGAT RELEVAN DAN TUNDUK pada formulir input berikut:
- Kegiatan Utama (RHK): "${rhkSelect}"
- Sub-Kegiatan (Laporan Harian): "${subLaporanSelect}"
- Lokasi Tugas: "${lokasi}"
- Rincian Hasil dari Petugas: "${hasilUmum || 'Tidak ada catatan, buat narasi proses birokrasi lapangan yang natural berdasarkan Laporan Harian'}"
- Catatan Tambahan AI: "${catatanUmum || 'Tidak ada'}"

KUNCI HALUSINASI:
1. "Gambaran Umum", "Maksud", "Tujuan", "Ruang Lingkup", hingga "Kesimpulan" WAJIB merujuk tajam hanya pada Laporan Harian "${subLaporanSelect}" di lokasi "${lokasi}".
2. JANGAN MEMBAHAS KEGIATAN LAIN di luar Laporan Harian tersebut.
3. Kembangkan poin-poin "Hasil Kegiatan" dan "Pelaksanaan" DARI Rincian Hasil petugas. JANGAN MENGARANG ANGKA ATAU NAMA YANG TIDAK ADA.
4. Gunakan tata bahasa Dinas resmi Kemensos yang mengalir tajam, bukan gaya bahasa robotik "Pada hari ini telah dilaksanakan...".`;

      if (
        jabatanCheck.includes('KATIM') ||
        jabatanCheck.includes('KABUPATEN') ||
        jabatanCheck.includes('KETUA') ||
        jabatanCheck.includes('SUPERVISOR') ||
        jabatanCheck.includes('KORKAB') ||
        jabatanCheck.includes('KORWIL')
      ) {
        autoPromptAI += `\n\n[SUDUT PANDANG PIMPINAN]: Gunakan tone Pimpinan/Ketua Tim secara natural. Fokus pada hasil evaluasi, monitoring kinerja lapangan, temuan kendala strategis, serta instruksi konkrit.`;
      }

      const validGraduasi = graduasiList.filter((g) => g.nama?.trim() !== '' || g.nik?.trim() !== '');
      const validP2k2 = p2k2List.filter((p) => p.kelompok?.trim() !== '');
      const validSupervisi = supervisiList.filter((s) => s.pendamping?.trim() !== '');

      const safeTtdBase64 =
        typeof userProfile.ttdBase64 === 'string' && userProfile.ttdBase64.trim()
          ? userProfile.ttdBase64.trim()
          : '';

      const payload = sanitizeForFirebase({
        currentUserRole: dbUser?.role || userProfile.role || 'user',
        token: saldoSetelahPotong,
        currentUser: {
          uid: activeUid,
          data: { token: saldoSetelahPotong, tokens: saldoSetelahPotong }
        },
        namaPetugas: userProfile.nama || '',
        nip: userProfile.nip || '-',
        jabatan: `${userProfile.jabatanPKH || 'SDM PKH'} (${userProfile.jabatanASN || 'ASN PPPK'})`,
        kabupaten: userProfile.kabupaten || 'Kabupaten Tapin',
        emailTarget: userProfile.email || '',
        ttdBase64: safeTtdBase64,
        tanggalLaporan: tanggal || '',
        waktu: waktu || '',
        lokasi: lokasi || '',
        kegiatanRHK: {
          noRhk: selectedRhkMeta?.noRhk || '1',
          parentRhk: rhkSelect || '',
          subLaporanHarian: subLaporanSelect || ''
        },
        kegiatan: subLaporanSelect || rhkSelect || 'Laporan PKH',
        dasarSurat: suratList.filter((s) => s.dasar?.trim() !== '').map((s) => s.dasar).join(' | '),
        perihalSurat: suratList.filter((s) => s.perihal?.trim() !== '').map((s) => s.perihal).join(' | '),
        suratTugasList: suratList.filter((s) => s.dasar?.trim() !== ''),
        dynamicData: {
          Data_Graduasi: showGraduasiForm ? validGraduasi : [],
          Data_P2K2: showP2k2Form ? validP2k2 : [],
          Data_Supervisi: showSupervisiForm ? validSupervisi : [],
          hasilKegiatan: hasilUmum || '',
          catatanUmum: autoPromptAI
        },
        koleksiFoto: fotoList,
        lampiranPendukung: lampiranList
      });

      const callbackDatabaseUpdate = async () => {
        const newHistoryKey = push(ref(db, 'riwayat_laporan')).key;
        const historyData = sanitizeForFirebase({
          id: newHistoryKey,
          uid: activeUid,
          namaPetugas: userProfile?.nama || 'Anonim',
          kegiatan: payload.kegiatan || 'Laporan PKH',
          tanggalLaporan: payload.tanggalLaporan || new Date().toISOString(),
          timestamp: serverTimestamp(),
          payloadBackup: payload
        });

        await update(ref(db), {
          [`riwayat_laporan/${activeUid}/${newHistoryKey}`]: historyData,
          [`riwayat_admin_global/${newHistoryKey}`]: historyData
        });
      };

      await executeFullGeneratePDF(payload, callbackDatabaseUpdate, updateProgress);
      notify('success', 'Laporan Selesai', 'Dokumen PDF E-GenLap berhasil dibuat dan riwayat tersimpan.');
    } catch (err) {
      console.error('Proses E-GenLap Gagal:', err);
      if (chargedAmount > 0) {
        await refundMenuTokens(activeUid, chargedAmount, 'egenlap', err?.message || 'PDF_FAILED').catch(() => {});
      }
      const suffix = chargedAmount > 0 ? ' (token telah dikembalikan otomatis)' : '';
      notify('error', 'Gagal Generate Laporan', `${err?.message || err}${suffix}`);
    } finally {
      setIsLoading?.(false);
      setIsSubmitting(false);
      submitLockRef.current = false;
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 sm:space-y-6 pb-24 md:pb-8 overflow-x-clip">
      {showTokenModal && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-3xl border border-amber-400/40 bg-slate-900 p-6 text-center shadow-2xl space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/20 text-amber-300 text-2xl border border-amber-400/40">
              <i className="fa-solid fa-coins"></i>
            </div>
            <h4 className="text-lg font-black text-white">Token Habis / Tidak Cukup</h4>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Saldo token Anda saat ini <b className="text-amber-300">{liveBalance} token</b>, sedangkan generate laporan E-GenLap membutuhkan <b className="text-sky-300">{tokenCost} token</b>.
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowTokenModal(false)}
                className="flex-1 rounded-xl border border-slate-600 px-4 py-3 text-xs font-bold text-slate-300 hover:bg-slate-800"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleGoToTopUp}
                className="flex-1 rounded-xl bg-amber-400 px-4 py-3 text-xs font-black text-slate-950 hover:bg-amber-300 shadow-lg shadow-amber-500/20"
              >
                <i className="fa-solid fa-bolt mr-1.5"></i>
                Isi Token Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="glossy-blue-card p-3.5 sm:p-4 rounded-2xl border border-sky-500/30 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 text-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-sky-500/20 border border-sky-400 flex items-center justify-center text-sky-300 shrink-0">
            <i className="fa-solid fa-user-check"></i>
          </div>
          <div className="min-w-0">
            <p className="font-bold text-slate-100 truncate">
              {userProfile?.nama || 'Belum Diatur'}{' '}
              <span className="text-sky-400">({userProfile?.kabupaten || '-'})</span>
            </p>
            <p className="text-[10px] text-slate-400 truncate">{userProfile?.jabatanPKH || 'SDM PKH Tapin'}</p>
            <p className="text-[10px] text-sky-300/80 font-mono mt-0.5 truncate">
              DB master_rhk: {dbStatus.rhkState} ({dbStatus.rhkCount} rows)
              {dbStatus.errorMsg ? ` | ${dbStatus.errorMsg}` : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClearFormCache}
          className="bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 border border-amber-500/40 px-3 py-2 rounded-xl font-bold text-[10px] flex items-center justify-center gap-1.5 transition-all shrink-0 w-full sm:w-auto"
        >
          <i className="fa-solid fa-broom"></i> Reset / Hapus Cache Form
        </button>
      </div>

      <div className="glossy-blue-card p-4 sm:p-6 rounded-3xl border border-sky-500/30">
        <h3 className="text-lg sm:text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-5 flex items-center gap-2">
          <i className="fa-solid fa-file-pdf text-rose-400 shrink-0"></i>
          <span>Form Pelaporan E-GenLap AI (Format PDF Direct)</span>
        </h3>

        <MenuTokenCard
          menuKey="egenlap"
          label="E-GenLap AI"
          userProfile={userProfile}
          ownerIdentity={ownerIdentity}
          paymentSettings={paymentSettings}
          remoteRules={remoteRules}
          estimatedUnits={1}
          onBuyToken={onBuyToken}
        />

        {isTokenInsufficient && (
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <span>
              Token Anda <b>{liveBalance}</b> (butuh <b>{tokenCost}</b> token). Klik tombol eksekusi untuk membuka popup isi token.
            </span>
            <button
              type="button"
              onClick={handleGoToTopUp}
              className="rounded-lg bg-amber-400 px-3 py-1.5 font-black text-slate-950 shrink-0"
            >
              Isi Token
            </button>
          </div>
        )}

        <form onSubmit={handleGenerateSubmit} className="space-y-4">
          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/50 border border-sky-500/20 space-y-3">
            <div className="flex justify-between items-center gap-2">
              <label className="text-xs font-bold text-sky-400 uppercase tracking-wider">
                Data Surat Tugas (Opsional)
              </label>
              <button
                type="button"
                onClick={handleTambahSurat}
                className="text-xs text-sky-400 font-bold hover:underline shrink-0"
              >
                + Tambah Surat
              </button>
            </div>
            {suratList.map((s, idx) => (
              <div key={idx} className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
                <input
                  type="text"
                  placeholder="No. Surat Tugas (Opsional)"
                  value={s.dasar}
                  onChange={(e) => handleSuratChange(idx, 'dasar', e.target.value)}
                  className="p-2.5 text-base sm:text-xs rounded-xl glossy-input min-w-0"
                />
                <input
                  type="text"
                  placeholder="Perihal Kegiatan (Opsional)"
                  value={s.perihal}
                  onChange={(e) => handleSuratChange(idx, 'perihal', e.target.value)}
                  className="p-2.5 text-base sm:text-xs rounded-xl glossy-input min-w-0"
                />
                <input
                  type="date"
                  value={s.tanggalSurat || ''}
                  onChange={(e) => handleSuratChange(idx, 'tanggalSurat', e.target.value)}
                  className="p-2.5 text-base sm:text-xs rounded-xl glossy-input min-w-0"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Tanggal Laporan <span className="text-rose-400">*</span>
              </label>
              <input
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input"
                required
              />
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">Waktu Pelaksanaan</label>
              <input
                type="date"
                value={waktu}
                onChange={(e) => setWaktu(e.target.value)}
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Kegiatan Priority (RHK Smart Filter) <span className="text-rose-400">*</span>
              </label>
              <select
                value={rhkSelect}
                onChange={(e) => {
                  const val = e.target.value;
                  setRhkSelect(val);
                  const matched = smartRhkDatabase.find((r) => (typeof r === 'object' ? r.value : r) === val);
                  if (matched && typeof matched === 'object' && matched.subOptions?.length > 0) {
                    setSubLaporanSelect(matched.subOptions[0]);
                  } else {
                    setSubLaporanSelect('');
                  }
                }}
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input bg-slate-900"
                required
              >
                <option value="">-- Pilih RHK ({userProfile?.jabatanPKH || 'SDM PKH'}) --</option>
                {smartRhkDatabase.map((item, idx) => {
                  const val = typeof item === 'object' ? item.value : item;
                  const lbl = typeof item === 'object' ? item.label : item;
                  return (
                    <option key={idx} value={val}>
                      {lbl}
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Pilihan Laporan Harian <span className="text-rose-400">*</span>
              </label>
              <select
                value={subLaporanSelect}
                onChange={(e) => setSubLaporanSelect(e.target.value)}
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input bg-slate-900 text-amber-300"
                disabled={!rhkSelect}
                required
              >
                <option value="">-- Pilih Sub-Laporan Harian --</option>
                {activeSubOptions.map((subItem, idx) => (
                  <option key={idx} value={subItem}>
                    {subItem}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-bold text-slate-300 mb-1">
              Lokasi Kegiatan <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              placeholder="Kantor Desa / Aula Kecamatan / Lokasi KPM..."
              value={lokasi}
              onChange={(e) => setLokasi(e.target.value)}
              className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input"
              required
            />
          </div>

          {showGraduasiForm && (
            <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-900/20 border border-emerald-500/40 space-y-3">
              <div className="flex justify-between items-center gap-2">
                <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                  <i className="fa-solid fa-graduation-cap"></i> Form Input Data KPM Graduasi
                </h4>
                <button
                  type="button"
                  onClick={handleTambahGraduasi}
                  className="text-xs text-emerald-400 font-bold hover:underline shrink-0"
                >
                  + Tambah Baris
                </button>
              </div>
              {graduasiList.map((g, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2 pt-2 border-t border-slate-800 text-xs">
                  <input
                    type="text"
                    placeholder="NIK KPM (Opsional)"
                    value={g.nik}
                    onChange={(e) => handleGraduasiChange(idx, 'nik', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Nama KPM (Opsional)"
                    value={g.nama}
                    onChange={(e) => handleGraduasiChange(idx, 'nama', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Desa (Opsional)"
                    value={g.desa}
                    onChange={(e) => handleGraduasiChange(idx, 'desa', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Kecamatan (Opsional)"
                    value={g.kec}
                    onChange={(e) => handleGraduasiChange(idx, 'kec', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <select
                    value={g.jenisGraduasi || 'Graduasi Mandiri Sejahtera'}
                    onChange={(e) => handleGraduasiChange(idx, 'jenisGraduasi', e.target.value)}
                    className="p-2 rounded-lg glossy-input bg-slate-900 text-sky-300 font-bold"
                  >
                    <option value="Graduasi Mandiri Sejahtera">Graduasi Mandiri Sejahtera</option>
                    <option value="Graduasi PPSE (Pemberdayaan Ekonomi)">Graduasi PPSE (Pemberdayaan Ekonomi)</option>
                    <option value="Graduasi Alam / Komponen Habis">Graduasi Alam / Komponen Habis</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Ket. Usaha (Opsional)"
                    value={g.ket}
                    onChange={(e) => handleGraduasiChange(idx, 'ket', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                </div>
              ))}
            </div>
          )}

          {showP2k2Form && (
            <div className="p-3.5 sm:p-4 rounded-2xl bg-indigo-900/20 border border-indigo-500/40 space-y-3">
              <div className="flex justify-between items-center gap-2">
                <h4 className="text-xs font-bold text-indigo-400 uppercase tracking-wider">
                  <i className="fa-solid fa-users"></i> Form Data Kelompok & Modul P2K2
                </h4>
                <button
                  type="button"
                  onClick={handleTambahP2K2}
                  className="text-xs text-indigo-400 font-bold hover:underline shrink-0"
                >
                  + Tambah Kelompok
                </button>
              </div>
              {p2k2List.map((p, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 pt-2 border-t border-slate-800 text-xs">
                  <input
                    type="text"
                    placeholder="Nama Kelompok P2K2 (Opsional)"
                    value={p.kelompok}
                    onChange={(e) => handleP2K2Change(idx, 'kelompok', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <select
                    value={p.modul || 'Modul 1: Pengasuhan & Pendidikan Anak'}
                    onChange={(e) => handleP2K2Change(idx, 'modul', e.target.value)}
                    className="p-2 rounded-lg glossy-input bg-slate-900 text-sky-300 font-bold"
                  >
                    <option value="Modul 1: Pengasuhan & Pendidikan Anak">Modul 1: Pengasuhan & Pendidikan Anak</option>
                    <option value="Modul 2: Pengelolaan Keuangan & Perencanaan Usaha">
                      Modul 2: Pengelolaan Keuangan & Perencanaan Usaha
                    </option>
                    <option value="Modul 3: Kesehatan & Gizi (Pencegahan Stunting)">
                      Modul 3: Kesehatan & Gizi (Pencegahan Stunting)
                    </option>
                    <option value="Modul 4: Perlindungan Anak">Modul 4: Perlindungan Anak</option>
                    <option value="Modul 5: Kesejahteraan Sosial (Disabilitas & Lansia)">
                      Modul 5: Kesejahteraan Sosial (Disabilitas & Lansia)
                    </option>
                    <option value="Modul 6: Sesi Penutupan / Evaluasi P2K2">Modul 6: Sesi Penutupan / Evaluasi P2K2</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Jml Hadir (Opsional)"
                    value={p.hadir}
                    onChange={(e) => handleP2K2Change(idx, 'hadir', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="number"
                    placeholder="Jml Absen (Opsional)"
                    value={p.absen}
                    onChange={(e) => handleP2K2Change(idx, 'absen', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                </div>
              ))}
            </div>
          )}

          {showSupervisiForm && (
            <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-900/20 border border-amber-500/40 space-y-3">
              <div className="flex justify-between items-center gap-2">
                <h4 className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                  <i className="fa-solid fa-user-tie"></i> Form Data Supervisi Kinerja & Monev
                </h4>
                <button
                  type="button"
                  onClick={handleTambahSupervisi}
                  className="text-xs text-amber-400 font-bold hover:underline shrink-0"
                >
                  + Tambah Baris
                </button>
              </div>
              {supervisiList.map((sup, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 pt-2 border-t border-slate-800 text-xs">
                  <input
                    type="text"
                    placeholder="Nama Staf (Opsional)"
                    value={sup.pendamping}
                    onChange={(e) => handleSupervisiChange(idx, 'pendamping', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Wilayah Binaan (Opsional)"
                    value={sup.wilayah}
                    onChange={(e) => handleSupervisiChange(idx, 'wilayah', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Kendala Lapangan (Opsional)"
                    value={sup.kendala}
                    onChange={(e) => handleSupervisiChange(idx, 'kendala', e.target.value)}
                    className="p-2 rounded-lg glossy-input"
                  />
                  <input
                    type="text"
                    placeholder="Arahan / Rekomendasi (Opsional)"
                    value={sup.solusi}
                    onChange={(e) => handleSupervisiChange(idx, 'solusi', e.target.value)}
                    className="p-2 rounded-lg glossy-input font-bold text-amber-300"
                  />
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">Rincian Hasil Lapangan (Opsional)</label>
              <textarea
                rows="3"
                value={hasilUmum}
                onChange={(e) => setHasilUmum(e.target.value)}
                placeholder="Masukkan poin hasil kegiatan, temuan, atau biarkan kosong..."
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Catatan Analisis Tambahan AI (Opsional)
              </label>
              <textarea
                rows="2"
                value={catatanUmum}
                onChange={(e) => setCatatanUmum(e.target.value)}
                placeholder="Tambahan analisis / referensi kebijakan Kemensos (opsional)..."
                className="w-full p-3 text-base sm:text-sm rounded-xl glossy-input"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div className="p-3 rounded-xl bg-slate-900/40 border border-sky-500/20 min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">Foto Dokumentasi (Maks 40 Foto)</label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleFotoUpload}
                className="w-full text-xs text-slate-400 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-sky-500/20 file:text-sky-300"
              />
              <p className="text-[10px] text-sky-400 font-bold mt-1">{fotoList.length} / 40 Foto Dipilih</p>

              {fotoList.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-3">
                  {fotoList.map((foto, idx) => (
                    <div key={idx} className="relative rounded-lg overflow-hidden border border-sky-500/30">
                      <img
                        src={foto}
                        alt={`Foto Dokumentasi ${idx + 1}`}
                        onClick={() => handleMintaGantiFoto(idx)}
                        className="w-full h-20 object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => handleHapusFoto(idx)}
                        className="absolute top-1 right-1 h-6 w-6 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px]"
                        aria-label={`Hapus foto ${idx + 1}`}
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <input
                ref={fotoReplaceInputRef}
                type="file"
                accept="image/*"
                onChange={handleGantiFotoFile}
                className="hidden"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-900/40 border border-sky-500/20 min-w-0">
              <label className="block text-xs font-bold text-slate-300 mb-1">Lampiran Pendukung (Maks 10 File)</label>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleLampiranUpload}
                className="w-full text-xs text-slate-400 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-sky-500/20 file:text-sky-300"
              />
              <p className="text-[10px] text-sky-400 font-bold mt-1">{lampiranList.length} / 10 Lampiran Dipilih</p>

              {lampiranList.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mt-3">
                  {lampiranList.map((lamp, idx) => (
                    <div key={idx} className="relative rounded-lg overflow-hidden border border-sky-500/30">
                      <img
                        src={lamp}
                        alt={`Lampiran Pendukung ${idx + 1}`}
                        onClick={() => handleMintaGantiLampiran(idx)}
                        className="w-full h-20 object-cover cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => handleHapusLampiran(idx)}
                        className="absolute top-1 right-1 h-6 w-6 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px]"
                        aria-label={`Hapus lampiran ${idx + 1}`}
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <input
                ref={lampiranReplaceInputRef}
                type="file"
                accept="image/*"
                onChange={handleGantiLampiranFile}
                className="hidden"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full btn-3d-blue py-4 rounded-xl font-black text-slate-950 uppercase tracking-wider text-xs sm:text-sm shadow-xl shadow-sky-500/20 mt-4 disabled:opacity-50 disabled:cursor-not-allowed transition-transform active:scale-[0.99]"
          >
            <i className={`fa-solid ${isSubmitting ? 'fa-spinner fa-spin' : 'fa-file-pdf'} mr-2`}></i>
            {isSubmitting
              ? 'Sedang Memproses Laporan...'
              : isTokenInsufficient
                ? `Token Habis — Klik untuk Isi Token (-${tokenCost} Token)`
                : `Eksekusi AI & Generate Laporan PDF (-${tokenCost} Token)`}
          </button>
        </form>
      </div>
    </div>
  );
}