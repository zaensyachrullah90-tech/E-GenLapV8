import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../../config/firebase';
import { ref, onValue, remove, set } from 'firebase/database';

const formatRp = (num) => {
  return 'Rp ' + (Number(num) || 0).toLocaleString('id-ID');
};

const SUPER_ADMIN_EMAIL = 'zaensyachrullah90@gmail.com';
const EG_LOGO_SRC = '/assets/eg-lightning-emblem.png';

const BRAND_HIGHLIGHTS = [
  {
    icon: 'fa-gauge-high',
    title: 'Hemat Waktu',
    desc: 'Pangkas rekap harian, OCR absen, dan penyusunan SKP dari berjam-jam menjadi hitungan menit.',
    accent: 'text-sky-300 border-sky-400/35 bg-sky-500/10'
  },
  {
    icon: 'fa-crosshairs',
    title: 'Akurat',
    desc: 'Pemetaan RHK 1–9, jabatan SDM PKH, dan kalkulasi token terstruktur minim kesalahan input.',
    accent: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10'
  },
  {
    icon: 'fa-bolt-lightning',
    title: 'Cepat',
    desc: 'Sinkronisasi realtime Firebase, batch Excel, serta arsip folder Drive dalam satu alur kerja.',
    accent: 'text-amber-300 border-amber-400/35 bg-amber-500/10'
  },
  {
    icon: 'fa-shield-halved',
    title: 'Terpercaya',
    desc: 'Jejak audit aktivitas, nota digital terverifikasi, dan backup CSV/arsip aman untuk admin.',
    accent: 'text-indigo-300 border-indigo-400/35 bg-indigo-500/10'
  }
];

const isPendingTx = (t) =>
  (t.buktiTerkirim === true ||
    t.status === 'Menunggu Konfirmasi Admin' ||
    t.status === 'Pending') &&
  t.status !== 'Sukses' &&
  t.status !== 'Disetujui' &&
  t.status !== 'Ditolak';

const isSuccessTx = (t) => t.status === 'Sukses' || t.status === 'Disetujui';

const parseFiniteNumber = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
};

const getLogMenuLabel = (log) => {
  const raw =
    log?.menu ||
    log?.menuKey ||
    log?.fitur ||
    log?.feature ||
    log?.jenisLaporan ||
    'Fitur Sistem';
  return String(raw).trim() || 'Fitur Sistem';
};

const getLogCost = (log) => {
  const candidates = [
    log?.cost,
    log?.tokenCost,
    log?.tokensUsed,
    log?.deducted,
    log?.tokenDeducted,
    log?.amount
  ];
  for (const c of candidates) {
    const parsed = parseFiniteNumber(c);
    if (parsed !== null) return Math.max(0, parsed);
  }
  const st = String(log?.status || '').toUpperCase();
  if (st.includes('GAGAL') || st.includes('SKIP') || st.includes('REFUND')) return 0;
  return 1;
};

const isLogBelongsToUser = (log, user) => {
  if (!user) return false;
  const logUid = log?.userUid || log?.uid || '';
  if (user.uid && logUid) return logUid === user.uid;
  const userEmail = String(user.email || '').toLowerCase();
  const logEmail = String(log?.email || log?.emailTarget || '').toLowerCase();
  return Boolean(userEmail && logEmail && userEmail === logEmail);
};

function BrandEmblemBadge({ src, sizeClass = 'h-14 w-14', onFallback }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (!imgFailed && src) {
    return (
      <img
        src={src}
        alt="E-GENLAP V-8 Emblem"
        onError={() => {
          setImgFailed(true);
          if (typeof onFallback === 'function') onFallback();
        }}
        className={`${sizeClass} object-contain drop-shadow-[0_6px_18px_rgba(56,189,248,0.45)] select-none`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-2xl bg-gradient-to-br from-sky-500 via-blue-700 to-amber-500 p-[2px] shadow-[0_6px_22px_rgba(56,189,248,0.4)] shrink-0`}
    >
      <div className="h-full w-full rounded-[14px] bg-slate-950 flex items-center justify-center font-black italic tracking-tighter text-lg">
        <span className="text-sky-300">E</span>
        <i className="fa-solid fa-bolt text-amber-400 text-sm mx-0.5" />
        <span className="text-amber-300">G</span>
      </div>
    </div>
  );
}

export default function DashboardView({ userProfile, setActiveTab }) {
  const [liveUser, setLiveUser] = useState(userProfile || {});
  const [userList, setUserList] = useState([]);
  const [allTxList, setAllTxList] = useState([]);
  const [usageLogs, setUsageLogs] = useState([]);
  const [watermarkImgOk, setWatermarkImgOk] = useState(true);

  const effectiveEmail = (liveUser?.email || userProfile?.email || '').toLowerCase();
  const isAdmin =
    (liveUser?.role || userProfile?.role) === 'admin' ||
    effectiveEmail === SUPER_ADMIN_EMAIL;

  useEffect(() => {
    if (userProfile) {
      setLiveUser((prev) => ({ ...prev, ...userProfile }));
    }

    const usersRef = ref(db, 'users');
    const unsubscribeUsers = onValue(usersRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const list = Object.keys(data).map((key) => ({ uid: key, ...data[key] }));
        setUserList(list);

        if (userProfile?.uid) {
          const found = list.find((u) => u.uid === userProfile.uid);
          if (found) setLiveUser((prev) => ({ ...prev, ...found }));
        }
      }
    });

    const txRef = ref(db, 'transaksi');
    const unsubscribeTx = onValue(txRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const list = Object.keys(data).map((key) => ({ id: key, ...data[key] }));
        setAllTxList(list);
      } else {
        setAllTxList([]);
      }
    });

    let logsA = [];
    let logsB = [];

    const updateCombinedLogs = () => {
      const seen = new Set();
      const combined = [...logsA, ...logsB].filter((item) => {
        const dedupKey = `${item._source || ''}:${item.id}`;
        if (seen.has(dedupKey)) return false;
        seen.add(dedupKey);
        return true;
      });
      combined.sort((a, b) => {
        const timeA = new Date(a.timestamp || a.tanggal || 0).getTime();
        const timeB = new Date(b.timestamp || b.tanggal || 0).getTime();
        return timeB - timeA;
      });
      setUsageLogs(combined);
    };

    const logsRef1 = ref(db, 'usage_logs');
    const unsubscribeLogs1 = onValue(logsRef1, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        logsA = Object.keys(data).map((key) => ({ _source: 'usage', id: key, ...data[key] }));
      } else {
        logsA = [];
      }
      updateCombinedLogs();
    });

    const logsRef2 = ref(db, 'riwayat_admin_global');
    const unsubscribeLogs2 = onValue(logsRef2, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        logsB = Object.keys(data).map((key) => {
          const item = data[key];
          const menuName = item.menu || item.fitur || item.jenisLaporan || item.feature || 'E-GenLap AI & SKP';

          return {
            _source: 'global',
            id: key,
            userUid: item.uid,
            nama: item.namaPetugas,
            menu: menuName,
            keterangan: item.kegiatan || item.keterangan || 'Generate',
            cost: item.cost !== undefined ? item.cost : 1,
            timestamp: item.timestamp || item.tanggalLaporan,
            ...item
          };
        });
      } else {
        logsB = [];
      }
      updateCombinedLogs();
    });

    return () => {
      unsubscribeUsers();
      unsubscribeTx();
      unsubscribeLogs1();
      unsubscribeLogs2();
    };
  }, [userProfile]);

  const handleBackupAndClearLogs = async () => {
    if (!isAdmin) return;

    const confirmMessage =
      "PERINGATAN SISTEM:\n\nApakah Anda yakin ingin mem-backup semua riwayat penggunaan bulan ini dan MEMBERSIHKAN DATABASE utama?\n\nIni akan:\n1. Mendownload file Excel/CSV ke perangkat Anda.\n2. Memindahkan data ke node 'arsip_tersembunyi' di Firebase.\n3. Mengosongkan memori utama agar aplikasi tetap super ringan.";

    if (!window.confirm(confirmMessage)) return;

    try {
      const headers = [
        'ID_Transaksi',
        'Waktu',
        'UID_User',
        'Nama_User',
        'Fitur_Menu',
        'Detail_Kegiatan',
        'Token_Terpakai'
      ];
      const csvRows = [headers.join(',')];

      usageLogs.forEach((log) => {
        const waktu = new Date(log.timestamp || log.tanggal || 0).toLocaleString('id-ID').replace(/,/g, '');
        const nama = `"${(log.nama || log.namaPetugas || 'User').replace(/"/g, '""')}"`;
        const menu = `"${getLogMenuLabel(log).replace(/"/g, '""')}"`;
        const ket = `"${String(log.keterangan || log.title || '').replace(/"/g, '""')}"`;

        const row = [log.id, waktu, log.userUid || log.uid || '', nama, menu, ket, getLogCost(log)];
        csvRows.push(row.join(','));
      });

      const csvString = csvRows.join('\n');
      const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const timestampLabel = new Date()
        .toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
        .replace(/ /g, '_');

      link.href = url;
      link.setAttribute('download', `Backup_Riwayat_EGenLap_V8_${timestampLabel}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      const archivePath = `arsip_usage_logs/arsip_${timestampLabel}_${Date.now()}`;
      const archiveRef = ref(db, archivePath);

      const dataToArchive = usageLogs.reduce((acc, log) => {
        const safeKey = `${log._source || 'log'}_${log.id}`;
        acc[safeKey] = log;
        return acc;
      }, {});

      await set(archiveRef, dataToArchive);
      await remove(ref(db, 'usage_logs'));
      await remove(ref(db, 'riwayat_admin_global'));

      alert('SUKSES! Data telah diamankan di file CSV dan node Arsip Firebase. Database utama berhasil dibersihkan.');
    } catch (error) {
      console.error('Error saat backup dan clear data:', error);
      alert('Terjadi kesalahan sistem saat mencoba membersihkan memori. Silakan cek koneksi atau hubungi developer.');
    }
  };

  const handleDownloadNota = (tx) => {
    const canvas = document.createElement('canvas');
    canvas.width = 580;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 580, 800);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 3;
    ctx.strokeRect(16, 16, 548, 768);
    ctx.lineWidth = 1;
    ctx.strokeRect(22, 22, 536, 756);
    ctx.fillStyle = '#000000';
    ctx.fillRect(23, 23, 534, 95);

    ctx.fillStyle = '#1e3a8a';
    ctx.beginPath();
    ctx.roundRect(40, 38, 65, 65, 12);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('E', 58, 78);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('G', 84, 78);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NOTA DIGITAL RESMI', 320, 58);

    ctx.font = 'bold 12px Inter, Arial, sans-serif';
    ctx.fillText('SISTEM E-GENLAP V-8 • JUNI 2026', 320, 78);
    ctx.font = '10px Inter, Arial, sans-serif';
    ctx.fillText('PELAPORAN SDM PKH • BY ZEN SYC', 320, 95);

    const drawSolidLine = (y, weight = 1) => {
      ctx.beginPath();
      ctx.setLineDash([]);
      ctx.moveTo(35, y);
      ctx.lineTo(545, y);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = weight;
      ctx.stroke();
    };

    ctx.fillStyle = '#f8f9fa';
    ctx.fillRect(35, 132, 510, 48);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.strokeRect(35, 132, 510, 48);

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 12px Inter, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('NO. FAKTUR :', 50, 161);

    ctx.font = 'bold 14px "Courier New", Courier, monospace';
    ctx.fillText(String(tx.invoiceNo || 'INV-EGENLAP-V8'), 145, 161);

    ctx.textAlign = 'right';
    ctx.font = '11px Inter, Arial, sans-serif';
    const formattedDate = new Date(tx.tanggal || Date.now()).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
    ctx.fillText(formattedDate, 530, 161);

    drawSolidLine(200, 2);

    ctx.textAlign = 'left';
    ctx.font = 'bold 11px Inter, Arial, sans-serif';
    ctx.fillText('INFORMASI PELANGGAN & TRANSAKSI', 35, 220);

    drawSolidLine(230, 1);

    const drawRow = (label, val, y, isBold = false) => {
      ctx.font = '12px Inter, Arial, sans-serif';
      ctx.fillStyle = '#333333';
      ctx.fillText(label, 35, y);

      ctx.font = isBold ? 'bold 12px Inter, Arial, sans-serif' : '12px Inter, Arial, sans-serif';
      ctx.fillStyle = '#000000';
      ctx.textAlign = 'right';
      ctx.fillText(String(val), 545, y);
      ctx.textAlign = 'left';
    };

    drawRow('Nama Pelanggan', (tx.nama || liveUser.nama || 'USER').toUpperCase(), 255, true);
    drawRow('Email Terdaftar', tx.email || liveUser.email || '-', 282);
    drawRow('Jabatan / Peran', (liveUser.jabatanPKH || 'SDM PKH').toUpperCase(), 309);

    drawSolidLine(328, 2);

    ctx.fillStyle = '#000000';
    ctx.fillRect(35, 342, 510, 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px Inter, Arial, sans-serif';
    ctx.fillText('PAKET / PRODUK TOKEN', 50, 362);
    ctx.textAlign = 'right';
    ctx.fillText('NOMINAL', 530, 362);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(35, 374, 510, 110);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.strokeRect(35, 374, 510, 110);

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 13px Inter, Arial, sans-serif';
    ctx.fillText(String(tx.paketNama || 'Top-Up Token'), 50, 405);

    ctx.font = '11px Inter, Arial, sans-serif';
    ctx.fillStyle = '#444444';
    ctx.fillText(`Alokasi Token: +${tx.token || 0} Token`, 50, 427);

    ctx.font = 'bold 13px Inter, Arial, sans-serif';
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'right';
    ctx.fillText(formatRp(tx.nominal || 0), 530, 405);
    ctx.textAlign = 'left';

    drawSolidLine(445, 1);

    ctx.font = 'bold 12px Inter, Arial, sans-serif';
    ctx.fillStyle = '#000000';
    ctx.fillText('TOTAL PEMBAYARAN', 50, 468);

    ctx.font = 'bold 16px Inter, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(formatRp(tx.nominal || 0), 530, 468);
    ctx.textAlign = 'left';

    drawRow('Metode Pembayaran', (tx.metode || 'QRIS / TRANSFER BANK').toUpperCase(), 512);
    drawRow('Status Pembayaran', String(tx.status || 'SUKSES').toUpperCase(), 537, true);

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(35, 565, 510, 60);

    ctx.fillStyle = '#000000';
    ctx.font = 'bold 11px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TRANSAKSI TERVERIFIKASI SISTEM', 290, 590);
    ctx.font = '10px "Courier New", Courier, monospace';
    ctx.fillText(
      `KODE VERIFIKASI: EG8-TX-${(tx.id || 'VALID').slice(-8).toUpperCase()} • WAKTU: ${new Date()
        .toISOString()
        .slice(0, 19)
        .replace('T', ' ')}`,
      290,
      610
    );

    drawSolidLine(650, 1);

    ctx.font = 'bold 12px Inter, Arial, sans-serif';
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.fillText('Developer: E-GENLAP V-8 • JUNI 2026 • BY ZEN SYC', 290, 680);

    ctx.font = '10px Inter, Arial, sans-serif';
    ctx.fillStyle = '#555555';
    ctx.fillText('Dokumen Bukti Pembayaran Resmi Elektronik • Tanpa Tanda Tangan Basah', 290, 702);
    ctx.fillText('Hemat Waktu • Akurat • Cepat • Terpercaya', 290, 718);

    const imageBase64 = canvas.toDataURL('image/png', 0.92);
    const link = document.createElement('a');
    link.download = `Nota_EGenLap_V8_${tx.invoiceNo || 'Bukti'}.png`;
    link.href = imageBase64;
    link.click();
  };

  const currentBalanceNum = Number(liveUser?.tokens ?? userProfile?.tokens ?? 0) || 0;
  const displayTokens = isAdmin ? '∞ Unlimited' : `${currentBalanceNum} Token`;

  const myTxList = allTxList.filter(
    (t) => t.userUid === liveUser.uid || (liveUser.email && t.email === liveUser.email)
  );
  const myLogs = usageLogs.filter((l) => isLogBelongsToUser(l, liveUser));

  const myLogsWithCalc = useMemo(() => {
    const asc = [...myLogs].sort(
      (a, b) => new Date(a.timestamp || a.tanggal || 0).getTime() - new Date(b.timestamp || b.tanggal || 0).getTime()
    );

    const totalCostAll = asc.reduce((sum, l) => sum + getLogCost(l), 0);
    const explicitBefore = parseFiniteNumber(asc[0]?.balanceBefore ?? asc[0]?.saldoAwal);
    let runningSaldo =
      explicitBefore !== null ? explicitBefore : Math.max(0, currentBalanceNum + totalCostAll);

    const calcByKey = new Map();
    asc.forEach((log) => {
      const cost = getLogCost(log);
      const before =
        parseFiniteNumber(log?.balanceBefore ?? log?.saldoAwal) ?? runningSaldo;
      const after =
        parseFiniteNumber(log?.balanceAfter ?? log?.saldoAkhir ?? log?.remaining) ??
        Math.max(0, before - cost);
      runningSaldo = after;
      calcByKey.set(`${log._source || 'log'}:${log.id}`, {
        cost,
        before,
        after,
        menu: getLogMenuLabel(log)
      });
    });

    return myLogs.map((log) => ({
      ...log,
      _calc: calcByKey.get(`${log._source || 'log'}:${log.id}`) || {
        cost: getLogCost(log),
        before: null,
        after: null,
        menu: getLogMenuLabel(log)
      }
    }));
  }, [myLogs, currentBalanceNum]);

  const totalTokenDibeliUser = myTxList
    .filter(isSuccessTx)
    .reduce((acc, c) => acc + (Number(c.token) || 0), 0);
  const totalTokenDigunakanUser = myLogsWithCalc.reduce((acc, c) => acc + c._calc.cost, 0);
  const pendingTxUserCount = myTxList.filter(isPendingTx).length;

  const getIconForMenu = (name) => {
    if (name.includes('E-GENLAP') || name.includes('SKP')) return 'fa-bolt text-sky-400 bg-sky-500/20';
    if (name.includes('OCR') || name.includes('FOTO') || name.includes('KAMERA'))
      return 'fa-camera text-emerald-400 bg-emerald-500/20';
    if (name.includes('EXCEL') || name.includes('MERGE') || name.includes('SPLIT'))
      return 'fa-file-excel text-indigo-400 bg-indigo-500/20';
    if (name.includes('FOLDER') || name.includes('ZIP') || name.includes('TREE'))
      return 'fa-folder-tree text-amber-400 bg-amber-500/20';
    if (name.includes('DRIVE') || name.includes('ARSIP') || name.includes('UPLOAD'))
      return 'fa-google-drive text-amber-400 bg-amber-500/20';
    if (name.includes('INVIT') || name.includes('UNDANG'))
      return 'fa-envelope-open-text text-rose-400 bg-rose-500/20';
    if (name.includes('NOTULEN') || name.includes('RAPAT') || name.includes('VOICE'))
      return 'fa-microphone-lines text-fuchsia-400 bg-fuchsia-500/20';
    if (name.includes('MAPS') || name.includes('GPS') || name.includes('LOKASI'))
      return 'fa-map-location-dot text-red-400 bg-red-500/20';
    return 'fa-microchip text-slate-400 bg-slate-500/20';
  };

  const generateDynamicFeatureCards = () => {
    const featureMap = {};
    const logsToProcess = isAdmin ? usageLogs : myLogsWithCalc;

    logsToProcess.forEach((log) => {
      const menuName = getLogMenuLabel(log).toUpperCase();
      const cost = log._calc ? log._calc.cost : getLogCost(log);

      if (!featureMap[menuName]) {
        featureMap[menuName] = { name: menuName, tokenUsed: 0, count: 0 };
      }
      featureMap[menuName].tokenUsed += cost;
      featureMap[menuName].count += 1;
    });

    const featuresArray = Object.values(featureMap).sort((a, b) => b.tokenUsed - a.tokenUsed);

    return featuresArray.map((feat, idx) => {
      const iconClass = getIconForMenu(feat.name);
      const [iconName, textColor, bgColor] = iconClass.split(' ');

      return (
        <div
          key={idx}
          className="p-4 rounded-2xl bg-slate-900/80 border border-sky-500/20 flex justify-between items-center group shadow-sm hover:border-sky-500/50 transition-all"
        >
          <div>
            <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wide">{feat.name}</div>
            <div className={`text-lg font-black mt-0.5 ${textColor}`}>{feat.tokenUsed} Token</div>
            <div className="text-[9px] text-slate-500 mt-0.5">{feat.count}x Eksekusi</div>
          </div>
          <div className={`p-3 rounded-xl ${bgColor} ${textColor} shadow-inner`}>
            <i className={`fa-solid ${iconName} text-xl`}></i>
          </div>
        </div>
      );
    });
  };

  const pendingTxList = allTxList.filter(isPendingTx);
  const txSuksesList = allTxList.filter(isSuccessTx);
  const totalOmsetAdmin = txSuksesList.reduce((acc, c) => acc + (Number(c.nominal) || 0), 0);
  const totalTokenTerjualAdmin = txSuksesList.reduce((acc, c) => acc + (Number(c.token) || 0), 0);
  const uniqueBuyersCount = new Set(txSuksesList.map((t) => t.userUid || t.email)).size;

  const paket1Tx = txSuksesList.filter((t) => t.paketNama && t.paketNama.toLowerCase().includes('hemat'));
  const paket2Tx = txSuksesList.filter((t) => t.paketNama && t.paketNama.toLowerCase().includes('reguler'));
  const paket3Tx = txSuksesList.filter((t) => t.paketNama && t.paketNama.toLowerCase().includes('pro'));

  const adminSummaryData = userList
    .map((u) => {
      const uLogs = usageLogs.filter((l) => isLogBelongsToUser(l, u));
      const totalTokenBurned = uLogs.reduce((sum, l) => sum + getLogCost(l), 0);

      const menuStats = {};
      uLogs.forEach((l) => {
        const menuName = getLogMenuLabel(l).toUpperCase();
        menuStats[menuName] = (menuStats[menuName] || 0) + 1;
      });

      const rhkDist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0 };
      let totalRhkGen = 0;

      uLogs.forEach((l) => {
        const subfoldersText = Array.isArray(l.subfolders) ? l.subfolders.join(' ') : '';
        const textToSearch = [
          l.keterangan || '',
          l.relativePath || '',
          subfoldersText,
          l.payloadBackup?.kegiatanRHK?.parentRhk || '',
          l.rhk || '',
          l.rhkNumber ? `RHK ${l.rhkNumber}` : ''
        ].join(' ');
        const match = textToSearch.match(/RHK[\s_-]*([1-9])\b/i);
        if (match && match[1]) {
          rhkDist[match[1]]++;
          totalRhkGen++;
        }
      });

      return {
        ...u,
        totalTokenBurned,
        menuStats,
        totalAktivitas: uLogs.length,
        rhkDist,
        totalRhkGen
      };
    })
    .filter((u) => u.totalAktivitas > 0)
    .sort((a, b) => b.totalTokenBurned - a.totalTokenBurned);

  const getBadgeColor = (name) => {
    if (name.includes('E-GENLAP')) return 'text-sky-300';
    if (name.includes('OCR')) return 'text-emerald-300';
    if (name.includes('EXCEL')) return 'text-indigo-300';
    if (name.includes('FOLDER') || name.includes('ZIP')) return 'text-emerald-300';
    if (name.includes('DRIVE') || name.includes('ARSIP')) return 'text-amber-300';
    if (name.includes('INVIT')) return 'text-rose-300';
    if (name.includes('NOTULEN')) return 'text-fuchsia-300';
    if (name.includes('MAPS')) return 'text-red-300';
    return 'text-slate-300';
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12 relative">
      {/* WATERMARK LOGO EG DI LATAR BELAKANG DASHBOARD */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 flex items-center justify-center overflow-hidden select-none"
      >
        {watermarkImgOk ? (
          <img
            src={EG_LOGO_SRC}
            alt=""
            onError={() => setWatermarkImgOk(false)}
            className="w-[460px] max-w-[72vw] opacity-[0.045] rotate-[-10deg] blur-[0.5px] object-contain"
          />
        ) : (
          <div className="text-[140px] font-black italic tracking-tighter text-sky-400/[0.04] rotate-[-12deg]">
            E-GENLAP
          </div>
        )}
      </div>

      {/* HERO IDENTITAS APLIKASI & KEUNGGULAN SDM PKH */}
      <div className="relative z-10 overflow-hidden rounded-3xl border border-sky-400/35 bg-gradient-to-br from-slate-950 via-[#091e3a] to-indigo-950/90 p-6 shadow-[0_20px_50px_rgba(2,132,199,0.2)]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start sm:items-center gap-4">
            <BrandEmblemBadge src={EG_LOGO_SRC} sizeClass="h-16 w-16 sm:h-20 sm:w-20" />
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400/15 border border-amber-300/40 text-[10px] font-black uppercase tracking-widest text-amber-300">
                  E-GENLAP V-8
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-sky-400/15 border border-sky-300/35 text-[10px] font-bold tracking-wider text-sky-200">
                  JUNI 2026 • BY ZEN SYC
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                {isAdmin ? 'Dashboard Super Admin' : `Selamat Datang, ${liveUser.nama || userProfile?.nama}`}
              </h2>
              <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                Platform automasi pelaporan <b className="text-sky-300">SDM PKH</b> (E-GenLap AI, OCR Absen, Excel Converter, SKP & Arsip Drive) —{' '}
                <span className="text-slate-400">
                  {liveUser.jabatanPKH || userProfile?.jabatanPKH || 'SDM PKH'} ({liveUser.jabatanASN || userProfile?.jabatanASN || 'NON-ASN'}) •{' '}
                  {liveUser.kabupaten || userProfile?.kabupaten || 'Kab. Tapin'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="px-4 py-2.5 rounded-2xl bg-slate-950/75 border border-amber-400/45 flex items-center gap-2.5 text-amber-300">
              <i className="fa-solid fa-coins text-amber-400 text-lg"></i>
              <div>
                <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">SISA TOKEN</div>
                <div className="text-base font-black text-amber-300">{displayTokens}</div>
              </div>
            </div>
            <span
              className={`px-3 py-2 rounded-2xl text-[11px] font-black border shrink-0 ${
                isAdmin
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                  : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
              }`}
            >
              {isAdmin ? '👑 Super Admin' : '👤 SDM PKH'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mt-5 pt-5 border-t border-sky-400/20">
          {BRAND_HIGHLIGHTS.map((item) => (
            <div
              key={item.title}
              className={`rounded-2xl border p-3.5 backdrop-blur-sm transition-transform hover:-translate-y-0.5 ${item.accent}`}
            >
              <div className="flex items-center gap-2 font-black text-xs uppercase tracking-wider">
                <i className={`fa-solid ${item.icon}`}></i>
                <span>{item.title}</span>
              </div>
              <p className="text-[11px] text-slate-200/90 mt-1.5 leading-snug">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {isAdmin ? (
        <div className="relative z-10 space-y-6">
          {pendingTxList.length > 0 ? (
            <div className="p-5 rounded-3xl bg-amber-500/10 border border-amber-500/40 space-y-3">
              <div className="flex justify-between items-center border-b border-amber-500/20 pb-2">
                <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                  <i className="fa-solid fa-bell text-amber-400 animate-bounce"></i>
                  <span>Notifikasi Pembelian Token Baru ({pendingTxList.length} Pesanan Menunggu Approval)</span>
                </div>
                {setActiveTab && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin')}
                    className="text-xs font-bold text-sky-300 hover:text-white underline"
                  >
                    Buka Panel Approval WA Admin →
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {pendingTxList.slice(0, 4).map((tx) => (
                  <div
                    key={tx.id}
                    className="p-3 bg-slate-900/90 rounded-2xl border border-amber-500/30 flex justify-between items-center"
                  >
                    <div>
                      <b className="text-white block">{tx.nama || 'User'}</b>
                      <span className="text-[10px] text-slate-400">
                        {tx.invoiceNo} • {tx.paketNama} (+{tx.token} Token)
                      </span>
                    </div>
                    <b className="text-amber-300 font-mono text-sm">{formatRp(tx.nominal || 0)}</b>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-sky-950/40 border border-sky-500/20 text-xs text-slate-400 flex items-center gap-2">
              <i className="fa-solid fa-circle-check text-emerald-400"></i>
              <span>Semua antrean konfirmasi pesanan token berada dalam status terproses bersih.</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30">
              <div className="text-[11px] text-slate-400 font-medium">Total Omset Pendapatan</div>
              <div className="text-xl font-black text-amber-300 mt-1">{formatRp(totalOmsetAdmin)}</div>
              <div className="text-[10px] text-emerald-300 font-bold mt-2">✓ Terkonfirmasi masuk</div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30">
              <div className="text-[11px] text-slate-400 font-medium">Total Token Terjual</div>
              <div className="text-xl font-black text-sky-400 mt-1">{totalTokenTerjualAdmin} Token</div>
              <div className="text-[10px] text-sky-300 font-bold mt-2">✓ Terdistribusi ke user</div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30">
              <div className="text-[11px] text-slate-400 font-medium">Total User Terdaftar</div>
              <div className="text-xl font-black text-emerald-400 mt-1">{userList.length} User</div>
              <div className="text-[10px] text-slate-400 mt-2">{uniqueBuyersCount} Pembeli Aktif</div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30">
              <div className="text-[11px] text-slate-400 font-medium">Total Eksekusi Menu</div>
              <div className="text-xl font-black text-indigo-300 mt-1">{usageLogs.length} Eksekusi</div>
              <div className="text-[10px] text-indigo-400 font-bold mt-2">Seluruh Log Aktivitas</div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30">
              <div className="text-[11px] text-slate-400 font-medium">Antrean Konfirmasi</div>
              <div className="text-xl font-black text-rose-400 mt-1">{pendingTxList.length} Pesanan</div>
              <div className="text-[10px] text-rose-300 font-bold mt-2">Perlu persetujuan admin</div>
            </div>
          </div>

          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4">
            <h4 className="text-sm font-bold text-sky-300 flex flex-col sm:flex-row sm:items-center justify-between border-b border-sky-500/20 pb-3 gap-3">
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-desktop text-amber-400"></i> Rekapitulasi Global Aktivitas & Distribusi RHK Semua User
              </span>

              <button
                type="button"
                onClick={handleBackupAndClearLogs}
                className="px-3 py-1.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-white border border-rose-500/50 hover:border-rose-400 rounded-lg text-[10px] font-bold transition-all shadow-sm flex items-center gap-1.5 whitespace-nowrap w-fit group"
              >
                <i className="fa-solid fa-database group-hover:scale-110 transition-transform"></i> Backup CSV & Bersihkan Memori
              </button>
            </h4>

            <div className="overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar max-h-[500px]">
              <table className="w-full text-left text-xs text-slate-200 min-w-[700px]">
                <thead className="bg-slate-950 text-sky-400 font-bold border-b border-sky-500/50 sticky top-0 z-10 shadow-sm">
                  <tr>
                    <th className="p-3">Nama Pengguna & Email</th>
                    <th className="p-3">Rincian Akses Semua Menu (Dinamis)</th>
                    <th className="p-3">Total Generate RHK (1 - 9)</th>
                    <th className="p-3 text-center">Total Pembakaran Token</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 bg-slate-900/40">
                  {adminSummaryData.length > 0 ? (
                    adminSummaryData.map((userSum) => (
                      <tr key={userSum.uid} className="hover:bg-sky-500/10 transition-colors">
                        <td className="p-3 font-bold text-slate-100 whitespace-nowrap">
                          {userSum.nama}
                          <br />
                          <span className="text-[10px] text-slate-400 font-normal">{userSum.email || '-'}</span>
                        </td>
                        <td className="p-3 text-[10px] text-slate-300">
                          <div className="flex flex-col gap-1.5 max-w-[200px]">
                            {Object.entries(userSum.menuStats).map(([menu, count]) => (
                              <span
                                key={menu}
                                className={`font-semibold bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700 w-fit ${getBadgeColor(
                                  menu
                                )}`}
                              >
                                • {menu}: {count}x
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1.5 max-w-[220px]">
                            {Object.entries(userSum.rhkDist)
                              .filter(([_, count]) => count > 0)
                              .map(([rhkNum, count]) => (
                                <span
                                  key={rhkNum}
                                  className="px-1.5 py-0.5 bg-amber-500/10 text-amber-300 border border-amber-500/30 rounded text-[9px] font-bold"
                                >
                                  RHK {rhkNum}: {count}x
                                </span>
                              ))}
                            {userSum.totalRhkGen === 0 && (
                              <span className="text-slate-500 italic text-[10px]">Belum terdeteksi SKP RHK</span>
                            )}
                          </div>
                          {userSum.totalRhkGen > 0 && (
                            <div className="mt-1.5 text-[10px] text-amber-400 font-bold border-t border-amber-500/20 pt-1 w-max">
                              Total Generate: {userSum.totalRhkGen} RHK
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="text-xl font-black text-amber-300">-{userSum.totalTokenBurned}</div>
                          <div className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Token</div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="4" className="p-10 text-center text-slate-500 font-medium">
                        <i className="fa-solid fa-ghost text-3xl mb-2 opacity-50 block"></i>
                        Belum ada data aktivitas yang terangkum dari seluruh user.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4">
            <h4 className="text-sm font-bold text-sky-300 flex items-center gap-2 border-b border-sky-500/20 pb-3">
              <i className="fa-solid fa-chart-pie text-amber-400"></i> Analisa Distribusi Penjualan Paket Token
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-sky-500/20 space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-sky-300">Paket Hemat (+10 Token)</span>
                  <span className="text-amber-300">{paket1Tx.length} Trx</span>
                </div>
                <div className="text-lg font-black text-white">
                  {formatRp(paket1Tx.reduce((a, c) => a + (Number(c.nominal) || 0), 0))}
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-sky-400"
                    style={{ width: `${txSuksesList.length ? (paket1Tx.length / txSuksesList.length) * 100 : 0}%` }}
                  ></div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/80 border border-sky-500/20 space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-indigo-300">Paket Reguler (+30 Token)</span>
                  <span className="text-amber-300">{paket2Tx.length} Trx</span>
                </div>
                <div className="text-lg font-black text-white">
                  {formatRp(paket2Tx.reduce((a, c) => a + (Number(c.nominal) || 0), 0))}
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-400"
                    style={{ width: `${txSuksesList.length ? (paket2Tx.length / txSuksesList.length) * 100 : 0}%` }}
                  ></div>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/80 border border-sky-500/20 space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-emerald-300">Paket Pro (+100 Token)</span>
                  <span className="text-amber-300">{paket3Tx.length} Trx</span>
                </div>
                <div className="text-lg font-black text-white">
                  {formatRp(paket3Tx.reduce((a, c) => a + (Number(c.nominal) || 0), 0))}
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400"
                    style={{ width: `${txSuksesList.length ? (paket3Tx.length / txSuksesList.length) * 100 : 0}%` }}
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative z-10 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30 flex items-center gap-3.5 shadow-sm">
              <div className="h-12 w-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-coins text-xl text-amber-400 fa-3d-icon"></i>
              </div>
              <div>
                <div className="text-xl font-black text-white">{displayTokens}</div>
                <div className="text-[11px] text-slate-400 font-medium">Sisa Token Aktif</div>
              </div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30 flex items-center gap-3.5 shadow-sm">
              <div className="h-12 w-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-cart-shopping text-xl text-emerald-400 fa-3d-icon"></i>
              </div>
              <div>
                <div className="text-xl font-black text-white">+{totalTokenDibeliUser} Token</div>
                <div className="text-[11px] text-slate-400 font-medium">Total Pembelian Token</div>
              </div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30 flex items-center gap-3.5 shadow-sm">
              <div className="h-12 w-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-fire text-xl text-indigo-400 fa-3d-icon"></i>
              </div>
              <div>
                <div className="text-xl font-black text-white">{totalTokenDigunakanUser} Token</div>
                <div className="text-[11px] text-slate-400 font-medium">Token Terpakai</div>
              </div>
            </div>

            <div className="glossy-blue-card p-4 rounded-3xl border border-sky-500/30 flex items-center gap-3.5 shadow-sm">
              <div className="h-12 w-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-clock text-xl text-amber-400 fa-3d-icon"></i>
              </div>
              <div>
                <div className="text-xl font-black text-white">{pendingTxUserCount} Trx</div>
                <div className="text-[11px] text-slate-400 font-medium">Pending WA Konfirmasi</div>
              </div>
            </div>
          </div>

          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4 shadow-lg">
            <h4 className="text-sm font-bold text-sky-300 flex items-center gap-2 border-b border-sky-500/20 pb-3">
              <i className="fa-solid fa-chart-simple text-amber-400"></i> Rincian Penggunaan Token Semua Fitur (Auto-Generate)
            </h4>

            {myLogsWithCalc.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {generateDynamicFeatureCards()}
              </div>
            ) : (
              <div className="text-center text-[11px] text-slate-500 py-4 italic">
                Sistem belum mendeteksi aktivitas penggunaan token Anda.
              </div>
            )}
          </div>

          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4 shadow-sm">
            <h4 className="text-sm font-bold text-sky-300 flex items-center gap-2 border-b border-sky-500/20 pb-3">
              <i className="fa-solid fa-id-card text-amber-400"></i> Biodata Terdaftar SDM PKH
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Nama Lengkap</span>
                <b className="text-slate-100 text-sm">{liveUser.nama || userProfile?.nama || '-'}</b>
              </div>
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Email Terdaftar</span>
                <b className="text-sky-300 font-mono text-sm">{liveUser.email || userProfile?.email || '-'}</b>
              </div>
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Nomor WhatsApp</span>
                <b className="text-emerald-300 font-mono text-sm">
                  {liveUser.noHp || liveUser.waNumber || userProfile?.waNumber || '-'}
                </b>
              </div>
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Jabatan SDM PKH</span>
                <b className="text-amber-300 text-sm">{liveUser.jabatanPKH || userProfile?.jabatanPKH || '-'}</b>
              </div>
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Status Kepegawaian ASN</span>
                <b className="text-slate-200 text-sm">{liveUser.jabatanASN || userProfile?.jabatanASN || '-'}</b>
              </div>
              <div className="p-3 bg-slate-900/80 rounded-2xl border border-sky-500/20">
                <span className="text-[10px] text-slate-400 block font-semibold">Kabupaten / Wilayah</span>
                <b className="text-sky-400 text-sm">{liveUser.kabupaten || userProfile?.kabupaten || 'Kabupaten Tapin'}</b>
              </div>
            </div>
          </div>

          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4 shadow-lg">
            <h4 className="text-sm font-bold text-sky-300 flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/20 pb-3">
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-amber-400"></i> Riwayat Penggunaan Semua Fitur Sistem
              </span>
              <div className="flex items-center gap-2 text-[10px]">
                <span className="bg-amber-500/15 text-amber-300 px-2 py-1 rounded border border-amber-500/30 font-bold">
                  Total Terpakai: -{totalTokenDigunakanUser} Token
                </span>
                <span className="bg-slate-900 px-2 py-1 rounded border border-slate-700">
                  Total Log: {myLogsWithCalc.length}
                </span>
              </div>
            </h4>

            <div className="overflow-y-auto overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar max-h-[400px] bg-slate-900/40">
              <table className="w-full text-left text-xs text-slate-200 min-w-[860px]">
                <thead className="bg-slate-950 text-sky-400 font-bold border-b-2 border-sky-500/50 sticky top-0 z-10 shadow-sm">
                  <tr>
                    <th className="p-3 whitespace-nowrap">
                      <i className="fa-regular fa-clock mr-1"></i> Waktu Eksekusi
                    </th>
                    <th className="p-3">
                      <i className="fa-solid fa-layer-group mr-1"></i> Menu / Fitur Dipakai
                    </th>
                    <th className="p-3">
                      <i className="fa-solid fa-circle-info mr-1"></i> Detail Keterangan Aktivitas
                    </th>
                    <th className="p-3 text-right whitespace-nowrap">Saldo Awal</th>
                    <th className="p-3 text-center whitespace-nowrap">
                      <i className="fa-solid fa-coins mr-1"></i> Pengurangan
                    </th>
                    <th className="p-3 text-right whitespace-nowrap">Saldo Akhir</th>
                    <th className="p-3 text-center">
                      <i className="fa-solid fa-traffic-light mr-1"></i> Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {myLogsWithCalc.length > 0 ? (
                    myLogsWithCalc.map((log) => (
                      <tr key={`${log._source || 'log'}_${log.id}`} className="hover:bg-sky-500/10 transition-colors">
                        <td className="p-3 text-[10px] text-slate-400 font-mono whitespace-nowrap">
                          {new Date(log.timestamp || log.tanggal || Date.now()).toLocaleString('id-ID')}
                        </td>
                        <td className="p-3 font-bold text-sky-300 text-[10px] uppercase whitespace-nowrap">
                          {log._calc.menu}
                        </td>
                        <td
                          className="p-3 text-[10px] text-slate-300 max-w-[240px] truncate hover:whitespace-normal transition-all"
                          title={log.keterangan || log.title}
                        >
                          {log.keterangan || log.title || 'Eksekusi Sukses'}
                        </td>
                        <td className="p-3 text-right font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {log._calc.before !== null ? log._calc.before : '-'}
                        </td>
                        <td className="p-3 text-center whitespace-nowrap">
                          <div className="text-xs font-black text-amber-300">-{log._calc.cost}</div>
                          <div className="text-[8px] text-slate-500 font-bold">TOKEN</div>
                        </td>
                        <td className="p-3 text-right font-mono text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                          {log._calc.after !== null ? log._calc.after : '-'}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2 py-1 rounded shadow-sm text-[9px] font-black tracking-wide border ${
                              (log.status || '').toLowerCase().includes('berhasil') ||
                              (log.status || '').toLowerCase().includes('sukses') ||
                              (log.status || '').toLowerCase().includes('success') ||
                              !log.status
                                ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                : 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                            }`}
                          >
                            {(log.status || 'BERHASIL').toUpperCase()}
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="7" className="p-10 text-center text-slate-500 font-medium">
                        <i className="fa-solid fa-ghost text-3xl mb-2 opacity-50 block"></i>
                        Belum ada riwayat penggunaan fitur.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TABEL RIWAYAT PEMBELIAN TOKEN */}
      <div className="relative z-10 glossy-blue-card p-6 rounded-3xl border border-sky-500/30 space-y-4 shadow-md">
        <div className="flex justify-between items-center border-b border-sky-500/20 pb-3">
          <h4 className="text-sm font-bold text-sky-300 flex items-center gap-2">
            <i className="fa-solid fa-receipt text-amber-400"></i> Riwayat Pembelian Token {isAdmin ? 'Semua User' : 'Anda'} (
            {isAdmin ? allTxList.length : myTxList.length})
          </h4>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-sky-500/20 custom-scrollbar max-h-[350px]">
          <table className="w-full text-left text-xs text-slate-200 min-w-[700px]">
            <thead className="bg-slate-900/95 text-sky-400 font-bold border-b border-sky-500/30 sticky top-0 z-10">
              <tr>
                <th className="p-3">No. Invoice</th>
                <th className="p-3">Tanggal</th>
                {isAdmin && <th className="p-3">Pembeli</th>}
                <th className="p-3">Paket Token</th>
                <th className="p-3">Nominal (Rp)</th>
                <th className="p-3 text-center">Status Transaksi</th>
                <th className="p-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {(isAdmin ? allTxList : myTxList).length > 0 ? (
                (isAdmin ? allTxList : myTxList).map((tx) => (
                  <tr key={tx.id} className="hover:bg-sky-500/5 transition-colors">
                    <td className="p-3 font-mono font-bold text-amber-300">{tx.invoiceNo}</td>
                    <td className="p-3 text-[11px] text-slate-400">{new Date(tx.tanggal).toLocaleString('id-ID')}</td>
                    {isAdmin && (
                      <td className="p-3 font-bold text-slate-200">
                        {tx.nama}
                        <br />
                        <span className="text-[10px] text-slate-400">{tx.email}</span>
                      </td>
                    )}
                    <td className="p-3 font-bold text-sky-300">
                      {tx.paketNama} <span className="text-emerald-400">(+{tx.token})</span>
                    </td>
                    <td className="p-3 font-bold text-emerald-300">{formatRp(tx.nominal || 0)}</td>
                    <td className="p-3 text-center">
                      <span
                        className={`px-2.5 py-1 rounded-md font-bold text-[9px] border shadow-sm ${
                          tx.status === 'Sukses' || tx.status === 'Disetujui'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : tx.status === 'Ditolak'
                              ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                              : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        }`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDownloadNota(tx)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-white border border-slate-600 hover:border-sky-500/50 rounded-lg font-bold text-[10px] transition-all whitespace-nowrap shadow-sm active:scale-95"
                      >
                        <i className="fa-solid fa-file-invoice mr-1"></i> Nota Digital
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="p-10 text-center text-slate-500 font-medium">
                    Belum ada riwayat transaksi pembelian token yang tercatat.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* FOOTER IDENTITAS APLIKASI */}
      <div className="relative z-10 text-center text-[11px] text-slate-400 pt-1">
        <span className="font-bold text-sky-300">E-GENLAP V-8</span> • Juni 2026 • By{' '}
        <span className="font-bold text-amber-300">Zen SYC</span> — Hemat Waktu • Akurat • Cepat • Terpercaya
      </div>
    </div>
  );
}