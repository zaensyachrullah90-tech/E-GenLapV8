import React, { useState, useEffect } from 'react';
import { db } from '../../config/firebase';
import { ref, onValue, push } from 'firebase/database';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx'; // TAMBAHAN LIBRARY EXCEL EXPORT
import {
  consumeMenuTokens,
  refundMenuTokens,
  resolveUid,
  isSuperAdmin,
} from '../../utils/tokenEngine';

export default function FasdikView({ userProfile, setIsLoading }) {
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [filesPerToken, setFilesPerToken] = useState(5);
  const [paymentSettings, setPaymentSettings] = useState({});
  const [remoteRules, setRemoteRules] = useState({});

  // STATE UNTUK PILIHAN EXPORT (PDF ATAU EXCEL)
  const [exportFormat, setExportFormat] = useState('pdf');

  // =========================================================================
  // STATE DINAMIS FORM TTD & ANIMASI NOTIFIKASI
  // =========================================================================
  const [kabupaten, setKabupaten] = useState(userProfile?.kabupaten || 'Tapin');
  const [jabatanSign, setJabatanSign] = useState('');
  const [namaSign, setNamaSign] = useState(userProfile?.nama || '');
  const [nipSign, setNipSign] = useState(userProfile?.nip !== '-' ? userProfile?.nip : '');

  // State Modal Animasi (Keren)
  const [showSuccessModal, setShowSuccessModal] = useState({ isOpen: false, count: 0 });
  const [showTokenModal, setShowTokenModal] = useState({ isOpen: false, required: 0, current: 0 });
  const [showErrorModal, setShowErrorModal] = useState({ isOpen: false, msg: '' });

  useEffect(() => {
    const paymentRef = ref(db, 'settings/payment');
    const unsubscribePayment = onValue(paymentRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val() || {};
        setPaymentSettings(data);
        if (data.costFasdik !== undefined) {
          setFilesPerToken(Number(data.costFasdik) || 5);
        }
      }
    });

    const rulesRef = ref(db, 'settings/menuTokenRules');
    const unsubscribeRules = onValue(rulesRef, (snapshot) => {
      if (snapshot.exists()) {
        setRemoteRules(snapshot.val() || {});
      } else {
        setRemoteRules({});
      }
    });

    return () => {
      unsubscribePayment();
      unsubscribeRules();
    };
  }, []);

  const hitungKebutuhanToken = () => {
    if (selectedFiles.length === 0) return 0;
    const rule = remoteRules?.fasdik;
    if (rule && rule.enabled !== false) {
      const mode = String(rule.mode || '').toLowerCase();
      const cost = Number(rule.cost ?? 1) || 1;
      const unitSize = Math.max(1, Number(rule.unitSize ?? filesPerToken) || 1);
      if (mode === 'per_file' || mode === 'per_unit') {
        return Math.ceil(selectedFiles.length / unitSize) * cost;
      }
      if (mode === 'fixed' || mode === 'per_process') {
        return cost;
      }
    }
    return Math.ceil(selectedFiles.length / Math.max(1, filesPerToken));
  };

  const parseCSV = (csvText) => {
    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;
    for (let i = 0; i < csvText.length; i++) {
      const char = csvText[i];
      if (inQuotes) {
        if (char === '"') {
          if (i + 1 < csvText.length && csvText[i + 1] === '"') {
            currentCell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          currentCell += char;
        }
      } else {
        if (char === '"') {
          inQuotes = true;
        } else if (char === ';') {
          currentRow.push(currentCell);
          currentCell = '';
        } else if (char === '\n' || char === '\r') {
          if (char === '\r' && i + 1 < csvText.length && csvText[i + 1] === '\n') {
            i++;
          }
          currentRow.push(currentCell);
          rows.push(currentRow);
          currentRow = [];
          currentCell = '';
        } else {
          currentCell += char;
        }
      }
    }
    if (currentCell !== '' || currentRow.length > 0) {
      currentRow.push(currentCell);
      rows.push(currentRow);
    }
    return rows;
  };

  const getTahap = (monthName) => {
    if (!monthName) return 1;
    const m = monthName.toUpperCase().trim();
    if (['JANUARI', 'FEBRUARI', 'MARET'].includes(m)) return 1;
    if (['APRIL', 'MEI', 'JUNI'].includes(m)) return 2;
    if (['JULI', 'AGUSTUS', 'SEPTEMBER'].includes(m)) return 3;
    if (['OKTOBER', 'NOVEMBER', 'DESEMBER'].includes(m)) return 4;
    return 1;
  };

  // Helper: Merapikan huruf Bulan TTD (Contoh: "APRIL" menjadi "April")
  const formatBulanRapi = (bulanRaw) => {
    if (!bulanRaw) return '';
    const b = bulanRaw.trim();
    return b.charAt(0).toUpperCase() + b.slice(1).toLowerCase();
  };

  // =========================================================================
  // LOGIKA UTAMA: BLUEPRINT TABEL F4 & PDF KUNCI MATI
  // =========================================================================
  const handleGenerateSubmit = async () => {
    if (selectedFiles.length === 0) {
      setShowErrorModal({
        isOpen: true,
        msg: 'Pilih minimal 1 file CSV Form Fasdik dari e-PKH terlebih dahulu!',
      });
      return;
    }

    const uid = resolveUid(userProfile);
    const superAdmin = isSuperAdmin(userProfile);
    const ownerIdentity = {
      uid,
      nama: userProfile?.nama || 'User',
      role: userProfile?.role || 'user',
      jabatanASN: userProfile?.jabatanASN || '',
      kabupaten: userProfile?.kabupaten || kabupaten || '',
    };

    const requiredToken = hitungKebutuhanToken();
    const sisaToken = parseInt(
      userProfile?.token !== undefined ? userProfile.token : userProfile?.tokens || 0,
      10
    ) || 0;

    // TRIGGER MODAL TOKEN (Jika Tidak Cukup)
    if (!superAdmin && sisaToken < requiredToken) {
      setShowTokenModal({ isOpen: true, required: requiredToken, current: sisaToken });
      return;
    }

    setIsLoading(true);
    let tokenTx = null;
    let tokenConsumed = false;

    try {
      const consumeResult = await consumeMenuTokens({
        uid,
        userProfile,
        ownerIdentity,
        paymentSettings,
        remoteRules,
        menuKey: 'fasdik',
        fileCount: selectedFiles.length,
      });

      if (consumeResult && consumeResult.ok === false) {
        setIsLoading(false);
        setShowTokenModal({
          isOpen: true,
          required: consumeResult.required ?? requiredToken,
          current: consumeResult.current ?? sisaToken,
        });
        return;
      }

      tokenTx = consumeResult;
      tokenConsumed = Boolean(
        consumeResult?.consumed ||
          (Number(consumeResult?.amount || consumeResult?.deducted || 0) > 0)
      );

      let successCount = 0;
      const failedFiles = [];

      const signData = { kabupaten, jabatanSign, namaSign, nipSign };
      const tahunBerjalan = new Date().getFullYear();

      for (let f = 0; f < selectedFiles.length; f++) {
        const file = selectedFiles[f];

        try {
          const text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target.result);
            reader.onerror = (e) => reject(e);
            reader.readAsText(file, 'UTF-8');
          });

          const rows = parseCSV(text);

          let npsnVal = '';
          let schoolVal = '';

          for (let i = 0; i < 5; i++) {
            if (rows[i] && rows[i][0] && String(rows[i][0]).includes('NPSN')) {
              npsnVal = String(rows[i][0]).replace(/NPSN;?:?/g, '').trim();
              if (!npsnVal && rows[i][1]) npsnVal = rows[i][1].replace(/^:/, '').trim();
            }
            if (rows[i] && rows[i][0] && String(rows[i][0]).includes('Nama Sekolah')) {
              schoolVal = String(rows[i][0]).replace(/Nama Sekolah;?:?/g, '').trim();
              if (!schoolVal && rows[i][1]) schoolVal = rows[i][1].replace(/^:/, '').trim();
            }
          }

          let headerRowIndex = -1;
          for (let i = 0; i < Math.min(rows.length, 15); i++) {
            if (
              rows[i].some(
                (cell) =>
                  cell && (cell.includes('NIK PENGURUS') || cell.includes('NAMA PENGURUS'))
              )
            ) {
              headerRowIndex = i;
              break;
            }
          }
          if (headerRowIndex === -1) {
            throw new Error(`Format CSV tidak dikenali pada file ${file.name}`);
          }

          const headerRow = rows[headerRowIndex];
          const trailingIdx = headerRow.findIndex(
            (c) => c && c.trim().toUpperCase() === 'KET'
          );
          if (trailingIdx === -1) {
            throw new Error(`Kolom 'KET' tidak ditemukan pada file ${file.name}`);
          }

          let dataRows = rows.slice(headerRowIndex + 3).filter((r) => {
            if (!r || !r[0]) return false;
            const cleanNo = r[0].replace(/[^0-9]/g, '');
            return cleanNo.length > 0 && !isNaN(parseInt(cleanNo, 10));
          });

          // ====================================================================
          // PENYEMPURNAAN KUNCI MATI 1: PENAMBAHAN KATA "KELAS " DI TINGKAT PENDIDIKAN
          // ====================================================================
          dataRows = dataRows.map((row) => {
            const tingkatPendidikan = String(row[7] || '').toUpperCase().trim();
            if (/^\d+$/.test(tingkatPendidikan.replace(/\s+/g, ''))) {
              row[7] = `KELAS ${tingkatPendidikan.replace(/\s+/g, '')}`;
            } else if (tingkatPendidikan && !tingkatPendidikan.includes('KELAS')) {
              row[7] = `KELAS ${tingkatPendidikan}`;
            }
            return row;
          });

          // ====================================================================
          // PENYEMPURNAAN KUNCI MATI 2 & 3: SORTING TINGKAT PENDIDIKAN LALU NAMA PENDAMPING A-Z
          // ====================================================================
          dataRows.sort((a, b) => {
            const tingkatA = parseInt(String(a[7] || '').replace(/[^0-9]/g, ''), 10) || 999;
            const tingkatB = parseInt(String(b[7] || '').replace(/[^0-9]/g, ''), 10) || 999;

            if (tingkatA !== tingkatB) {
              return tingkatA - tingkatB; // 1. Urutkan Kelas Terkecil ke Terbesar
            }

            const namaPendampingA = String(a[trailingIdx + 1] || '').trim().toUpperCase();
            const namaPendampingB = String(b[trailingIdx + 1] || '').trim().toUpperCase();
            return namaPendampingA.localeCompare(namaPendampingB); // 2. Urutkan Nama Pendamping Abjad A-Z
          });

          // Reset ulang Nomor Urut (NO) setelah di-sorting agar rapi 1, 2, 3...
          dataRows.forEach((row, idx) => {
            row[0] = (idx + 1).toString();
          });
          // ====================================================================

          const monthBlocks = [];
          let currIdx = 8;
          while (currIdx < trailingIdx) {
            const monthName = headerRow[currIdx];
            if (monthName && monthName.trim() !== '') {
              monthBlocks.push({
                name: monthName.trim(),
                start: currIdx,
                end: currIdx + 4,
              });
            }
            currIdx += 5;
          }

          const tahap = monthBlocks.length > 0 ? getTahap(monthBlocks[0].name) : 1;
          const cleanSchoolName = schoolVal.replace(/[^a-zA-Z0-9 -]/g, '').trim();

          // ====================================================================
          // EKSEKUSI EXPORT KE EXCEL
          // ====================================================================
          if (exportFormat === 'excel') {
            const wb = XLSX.utils.book_new();

            monthBlocks.forEach((month) => {
              const sheetData = [];
              // Identitas Sekolah
              sheetData.push(['FORM VERIFIKASI KOMITMEN PENDIDIKAN']);
              sheetData.push([]);
              sheetData.push(['NPSN', ': ' + (npsnVal || '-')]);
              sheetData.push(['Nama Sekolah', ': ' + (schoolVal || 'TIDAK DIKETAHUI')]);
              sheetData.push(['BULAN', ': ' + month.name.toUpperCase()]);
              sheetData.push([]);

              // Header Tabel (Multi-row Setup)
              sheetData.push([
                'NO',
                'NIK PENGURUS',
                'NAMA PENGURUS',
                'NIK SISWA',
                'NISN',
                'NAMA SISWA',
                'BENTUK PENDIDIKAN',
                'TINGKAT PENDIDIKAN',
                `${month.name.toUpperCase()} (Hari Efektif: ........)`,
                '',
                '',
                '',
                '',
                'KET',
                'NAMA PENDAMPING',
              ]);
              sheetData.push([
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                'ALPA',
                'IZIN',
                'SAKIT',
                'JML',
                '%',
                '',
                '',
              ]);

              // Body Data
              const filteredDataRows = dataRows.map((row) => {
                const paddedRow = [...row];
                while (paddedRow.length < headerRow.length) paddedRow.push('');

                return [
                  paddedRow[0] || '',
                  (paddedRow[1] || '').replace(/'/g, '').trim(),
                  (paddedRow[2] || '').toUpperCase().trim(),
                  (paddedRow[3] || '').replace(/'/g, '').trim(),
                  (paddedRow[4] || '').replace(/'/g, '').trim(),
                  (paddedRow[5] || '').toUpperCase().trim(),
                  (paddedRow[6] || '').toUpperCase().trim(),
                  (paddedRow[7] || '').toUpperCase().trim(), // Otomatis merender string "KELAS X"
                  paddedRow[month.start] || '',
                  paddedRow[month.start + 1] || '',
                  paddedRow[month.start + 2] || '',
                  paddedRow[month.start + 3] || '',
                  paddedRow[month.start + 4] || '',
                  (paddedRow[trailingIdx] || '').toUpperCase().trim(),
                  (paddedRow[trailingIdx + 1] || '').toUpperCase().trim(),
                ];
              });

              sheetData.push(...filteredDataRows);

              // Blok Tanda Tangan
              sheetData.push([]);
              sheetData.push([]);
              sheetData.push([
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                `${signData.kabupaten}, ${formatBulanRapi(month.name)} ${tahunBerjalan}`,
              ]);
              sheetData.push(['', '', '', '', '', '', '', '', '', '', '', 'Mengetahui,']);
              if (signData.jabatanSign) {
                sheetData.push([
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  signData.jabatanSign,
                ]);
              }
              sheetData.push([]);
              sheetData.push([]);
              sheetData.push([
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                signData.namaSign || '.............................................',
              ]);
              if (signData.nipSign) {
                sheetData.push([
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  '',
                  `NIP. ${signData.nipSign}`,
                ]);
              }

              const ws = XLSX.utils.aoa_to_sheet(sheetData);

              // Styling Merges Kolom Excel
              ws['!merges'] = [
                { s: { r: 0, c: 0 }, e: { r: 0, c: 14 } },
                { s: { r: 6, c: 0 }, e: { r: 7, c: 0 } },
                { s: { r: 6, c: 1 }, e: { r: 7, c: 1 } },
                { s: { r: 6, c: 2 }, e: { r: 7, c: 2 } },
                { s: { r: 6, c: 3 }, e: { r: 7, c: 3 } },
                { s: { r: 6, c: 4 }, e: { r: 7, c: 4 } },
                { s: { r: 6, c: 5 }, e: { r: 7, c: 5 } },
                { s: { r: 6, c: 6 }, e: { r: 7, c: 6 } },
                { s: { r: 6, c: 7 }, e: { r: 7, c: 7 } },
                { s: { r: 6, c: 8 }, e: { r: 6, c: 12 } },
                { s: { r: 6, c: 13 }, e: { r: 7, c: 13 } },
                { s: { r: 6, c: 14 }, e: { r: 7, c: 14 } },
              ];

              // Menyesuaikan Lebar Kolom
              ws['!cols'] = [
                { wch: 5 },
                { wch: 18 },
                { wch: 35 },
                { wch: 18 },
                { wch: 15 },
                { wch: 35 },
                { wch: 10 },
                { wch: 10 },
                { wch: 6 },
                { wch: 6 },
                { wch: 6 },
                { wch: 6 },
                { wch: 6 },
                { wch: 15 },
                { wch: 30 },
              ];

              const safeMonthName = formatBulanRapi(month.name).substring(0, 31);
              XLSX.utils.book_append_sheet(wb, ws, safeMonthName);
            });

            XLSX.writeFile(
              wb,
              `${cleanSchoolName} - ${tahunBerjalan} - Tahap ${tahap}.xlsx`
            );
            successCount++;
          }
          // ====================================================================
          // EKSEKUSI EXPORT KE PDF (BLUEPRINT KUNCI MATI)
          // ====================================================================
          else if (exportFormat === 'pdf') {
            const doc = new jsPDF({
              orientation: 'l',
              unit: 'mm',
              format: [330.2, 215.9],
            });

            monthBlocks.forEach((month, idx) => {
              if (idx > 0) doc.addPage();

              const filteredDataRows = dataRows.map((row) => {
                const paddedRow = [...row];
                while (paddedRow.length < headerRow.length) paddedRow.push('');

                return [
                  ...paddedRow.slice(0, 8),
                  ...paddedRow.slice(month.start, month.start + 5),
                  ...paddedRow.slice(trailingIdx),
                ];
              });

              doc.setFontSize(14);
              doc.setFont('helvetica', 'bold');
              doc.text('FORM VERIFIKASI KOMITMEN PENDIDIKAN', 330.2 / 2, 16, {
                align: 'center',
              });

              doc.setFontSize(10);
              doc.setFont('helvetica', 'normal');
              doc.text('NPSN', 14, 26);
              doc.text(`: ${npsnVal || '-'}`, 45, 26);
              doc.text('Nama Sekolah', 14, 32);
              doc.text(`: ${schoolVal || 'TIDAK DIKETAHUI'}`, 45, 32);
              doc.text('BULAN', 14, 38);
              doc.text(`: ${month.name.toUpperCase()}`, 45, 38);

              const head = [
                [
                  { content: 'NO', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                  {
                    content: 'NIK PENGURUS',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  {
                    content: 'NAMA PENGURUS',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  {
                    content: 'NIK SISWA',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  { content: 'NISN', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                  {
                    content: 'NAMA SISWA',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  {
                    content: 'BENTUK\nPENDIDIKAN',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  {
                    content: 'TINGKAT\nPENDIDIKAN',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                  {
                    content: `${month.name.toUpperCase()}\nHari Efektif: ............`,
                    colSpan: 5,
                    styles: { halign: 'center' },
                  },
                  { content: 'KET', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
                  {
                    content: 'NAMA PENDAMPING',
                    rowSpan: 2,
                    styles: { halign: 'center', valign: 'middle' },
                  },
                ],
                [
                  { content: 'ALPA', styles: { halign: 'center' } },
                  { content: 'IZIN', styles: { halign: 'center' } },
                  { content: 'SAKIT', styles: { halign: 'center' } },
                  { content: 'JML', styles: { halign: 'center' } },
                  { content: '%', styles: { halign: 'center' } },
                ],
              ];

              const body = filteredDataRows.map((row) => [
                row[0] || '',
                (row[1] || '').replace(/'/g, '').trim(),
                (row[2] || '').toUpperCase().trim(),
                (row[3] || '').replace(/'/g, '').trim(),
                (row[4] || '').replace(/'/g, '').trim(),
                (row[5] || '').toUpperCase().trim(),
                (row[6] || '').toUpperCase().trim(),
                (row[7] || '').toUpperCase().trim(), // Otomatis merender string "KELAS X"
                row[8] || '',
                row[9] || '',
                row[10] || '',
                row[11] || '',
                row[12] || '',
                (row[13] || '').toUpperCase().trim(),
                (row[14] || '').toUpperCase().trim(),
              ]);

              autoTable(doc, {
                startY: 44,
                head: head,
                body: body,
                theme: 'grid',
                styles: {
                  fontSize: 7.5,
                  cellPadding: 1,
                  textColor: [0, 0, 0],
                  lineColor: [0, 0, 0],
                  lineWidth: 0.2,
                  overflow: 'hidden',
                  valign: 'middle',
                },
                headStyles: {
                  fillColor: [230, 230, 230],
                  textColor: [0, 0, 0],
                  fontStyle: 'bold',
                  lineWidth: 0.2,
                  lineColor: [0, 0, 0],
                },
                columnStyles: {
                  0: { cellWidth: 8, halign: 'center' },
                  1: { cellWidth: 29, halign: 'center' },
                  2: { cellWidth: 40 },
                  3: { cellWidth: 29, halign: 'center' },
                  4: { cellWidth: 20, halign: 'center' },
                  5: { cellWidth: 42 },
                  6: { cellWidth: 14, halign: 'center' },
                  7: { cellWidth: 16, halign: 'center' },
                  8: { cellWidth: 8, halign: 'center' },
                  9: { cellWidth: 8, halign: 'center' },
                  10: { cellWidth: 8, halign: 'center' },
                  11: { cellWidth: 8, halign: 'center' },
                  12: { cellWidth: 8, halign: 'center' },
                  13: { cellWidth: 18 },
                  14: { cellWidth: 38 },
                },
                margin: { top: 15, left: 14, right: 14, bottom: 45 },

                willDrawCell: function (data) {
                  if (data.section === 'body' && data.cell.text[0]) {
                    const text = data.cell.text[0];
                    const fontSize = 7.5;
                    doc.setFontSize(fontSize);
                    const textWidth = doc.getTextWidth(text);
                    const availableWidth = data.cell.width - 2;

                    if (textWidth > availableWidth) {
                      const newFontSize = (availableWidth / textWidth) * fontSize;
                      doc.setFontSize(newFontSize);
                    }
                  }
                },
              });

              const finalY = doc.lastAutoTable?.finalY || 44;
              let sigY = finalY + 12;

              if (finalY > 170) {
                doc.addPage();
                sigY = 25;
              }

              const sigCenterX = 286;
              doc.setFontSize(10);
              doc.setFont('helvetica', 'normal');

              const dynamicDateString = `${signData.kabupaten},            ${formatBulanRapi(
                month.name
              )} ${tahunBerjalan}`;
              doc.text(dynamicDateString, sigCenterX, sigY, { align: 'center' });

              doc.text('Mengetahui,', sigCenterX, sigY + 5, { align: 'center' });

              if (signData.jabatanSign) {
                doc.text(signData.jabatanSign, sigCenterX, sigY + 10, { align: 'center' });
              }

              doc.setFont('helvetica', 'bold');
              doc.text(
                signData.namaSign || '.............................................',
                sigCenterX,
                sigY + 30,
                { align: 'center' }
              );

              doc.setFont('helvetica', 'normal');
              if (signData.nipSign) {
                doc.text(`NIP. ${signData.nipSign}`, sigCenterX, sigY + 35, { align: 'center' });
              }
            });

            doc.save(`${cleanSchoolName} - ${tahunBerjalan} - Tahap ${tahap}.pdf`);
            successCount++;
          }
        } catch (error) {
          console.error('Error pada file', file.name, error);
          failedFiles.push(`${file.name}: ${error.message}`);
        }
      }

      if (successCount === 0) {
        throw new Error(
          failedFiles.join(' | ') || 'Semua file CSV gagal diproses.'
        );
      }

      const logRef = ref(db, 'usage_logs');
      await push(logRef, {
        userUid: uid,
        ownerIdentity,
        nama: ownerIdentity.nama,
        menu: `Fasdik ${exportFormat.toUpperCase()} Pro`,
        keterangan: `Memproses ${successCount} CSV menjadi Multi-Page ${exportFormat.toUpperCase()} (TTD Flexible)${
          failedFiles.length > 0 ? ` | Gagal: ${failedFiles.length}` : ''
        }`,
        cost: superAdmin ? 0 : Number(tokenTx?.amount ?? tokenTx?.deducted ?? requiredToken),
        txId: tokenTx?.txId || tokenTx?.ledgerId || null,
        status: 'BERHASIL',
        timestamp: Date.now(),
      });

      if (failedFiles.length > 0) {
        setShowErrorModal({
          isOpen: true,
          msg: `Sebagian file gagal diproses (${successCount} berhasil): ${failedFiles.join(' | ')}`,
        });
      }

      // Munculkan Animasi Pop-up Sukses
      setShowSuccessModal({ isOpen: true, count: successCount });

      setSelectedFiles([]);
      const inputEl = document.getElementById('fasdikInput');
      if (inputEl) inputEl.value = '';
    } catch (error) {
      console.error('Error pada handleGenerateSubmit Fasdik:', error);

      if (tokenConsumed) {
        try {
          await refundMenuTokens({
            uid,
            userProfile,
            ownerIdentity,
            menuKey: 'fasdik',
            fileCount: selectedFiles.length,
            tx: tokenTx,
            reason: error?.message || 'Gagal memproses Fasdik setelah token terpotong',
          });
        } catch (refundErr) {
          console.error('Gagal refund token Fasdik:', refundErr);
        }
      }

      setShowErrorModal({
        isOpen: true,
        msg: `Gagal memproses: ${error?.message || 'Terjadi kesalahan sistem.'}`,
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-10 relative">
      {/* ========================================================= */}
      {/* 1. MODAL ANIMASI - SUKSES (BERHASIL) */}
      {/* ========================================================= */}
      {showSuccessModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-emerald-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(16,185,129,0.2)] transform scale-100 transition-all animate-in fade-in zoom-in duration-300">
            <div className="w-24 h-24 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-6 animate-bounce border border-emerald-400/50">
              <i className="fa-solid fa-check-double text-5xl text-emerald-400"></i>
            </div>
            <h3 className="text-2xl font-black text-white mb-2">SUKSES KILAT!</h3>
            <p className="text-slate-300 text-sm mb-6 leading-relaxed">
              Sistem berhasil memproses{' '}
              <b className="text-emerald-400">{showSuccessModal.count} File CSV</b> menjadi Form{' '}
              {exportFormat.toUpperCase()} siap cetak yang sangat rapi.
            </p>
            <button
              onClick={() => setShowSuccessModal({ isOpen: false, count: 0 })}
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white rounded-xl font-bold shadow-lg shadow-emerald-500/30 transition-all uppercase tracking-wider text-sm"
            >
              <i className="fa-solid fa-thumbs-up mr-2"></i> Mantap, Tutup!
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 2. MODAL ANIMASI - TOKEN KURANG (WARNING) */}
      {/* ========================================================= */}
      {showTokenModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-rose-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(244,63,94,0.2)] transform scale-100 transition-all animate-in fade-in zoom-in duration-300">
            <div className="w-24 h-24 bg-rose-500/20 rounded-full flex items-center justify-center mx-auto mb-6 animate-pulse border border-rose-400/50">
              <i className="fa-solid fa-coins text-5xl text-rose-400"></i>
            </div>
            <h3 className="text-2xl font-black text-white mb-2 uppercase">Token Tidak Cukup!</h3>
            <p className="text-slate-300 text-sm mb-6 leading-relaxed">
              Sistem membutuhkan <b className="text-rose-400 text-lg">{showTokenModal.required} Token</b>{' '}
              untuk mengeksekusi perintah ini, sedangkan saldo Anda tersisa{' '}
              <b className="text-sky-400">{showTokenModal.current} Token</b>.
            </p>
            <button
              onClick={() => setShowTokenModal({ isOpen: false, required: 0, current: 0 })}
              className="w-full py-3 bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-white rounded-xl font-bold shadow-lg shadow-rose-500/30 transition-all uppercase tracking-wider text-sm mb-3"
            >
              <i className="fa-solid fa-xmark mr-2"></i> Saya Mengerti
            </button>
            <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl">
              <p className="text-xs text-rose-300 font-medium">
                <i className="fa-solid fa-arrow-left mr-1"></i> Silakan buka menu <b>Beli Token</b> di
                Sidebar kiri untuk melakukan Top-Up.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 3. MODAL ANIMASI - ERROR SYSTEM */}
      {/* ========================================================= */}
      {showErrorModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-amber-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(245,158,11,0.2)] transform scale-100 transition-all animate-in fade-in zoom-in duration-300">
            <div className="w-20 h-20 bg-amber-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-amber-400/50">
              <i className="fa-solid fa-triangle-exclamation text-4xl text-amber-400"></i>
            </div>
            <h3 className="text-xl font-black text-white mb-2">Peringatan Sistem</h3>
            <p className="text-slate-300 text-sm mb-6 max-h-32 overflow-y-auto custom-scrollbar">
              {showErrorModal.msg}
            </p>
            <button
              onClick={() => setShowErrorModal({ isOpen: false, msg: '' })}
              className="w-full py-3 bg-gradient-to-r from-slate-700 to-slate-600 hover:from-slate-600 hover:to-slate-500 text-white rounded-xl font-bold transition-all uppercase tracking-wider text-sm"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 shadow-2xl">
        <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-6 flex items-center gap-2">
          <i className="fa-solid fa-file-pdf text-rose-400 fa-3d-icon"></i> E-Fasdik Exporter (PDF F4 &
          Excel)
        </h3>

        {/* AREA UPLOAD FILE */}
        <div className="p-5 bg-slate-900/60 rounded-2xl border border-sky-500/30 shadow-inner mb-6 space-y-4">
          <div className="flex justify-between items-start">
            <p className="text-xs text-slate-300 leading-relaxed max-w-xl">
              Upload file CSV e-PKH (Multiple). Sistem otomatis mencetak form PDF ukuran kertas{' '}
              <b>Folio (F4) Landscape</b> atau file <b>Excel (XLSX)</b> lengkap dengan blok Tanda
              Tangan dinamis di bagian bawah. Bulan-bulan akan digabung menjadi Multi-Halaman /
              Multi-Sheet.
            </p>
            <div className="bg-amber-500/10 border border-amber-500/30 px-3 py-2 rounded-xl text-center shrink-0">
              <p className="text-[10px] text-amber-400 font-bold uppercase mb-1">Tarif Token</p>
              <p className="text-sm font-black text-amber-300">{filesPerToken} File = 1 Token</p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center border-2 border-dashed border-sky-500/40 rounded-2xl p-8 bg-slate-900/50 hover:bg-slate-900/80 transition-all cursor-pointer group shadow-inner">
            <input
              type="file"
              multiple
              accept=".csv"
              onChange={(e) => setSelectedFiles(Array.from(e.target.files))}
              className="hidden"
              id="fasdikInput"
            />
            <label
              htmlFor="fasdikInput"
              className="flex flex-col items-center cursor-pointer w-full text-center h-full justify-center"
            >
              <div className="h-14 w-14 rounded-full bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                <i className="fa-solid fa-file-csv text-3xl text-rose-400 fa-3d-icon"></i>
              </div>
              <span className="text-sm font-bold text-slate-200 group-hover:text-rose-300 transition-colors">
                {selectedFiles.length > 0
                  ? `${selectedFiles.length} File CSV Siap Diproses (Biaya: ${hitungKebutuhanToken()} Token)`
                  : 'Klik di sini untuk Upload banyak file .CSV sekaligus'}
              </span>
              <span className="text-[10px] text-slate-400 mt-2 bg-slate-950/50 px-3 py-1 rounded-full border border-slate-800">
                Anda dapat memblok / menyeleksi banyak file CSV secara bersamaan.
              </span>
            </label>
          </div>

          {selectedFiles.length > 0 && (
            <div className="mt-4 p-3 bg-slate-950/50 rounded-xl border border-sky-500/20 max-h-32 overflow-y-auto custom-scrollbar">
              <p className="text-[10px] text-sky-400 font-bold mb-2 uppercase tracking-widest border-b border-slate-800 pb-1">
                Daftar Antrean File:
              </p>
              <ul className="space-y-1.5 text-xs text-slate-300 font-mono">
                {selectedFiles.map((f, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    <i className="fa-solid fa-file-lines text-emerald-400"></i> {f.name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* FORM DINAMIS TANDA TANGAN (SEMUA OPSIONAL KECUALI KABUPATEN) */}
        <div className="p-5 bg-slate-900/40 rounded-2xl border border-amber-500/30 mb-6 space-y-4">
          <h4 className="text-sm font-bold text-amber-300 border-b border-amber-500/20 pb-2 flex items-center gap-2">
            <i className="fa-solid fa-signature text-amber-400"></i> Form Tanda Tangan (Kosongkan jika
            ingin tulis manual)
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Kabupaten / Kota (Otomatis)
              </label>
              <input
                type="text"
                value={kabupaten}
                onChange={(e) => setKabupaten(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl glossy-input"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Jabatan Penandatangan (Opsional)
              </label>
              <input
                type="text"
                value={jabatanSign}
                onChange={(e) => setJabatanSign(e.target.value)}
                placeholder="Contoh: Koordinator Kabupaten Tapin"
                className="w-full p-2.5 text-xs rounded-xl glossy-input"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">
                Nama Lengkap & Gelar (Opsional)
              </label>
              <input
                type="text"
                value={namaSign}
                onChange={(e) => setNamaSign(e.target.value)}
                placeholder="Kosongkan jika ingin tanda tangan + nama manual"
                className="w-full p-2.5 text-xs rounded-xl glossy-input font-bold text-amber-300"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1">
                NIP / Nomor Pegawai (Opsional)
              </label>
              <input
                type="text"
                value={nipSign}
                onChange={(e) => setNipSign(e.target.value)}
                placeholder="Contoh: 1990..."
                className="w-full p-2.5 text-xs rounded-xl glossy-input font-mono"
              />
            </div>
          </div>
        </div>

        {/* PILIHAN EXPORT */}
        <div className="flex flex-col md:flex-row items-center justify-center gap-4 mb-4">
          <label
            className={`w-full md:w-auto flex items-center justify-center gap-2 cursor-pointer px-6 py-3 rounded-xl border transition-all ${
              exportFormat === 'pdf'
                ? 'bg-rose-500/20 border-rose-500 text-rose-300 font-bold shadow-[0_0_15px_rgba(244,63,94,0.3)]'
                : 'bg-slate-900/50 border-slate-700 text-slate-400 hover:bg-slate-800'
            }`}
          >
            <input
              type="radio"
              name="exportFormat"
              value="pdf"
              checked={exportFormat === 'pdf'}
              onChange={() => setExportFormat('pdf')}
              className="hidden"
            />
            <i className="fa-solid fa-file-pdf text-lg"></i> Export to PDF (F4)
          </label>
          <label
            className={`w-full md:w-auto flex items-center justify-center gap-2 cursor-pointer px-6 py-3 rounded-xl border transition-all ${
              exportFormat === 'excel'
                ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300 font-bold shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                : 'bg-slate-900/50 border-slate-700 text-slate-400 hover:bg-slate-800'
            }`}
          >
            <input
              type="radio"
              name="exportFormat"
              value="excel"
              checked={exportFormat === 'excel'}
              onChange={() => setExportFormat('excel')}
              className="hidden"
            />
            <i className="fa-solid fa-file-excel text-lg"></i> Export to EXCEL (XLSX)
          </label>
        </div>

        <button
          onClick={handleGenerateSubmit}
          disabled={selectedFiles.length === 0}
          className={`w-full py-4 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm transition-all flex items-center justify-center gap-2 ${
            exportFormat === 'pdf'
              ? 'btn-3d-blue shadow-[0_10px_20px_rgba(14,165,233,0.2)] hover:shadow-[0_15px_25px_rgba(14,165,233,0.4)]'
              : 'bg-emerald-500 hover:bg-emerald-400 shadow-[0_10px_20px_rgba(16,185,129,0.2)] hover:shadow-[0_15px_25px_rgba(16,185,129,0.4)]'
          } disabled:opacity-40 disabled:grayscale`}
        >
          <i
            className={`fa-solid ${
              exportFormat === 'pdf' ? 'fa-print text-blue-900' : 'fa-download text-emerald-900'
            } mr-1 text-lg`}
          ></i>
          Generate Form {exportFormat.toUpperCase()} + Tanda Tangan (-{hitungKebutuhanToken()}{' '}
          Token)
        </button>
      </div>
    </div>
  );
}