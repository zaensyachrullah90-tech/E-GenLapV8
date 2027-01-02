import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../../config/firebase';
import { ref, update, push, serverTimestamp, get, onValue } from 'firebase/database';
import * as XLSX from 'xlsx-js-style';
import { SUPER_ADMIN_EMAIL } from '../../utils/tokenEngine';
import {
  MONTH_NAMES,
  extractNameFromFilename,
  parseAttendanceWorkbook,
  getEffectiveWorkdayBlocks,
  buildKemensosExcelWorkbook
} from '../../utils/excelTemplateUtils';

export default function AbsenExcelView({
  userProfile,
  ownerIdentity,
  paymentSettings,
  getMenuTokenRule,
  calculateMenuTokenCost,
  setIsLoading,
  showToast
}) {
  const [parsedRecords, setParsedRecords] = useState([]);
  const [uploadedFileNames, setUploadedFileNames] = useState([]);
  const [riwayatList, setRiwayatList] = useState([]);
  const [replaceBatchMode, setReplaceBatchMode] = useState(true);

  const [meta, setMeta] = useState({
    provinsi: 'Kalimantan Selatan',
    kabupaten: userProfile?.kabupaten || 'Tapin',
    kecamatan: 'Tapin Selatan',
    bulanTahun: '',
    pejabatNama: 'Nama Pejabat',
    pejabatJabatan: 'Ketua TIM PKH Tapin',
    pejabatNip: '197001012000121001'
  });

  const [signatures, setSignatures] = useState({
    ttdPejabat: null,
    stempel: null,
    parafPegawai: {}
  });

  const [tokenCostExcel, setTokenCostExcel] = useState(1);
  const [signatureTokenCost, setSignatureTokenCost] = useState(1);

  const activeUid =
    ownerIdentity?.uid || userProfile?.uid || userProfile?.id || userProfile?.userId || '';
  const emailLower = (ownerIdentity?.email || userProfile?.email || '').trim().toLowerCase();
  const isAdmin =
    String(userProfile?.role || '').toLowerCase() === 'admin' ||
    emailLower === SUPER_ADMIN_EMAIL;

  const hasAnySignatureUploaded = useMemo(() => {
    const hasParaf = Object.values(signatures.parafPegawai || {}).some(Boolean);
    return Boolean(signatures.ttdPejabat || signatures.stempel || hasParaf);
  }, [signatures]);

  const notify = (type, title, message, options = {}) => {
    if (typeof showToast === 'function') {
      showToast(type, title, message, options);
    } else {
      alert(`${title}: ${message}`);
    }
  };

  const setProgressLoading = (active, text, progress = null, stepLabel = '', current = null, total = null) => {
    if (!setIsLoading) return;
    if (!active) {
      setIsLoading(false);
      return;
    }
    setIsLoading({ active: true, text, progress, stepLabel, current, total });
  };

  // ========================================================
  // SINKRONISASI HARGA TOKEN ADMIN (EXPORT + UPLOAD PARAF/TTD) & RIWAYAT
  // ========================================================
  useEffect(() => {
    const syncPricingFromPayment = (data = {}) => {
      if (data.costAbsenExcel !== undefined) {
        setTokenCostExcel(Math.max(0, Number(data.costAbsenExcel) || 0));
      } else if (typeof getMenuTokenRule === 'function') {
        const rule = getMenuTokenRule('absen-excel');
        if (rule?.cost !== undefined) setTokenCostExcel(Number(rule.cost) || 0);
      }

      const sigCost =
        data.costSignatureUpload ??
        data.costUploadParaf ??
        data.costParafUpload ??
        data.costTtdUpload ??
        data.costStempelUpload ??
        1;
      setSignatureTokenCost(Math.max(0, Number(sigCost) || 0));
    };

    if (paymentSettings && Object.keys(paymentSettings).length > 0) {
      syncPricingFromPayment(paymentSettings);
    }

    const settingsRef = ref(db, 'settings/payment');
    const unsubSettings = onValue(
      settingsRef,
      (snapshot) => {
        if (snapshot.exists()) syncPricingFromPayment(snapshot.val() || {});
      },
      () => {}
    );

    const today = new Date();
    const currentMonth = MONTH_NAMES[today.getMonth()];
    const currentYear = today.getFullYear();
    setMeta((prev) => ({
      ...prev,
      bulanTahun: prev.bulanTahun || `${currentMonth} ${currentYear}`
    }));

    let unsubRiwayat = () => {};
    if (activeUid) {
      const riwayatRef = ref(db, `riwayat_excel/${activeUid}`);
      unsubRiwayat = onValue(
        riwayatRef,
        (snapshot) => {
          if (snapshot.exists()) {
            const data = snapshot.val();
            const formatted = Object.keys(data).map((key) => ({ id: key, ...data[key] }));
            formatted.sort((a, b) => (b.tanggal || 0) - (a.tanggal || 0));
            setRiwayatList(formatted);
          } else {
            setRiwayatList([]);
          }
        },
        () => {}
      );
    }

    return () => {
      unsubSettings();
      unsubRiwayat();
    };
  }, [activeUid, paymentSettings, getMenuTokenRule]);

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setProgressLoading(true, 'MEMBACA FILE EXCEL...', 15, `Menyiapkan ${files.length} file...`, 0, files.length);

    try {
      setUploadedFileNames((prev) =>
        replaceBatchMode ? files.map((f) => f.name) : Array.from(new Set([...prev, ...files.map((f) => f.name)]))
      );

      const groupedList = [];
      const groupIndexByKey = new Map();

      if (!replaceBatchMode && parsedRecords.length > 0) {
        parsedRecords.forEach((rec, idx) => {
          const key = rec._groupKey || `${String(rec.nip || '').trim()}__${idx}`;
          const clone = { ...rec, _groupKey: key, attendance: { ...(rec.attendance || {}) } };
          groupIndexByKey.set(key, groupedList.length);
          groupedList.push(clone);
        });
      }

      let detectedMonth = null;
      let detectedYear = null;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fallbackFileName = extractNameFromFilename(file.name);
        const fileKey = `file_${i}_${file.name.toLowerCase()}`;

        setProgressLoading(
          true,
          'MEMPROSES MULTI-EXCEL...',
          Math.round(((i + 0.5) / files.length) * 80) + 10,
          `Membaca ${file.name}`,
          i + 1,
          files.length
        );

        await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = (evt) => {
            try {
              const wb = XLSX.read(evt.target.result, { type: 'binary' });
              const result = parseAttendanceWorkbook(wb, {
                fileIndex: i,
                fileName: file.name,
                fileKey,
                fallbackFileName,
                replaceBatchMode,
                userProfile,
                groupedList,
                groupIndexByKey
              });

              if (result.detectedMonth !== null && detectedMonth === null) {
                detectedMonth = result.detectedMonth;
              }
              if (result.detectedYear !== null && detectedYear === null) {
                detectedYear = result.detectedYear;
              }
            } catch (err) {
              console.error('Gagal baca file Excel:', file.name, err);
            }
            resolve();
          };
          reader.readAsBinaryString(file);
        });
      }

      if (detectedMonth !== null && detectedYear !== null) {
        setMeta((prev) => ({
          ...prev,
          bulanTahun: `${MONTH_NAMES[detectedMonth]} ${detectedYear}`
        }));
      }

      setParsedRecords(groupedList);
      notify(
        'success',
        'Import Berhasil',
        `${files.length} file Excel digabung menjadi ${groupedList.length} data pegawai (1 PDF).`
      );
    } finally {
      setProgressLoading(false);
    }
  };

  const handleUpdateName = (idx, newName) => {
    const updated = [...parsedRecords];
    updated[idx] = { ...updated[idx], nama: newName };
    setParsedRecords(updated);
  };

  const handleUpdateNip = (idx, newNip) => {
    const updated = [...parsedRecords];
    updated[idx] = { ...updated[idx], nip: newNip };
    setParsedRecords(updated);
  };

  const handleImageUpload = (type, key = null) => (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const dataUrl = evt.target.result;
      if (type === 'paraf' && key) {
        setSignatures((prev) => ({
          ...prev,
          parafPegawai: { ...prev.parafPegawai, [key]: dataUrl }
        }));
      } else {
        setSignatures((prev) => ({ ...prev, [type]: dataUrl }));
      }
      if (!isAdmin && signatureTokenCost > 0) {
        notify(
          'warning',
          'Tambahan Token Paraf/TTD',
          `Upload gambar paraf/TTD untuk User dikenakan tambahan +${signatureTokenCost} Token saat export PDF.`
        );
      }
    };
    reader.readAsDataURL(file);
  };

  const getEffectiveBlocks = () => getEffectiveWorkdayBlocks(meta.bulanTahun);

  const hasParafText = (rec, day) => {
    const att = rec.attendance?.[day];
    return Boolean(att && (att.masuk || att.pulang));
  };

  const getTotalTokenCost = () => {
    if (isAdmin) return 0;
    const baseExport =
      typeof calculateMenuTokenCost === 'function'
        ? Number(calculateMenuTokenCost('absen-excel', 1) ?? tokenCostExcel)
        : Number(tokenCostExcel || 0);
    const extraSig = hasAnySignatureUploaded ? Number(signatureTokenCost || 0) : 0;
    return Math.max(0, baseExport + extraSig);
  };

  const recordTransactionAndDeduct = async (jenisEksport, fileName, totalCost) => {
    try {
      if (!activeUid) return;
      const historyKey = push(ref(db, 'riwayat_excel')).key;
      const extraNote = !isAdmin && hasAnySignatureUploaded ? ` + Paraf/TTD (+${signatureTokenCost})` : '';

      if (!isAdmin) {
        const snap = await get(ref(db, `users/${activeUid}`));
        let freshToken = parseInt(userProfile?.token ?? userProfile?.tokens ?? 0, 10) || 0;
        if (snap.exists()) {
          const userData = snap.val();
          freshToken =
            parseInt(userData.token !== undefined ? userData.token : userData.tokens || 0, 10) || 0;
        }

        const newTokenBalance = Math.max(0, freshToken - totalCost);

        await update(ref(db, `users/${activeUid}`), {
          token: newTokenBalance,
          tokens: newTokenBalance
        });

        await update(ref(db, `riwayat_excel/${activeUid}/${historyKey}`), {
          tanggal: serverTimestamp(),
          jumlahFile: parsedRecords.length || 1,
          tokenTerpotong: totalCost,
          tipe: `Converter Absen (${jenisEksport})${extraNote}`,
          sisaToken: newTokenBalance,
          namaFile: fileName,
          bulan: meta.bulanTahun,
          status: 'Sukses'
        });
      } else {
        await update(ref(db, `riwayat_excel/${activeUid}/${historyKey}`), {
          tanggal: serverTimestamp(),
          jumlahFile: parsedRecords.length || 1,
          tokenTerpotong: 0,
          tipe: `Converter Absen (${jenisEksport})`,
          sisaToken: parseInt(userProfile?.token ?? userProfile?.tokens ?? 0, 10) || 0,
          namaFile: fileName,
          bulan: meta.bulanTahun,
          status: 'Sukses (Admin)'
        });
      }

      try {
        await push(ref(db, 'usage_logs'), {
          userUid: activeUid,
          nama: userProfile?.nama || 'User',
          email: userProfile?.email || '',
          menu: 'Converter Absen (PDF/Excel)',
          keterangan: `Export ${jenisEksport} (${parsedRecords.length} pegawai) - ${meta.bulanTahun}${extraNote}`,
          cost: isAdmin ? 0 : totalCost,
          status: 'BERHASIL',
          timestamp: Date.now()
        });
      } catch (logErr) {
        console.warn('[usage_logs skipped]', logErr?.message || logErr);
      }
    } catch (err) {
      console.error('Error memotong token database:', err);
    }
  };

  // =======================================================================
  // 1. MESIN EXPORT PDF F4 LANDSCAPE (330x215mm • RAPI TANPA TERPOTONG)
  // =======================================================================
  const handleExportPDF = async () => {
    const sisaToken = parseInt(userProfile?.token ?? userProfile?.tokens ?? 0, 10) || 0;
    const totalCost = getTotalTokenCost();

    if (!isAdmin && sisaToken < totalCost) {
      notify(
        'warning',
        'Token Tidak Cukup',
        `Membutuhkan ${totalCost} Token (termasuk upload paraf/TTD jika aktif). Sisa Token Anda: ${sisaToken}.`,
        { actionLabel: 'Beli Token', actionTab: 'token' }
      );
      return;
    }

    setProgressLoading(true, 'MENYUSUN PDF F4 LANDSCAPE...', 25, 'Menggabungkan data seluruh pegawai...', 1, 3);

    try {
      if (typeof window !== 'undefined' && !window.html2pdf) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
          script.onload = resolve;
          script.onerror = () => reject(new Error('Gagal memuat sistem pembuat PDF. Periksa koneksi internet.'));
          document.head.appendChild(script);
        });
      }

      const blocks = getEffectiveBlocks();
      const nowWita = new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Makassar',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(new Date());

      let htmlContent = `
        <div id="pdf-container" style="font-family: Arial, Helvetica, sans-serif; color: #000; background-color: #fff; width: 100%; box-sizing: border-box; padding: 0;">
          <style>
            * { box-sizing: border-box; }
            .meta-gen {
              font-size: 7.5pt;
              color: #334155;
              margin: 0 0 4px 0;
              text-align: right;
            }
            .block-container {
              width: 100%;
              margin-bottom: 14px;
              page-break-inside: avoid;
              break-inside: avoid;
            }
            .header-container {
              text-align: center;
              margin-bottom: 6px;
              font-weight: bold;
              line-height: 1.25;
              font-size: 11pt;
            }
            table.absen-table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
              font-size: 7.5pt;
            }
            table.absen-table th,
            table.absen-table td {
              border: 0.75px solid #000;
              padding: 3px 2px;
              text-align: center;
              vertical-align: middle;
              line-height: 1.15;
              overflow: hidden;
            }
            table.absen-table th {
              background-color: #f3f4f6;
              font-weight: bold;
            }
            .th-main {
              font-size: 8pt;
              white-space: nowrap;
            }
            .th-tgl {
              font-size: 7.5pt;
              white-space: nowrap;
            }
            .th-sub {
              font-size: 7pt;
              white-space: nowrap;
              padding: 3px 1px !important;
            }
            .col-no   { width: 3%; }
            .col-nama { width: 17%; }
            .col-nip  { width: 12.5%; }
            .col-jam  { width: 4.5%; }
            .bg-red {
              background-color: #dc2626 !important;
              color: #ffffff !important;
              font-weight: bold;
            }
            .text-left {
              text-align: left !important;
              padding-left: 5px !important;
              word-break: break-word;
            }
            .text-bold { font-weight: bold; }
            .cell-nip {
              font-size: 7pt;
              white-space: nowrap;
            }
            .cell-jam {
              font-size: 7.5pt;
              white-space: nowrap;
            }
            .ttd-container {
              width: 100%;
              display: flex;
              justify-content: flex-end;
              margin-top: 14px;
              page-break-inside: avoid;
              break-inside: avoid;
            }
            .ttd-box {
              width: 280px;
              text-align: center;
              font-weight: bold;
              position: relative;
              font-size: 9pt;
              line-height: 1.3;
            }
            .img-paraf { max-width: 30px; max-height: 18px; display: block; margin: 0 auto; object-fit: contain; }
            .img-ttd { max-width: 140px; max-height: 60px; position: relative; z-index: 2; margin: 2px auto; object-fit: contain; }
            .img-stempel { position: absolute; max-width: 95px; max-height: 95px; left: -10px; top: -8px; opacity: 0.85; z-index: 1; object-fit: contain; }
          </style>
          <div class="meta-gen">Dibuat otomatis: ${nowWita} WITA</div>
      `;

      blocks.forEach((blockDays) => {
        const emptyDaysCount = 5 - blockDays.length;

        htmlContent += `
          <div class="block-container">
            <div class="header-container">
              <div>ABSENSI PPPK - PROGRAM KELUARGA HARAPAN - KEMENTERIAN SOSIAL</div>
              <div>PROVINSI ${(meta.provinsi || '').toUpperCase()}, KABUPATEN ${(meta.kabupaten || '').toUpperCase()}, KECAMATAN ${(meta.kecamatan || '').toUpperCase()}</div>
              <div>BULAN ${(meta.bulanTahun || '').toUpperCase()}</div>
            </div>
            <table class="absen-table">
              <colgroup>
                <col class="col-no" />
                <col class="col-nama" />
                <col class="col-nip" />
                <col class="col-jam" /><col class="col-jam" /><col class="col-jam" />
                <col class="col-jam" /><col class="col-jam" /><col class="col-jam" />
                <col class="col-jam" /><col class="col-jam" /><col class="col-jam" />
                <col class="col-jam" /><col class="col-jam" /><col class="col-jam" />
                <col class="col-jam" /><col class="col-jam" /><col class="col-jam" />
              </colgroup>
              <thead>
                <tr>
                  <th rowspan="2" class="th-main">NO</th>
                  <th rowspan="2" class="th-main">NAMA</th>
                  <th rowspan="2" class="th-main">NIP</th>
        `;

        blockDays.forEach((day) => {
          htmlContent += `<th colspan="3" class="th-tgl">Tanggal : ${day} ${meta.bulanTahun}</th>`;
        });
        for (let i = 0; i < emptyDaysCount; i++) {
          htmlContent += `<th colspan="3" style="border: none !important; background: transparent !important;"></th>`;
        }
        htmlContent += `</tr><tr>`;
        blockDays.forEach(() => {
          htmlContent += `<th class="th-sub">Masuk</th><th class="th-sub">Pulang</th><th class="th-sub">Paraf</th>`;
        });
        for (let i = 0; i < emptyDaysCount; i++) {
          htmlContent += `<th style="border: none !important; background: transparent !important;"></th><th style="border: none !important; background: transparent !important;"></th><th style="border: none !important; background: transparent !important;"></th>`;
        }
        htmlContent += `</tr></thead><tbody>`;

        parsedRecords.forEach((rec, idx) => {
          const parafKey = rec._groupKey || rec.nip;
          const parafImg = signatures.parafPegawai?.[parafKey] || signatures.parafPegawai?.[rec.nip];

          htmlContent += `
            <tr>
              <td>${idx + 1}</td>
              <td class="text-left text-bold">${rec.nama || '-'}</td>
              <td class="text-bold cell-nip">${rec.nip || '-'}</td>
          `;

          blockDays.forEach((day) => {
            const att = rec.attendance?.[day];
            const isMissing = !att || (!att.masuk && !att.pulang);
            const bgClass = isMissing ? 'bg-red' : '';

            let parafHtml = '';
            if (!isMissing) {
              if (parafImg) {
                parafHtml = `<img src="${parafImg}" class="img-paraf" alt="paraf" />`;
              } else if (hasParafText(rec, day)) {
                parafHtml = '';
              }
            }

            htmlContent += `
              <td class="cell-jam ${bgClass}">${att?.masuk || '-'}</td>
              <td class="cell-jam ${bgClass}">${att?.pulang || '-'}</td>
              <td class="${bgClass}">${parafHtml}</td>
            `;
          });

          for (let i = 0; i < emptyDaysCount; i++) {
            htmlContent += `<td style="border: none !important; background: transparent !important;"></td><td style="border: none !important; background: transparent !important;"></td><td style="border: none !important; background: transparent !important;"></td>`;
          }

          htmlContent += `</tr>`;
        });

        htmlContent += `</tbody></table></div>`;
      });

      const stempelImg = signatures.stempel
        ? `<img src="${signatures.stempel}" class="img-stempel" alt="stempel" />`
        : '';
      const ttdImg = signatures.ttdPejabat
        ? `<img src="${signatures.ttdPejabat}" class="img-ttd" alt="ttd" />`
        : '<div style="height: 55px;"></div>';

      htmlContent += `
        <div class="ttd-container">
          <div class="ttd-box">
            <div>Mengetahui,</div>
            <div>${meta.pejabatJabatan}</div>
            <div style="position: relative; display: flex; justify-content: center; align-items: center; min-height: 70px;">
              ${stempelImg}
              ${ttdImg}
            </div>
            <div style="text-decoration: underline;">${meta.pejabatNama}</div>
            <div>NIP. ${meta.pejabatNip}</div>
          </div>
        </div>
      </div>`;

      setProgressLoading(true, 'MERENDER DOKUMEN F4...', 70, 'Menyiapkan file unduhan PDF...', 2, 3);

      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = htmlContent;

      const pdfFileName = `Absen_Kemensos_${String(meta.kecamatan || 'WILAYAH').replace(/\s+/g, '_')}_${String(meta.bulanTahun || 'PERIODE').replace(/\s+/g, '_')}.pdf`;
      const opt = {
        margin: [6, 6, 6, 6],
        filename: pdfFileName,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, scrollY: 0, windowWidth: 1247 },
        jsPDF: { unit: 'mm', format: [330, 215], orientation: 'landscape' },
        pagebreak: { mode: ['css', 'legacy'] }
      };

      await window.html2pdf().set(opt).from(tempDiv).save();

      setProgressLoading(true, 'SINKRONISASI TOKEN...', 95, 'Mencatat riwayat transaksi...', 3, 3);
      await recordTransactionAndDeduct('PDF', pdfFileName, totalCost);

      notify(
        'success',
        'Export PDF Berhasil',
        `${pdfFileName} terunduh (${parsedRecords.length} pegawai). ${isAdmin ? '0' : totalCost} Token dipotong.`
      );
    } catch (error) {
      try {
        await push(ref(db, 'usage_logs'), {
          userUid: activeUid || 'Unknown',
          nama: userProfile?.nama || 'User',
          email: userProfile?.email || '',
          menu: 'Converter Absen (PDF)',
          keterangan: `Gagal Export PDF. Error: ${String(error.message || '').substring(0, 50)}`,
          cost: 0,
          status: 'GAGAL',
          timestamp: Date.now()
        });
      } catch {}
      notify('error', 'Gagal Export PDF', `${error.message} — Token Anda aman dan tidak dipotong.`);
    } finally {
      setProgressLoading(false);
    }
  };

  // =======================================================================
  // 2. MESIN EXPORT EXCEL (MENGGUNAKAN EXCEL TEMPLATE UTILS)
  // =======================================================================
  const handleExportKemensos = async () => {
    const sisaToken = parseInt(userProfile?.token ?? userProfile?.tokens ?? 0, 10) || 0;
    const totalCost = getTotalTokenCost();
    if (!isAdmin && sisaToken < totalCost) {
      notify('warning', 'Token Tidak Cukup', `Sisa Token Anda: ${sisaToken}.`);
      return;
    }

    try {
      const blocks = getEffectiveBlocks();
      const wb = buildKemensosExcelWorkbook({
        blocks,
        meta,
        parsedRecords,
        signatures
      });

      const excelFileName = `Absen_Kemensos_${String(meta.kecamatan || 'WILAYAH').replace(/\s+/g, '_').toUpperCase()}_${String(meta.bulanTahun || 'PERIODE').replace(/\s+/g, '_').toUpperCase()}.xlsx`;
      XLSX.writeFile(wb, excelFileName);
      await recordTransactionAndDeduct('EXCEL', excelFileName, totalCost);

      notify(
        'success',
        'Export Excel Berhasil',
        `${excelFileName} terunduh (${parsedRecords.length} pegawai).`
      );
    } catch (error) {
      notify('error', 'Gagal Export Excel', error.message);
    }
  };

  const formatTanggalWaktu = (timestamp) => {
    if (!timestamp) return '-';
    const d = new Date(timestamp);
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const totalCostPreview = getTotalTokenCost();

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="glossy-blue-card p-6 sm:p-7 rounded-[2rem] bg-gradient-to-b from-slate-900/85 to-slate-950/95 backdrop-blur-2xl border border-sky-400/35 shadow-[0_24px_60px_rgba(2,132,199,0.2),inset_0_1px_0_rgba(255,255,255,0.16)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-400/20 pb-4 mb-6">
          <h3 className="text-lg sm:text-xl font-black text-sky-200 flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-sky-400/20 border border-sky-300/40 flex items-center justify-center">
              <i className="fa-solid fa-file-pdf text-rose-400" />
            </span>
            <span>Converter Absensi (Export PDF F4 • 330×215mm)</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs bg-sky-950/80 text-sky-300 px-3 py-1 rounded-full border border-sky-400/35 font-mono font-bold">
              Export: {isAdmin ? '0 (Admin)' : `${tokenCostExcel} Token`}
            </span>
            <span className="text-xs bg-amber-500/15 text-amber-300 px-3 py-1 rounded-full border border-amber-400/40 font-mono font-bold">
              Paraf/TTD User: +{signatureTokenCost} Token
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-6">
          <div className="space-y-3 p-4 rounded-2xl bg-slate-950/60 border border-white/10">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-200">
                Upload Excel Mentah (Multi-File Digabung 1 PDF)
              </label>
              <button
                type="button"
                onClick={() => setReplaceBatchMode((v) => !v)}
                className="text-[10px] px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300 font-bold"
              >
                {replaceBatchMode ? 'Mode: Batch Baru' : 'Mode: Gabung List'}
              </button>
            </div>
            <input
              type="file"
              multiple
              accept=".xlsx, .xls, .csv"
              onChange={handleFileUpload}
              className="w-full text-xs text-sky-300 bg-slate-900 rounded-xl p-3 border border-sky-500/30"
            />

            {uploadedFileNames.length > 0 && (
              <div className="p-3 bg-sky-950/50 rounded-xl border border-sky-400/25">
                <span className="text-[10px] text-sky-300 font-bold block mb-1">
                  <i className="fa-solid fa-circle-check text-emerald-400 mr-1" /> File Siap Digabung ({uploadedFileNames.length}):
                </span>
                <ul className="list-disc pl-5 text-[10px] text-sky-100 space-y-1 max-h-28 overflow-y-auto">
                  {uploadedFileNames.map((name, i) => (
                    <li key={i} className="font-mono truncate">{name}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="space-y-2.5 p-4 rounded-2xl bg-slate-950/60 border border-white/10">
            <label className="block text-xs font-bold text-slate-200">
              Judul Wilayah & Periode (Mengikuti Input Form)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Bulan & Tahun</span>
                <input
                  type="text"
                  value={meta.bulanTahun}
                  onChange={(e) => setMeta({ ...meta, bulanTahun: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-amber-300 bg-slate-900 border border-sky-500/30"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Provinsi</span>
                <input
                  type="text"
                  value={meta.provinsi}
                  onChange={(e) => setMeta({ ...meta, provinsi: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input bg-slate-900 border border-sky-500/30"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Kabupaten</span>
                <input
                  type="text"
                  value={meta.kabupaten}
                  onChange={(e) => setMeta({ ...meta, kabupaten: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input bg-slate-900 border border-sky-500/30"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Kecamatan</span>
                <input
                  type="text"
                  value={meta.kecamatan}
                  onChange={(e) => setMeta({ ...meta, kecamatan: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-bold bg-slate-900 border border-sky-500/30"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 md:col-span-2 p-4 rounded-2xl bg-slate-950/60 border border-white/10">
            <label className="block text-xs font-bold text-slate-200">Pejabat Penandatangan</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Jabatan</span>
                <input
                  type="text"
                  value={meta.pejabatJabatan}
                  onChange={(e) => setMeta({ ...meta, pejabatJabatan: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-sky-200 bg-slate-900 border border-sky-500/30"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">Nama Pejabat</span>
                <input
                  type="text"
                  value={meta.pejabatNama}
                  onChange={(e) => setMeta({ ...meta, pejabatNama: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-emerald-300 bg-slate-900 border border-sky-500/30"
                />
              </div>
              <div>
                <span className="text-[10px] text-slate-400 mb-1 block">NIP Pejabat</span>
                <input
                  type="text"
                  value={meta.pejabatNip}
                  onChange={(e) => setMeta({ ...meta, pejabatNip: e.target.value })}
                  className="w-full p-2 text-xs rounded-xl glossy-input font-mono bg-slate-900 border border-sky-500/30"
                />
              </div>
            </div>

            <div className="mt-3 p-4 rounded-2xl bg-sky-950/35 border border-sky-400/30">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h4 className="text-xs font-black text-amber-300">
                  <i className="fa-solid fa-signature mr-1.5" />
                  E-Signature, Paraf & Stempel (Admin & User)
                </h4>
                <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-slate-900 border border-white/15 text-slate-200 font-bold">
                  {isAdmin
                    ? 'Mode Admin: Gratis Tambahan Token'
                    : hasAnySignatureUploaded
                      ? `Mode User: Aktif (+${signatureTokenCost} Token)`
                      : `Mode User: Opsional (+${signatureTokenCost} Token jika diupload)`}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] text-slate-300 mb-1">
                    Upload Tanda Tangan Pejabat (PNG Transparan)
                  </label>
                  <input
                    type="file"
                    accept="image/png, image/jpeg"
                    onChange={handleImageUpload('ttdPejabat')}
                    className="w-full text-[10px] text-sky-300 bg-slate-900 rounded-lg p-2 border border-sky-500/30"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-300 mb-1">
                    Upload Stempel Instansi (PNG Transparan)
                  </label>
                  <input
                    type="file"
                    accept="image/png, image/jpeg"
                    onChange={handleImageUpload('stempel')}
                    className="w-full text-[10px] text-sky-300 bg-slate-900 rounded-lg p-2 border border-sky-500/30"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {parsedRecords.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-950/65 border border-sky-400/25 mb-6 space-y-3">
            <h4 className="text-sm font-bold text-sky-300 flex items-center justify-between">
              <span>Lengkapi Nama & NIP Pegawai (Digabung 1 PDF)</span>
              <span className="text-[10px] bg-sky-500/20 text-sky-200 px-2.5 py-1 rounded-md border border-sky-400/30">
                {parsedRecords.length} Pegawai Terdeteksi
              </span>
            </h4>
            {parsedRecords.map((rec, idx) => {
              const parafKey = rec._groupKey || rec.nip;
              return (
                <div key={parafKey} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                  <div className="md:col-span-1 text-center text-xs font-black text-sky-300">
                    #{idx + 1}
                  </div>
                  <input
                    type="text"
                    value={rec.nip}
                    onChange={(e) => handleUpdateNip(idx, e.target.value)}
                    placeholder="NIP / -"
                    className="md:col-span-3 p-2 bg-slate-900 rounded-xl text-xs font-mono text-slate-200 border border-white/10"
                  />
                  <input
                    type="text"
                    value={rec.nama}
                    onChange={(e) => handleUpdateName(idx, e.target.value)}
                    placeholder="Ketik Nama Pegawai..."
                    className="md:col-span-5 p-2 text-xs rounded-xl glossy-input font-bold bg-slate-900 border border-sky-500/30"
                  />
                  <div className="md:col-span-3">
                    <label className="block text-[9px] text-slate-400 mb-0.5">
                      Upload Paraf {isAdmin ? '(Admin)' : `(+${signatureTokenCost} Tkn)`}
                    </label>
                    <input
                      type="file"
                      accept="image/png, image/jpeg"
                      onChange={handleImageUpload('paraf', parafKey)}
                      className="w-full text-[9px] text-sky-300 bg-slate-900 rounded-lg p-1 border border-sky-500/30"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={handleExportPDF}
            disabled={parsedRecords.length === 0}
            className="w-full btn-3d-blue py-4 rounded-2xl font-black text-slate-950 bg-gradient-to-b from-sky-300 via-cyan-300 to-sky-500 shadow-[0_14px_32px_rgba(14,165,233,0.45),inset_0_1px_0_rgba(255,255,255,0.65)] disabled:opacity-50 uppercase text-xs tracking-wider transition-all"
          >
            <i className="fa-solid fa-file-pdf mr-2 text-rose-700" />
            Download PDF F4 ({isAdmin ? '0' : totalCostPreview} Token)
          </button>

          <button
            type="button"
            onClick={handleExportKemensos}
            disabled={parsedRecords.length === 0}
            className="w-full py-4 rounded-2xl font-black text-white bg-gradient-to-b from-emerald-500 to-emerald-700 border border-emerald-300/40 shadow-[0_14px_32px_rgba(16,185,129,0.3)] disabled:opacity-50 uppercase text-xs tracking-wider transition-all"
          >
            <i className="fa-solid fa-file-excel mr-2" />
            Download Excel Kemensos ({isAdmin ? '0' : totalCostPreview} Token)
          </button>
        </div>
      </div>

      {/* TABEL RIWAYAT TRANSAKSI */}
      <div className="glossy-blue-card p-6 rounded-[2rem] bg-gradient-to-b from-slate-900/85 to-slate-950/95 backdrop-blur-2xl border border-sky-400/30 shadow-2xl">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h4 className="text-md font-bold text-sky-200">
              <i className="fa-solid fa-clock-rotate-left mr-2" /> Riwayat Penggunaan Token (Converter Absen)
            </h4>
            <p className="text-[10px] text-slate-400 font-bold">
              Catatan histori konversi Absen ke format PDF F4 / Kemensos.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-sky-500/20 max-h-96 custom-scrollbar">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-900/90 text-sky-300 sticky top-0">
              <tr>
                <th className="p-3">Tanggal Generate</th>
                <th className="p-3">Bulan Data</th>
                <th className="p-3">Tipe Eksekusi</th>
                <th className="p-3">Nama File Output</th>
                <th className="p-3 text-center">Token Keluar</th>
                <th className="p-3 text-center">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {riwayatList.length > 0 ? (
                riwayatList.map((row) => (
                  <tr key={row.id} className="hover:bg-sky-500/5">
                    <td className="p-3 font-bold text-slate-300">{formatTanggalWaktu(row.tanggal)}</td>
                    <td className="p-3 text-amber-300 font-medium">{row.bulan || '-'}</td>
                    <td className="p-3 font-bold text-sky-200">{row.tipe || '-'}</td>
                    <td className="p-3 text-sky-300 font-mono text-[10px]">{row.namaFile || '-'}</td>
                    <td className="p-3 text-center">
                      <span className="bg-rose-500/20 text-rose-300 border border-rose-500/40 px-2 py-1 rounded font-bold">
                        -{row.tokenTerpotong}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <span
                        className={`px-2 py-1 rounded font-bold text-[10px] border ${
                          String(row.status).includes('Sukses')
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-slate-500/20 text-slate-300 border-slate-500/40'
                        }`}
                      >
                        {row.status || 'Sukses'}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="6" className="p-6 text-center text-slate-500 font-medium">
                    Belum ada riwayat generate Laporan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
