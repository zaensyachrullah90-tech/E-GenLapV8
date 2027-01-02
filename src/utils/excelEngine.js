import * as XLSX from 'xlsx-js-style';

export const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const BORDER_ALL_THIN = {
  top: { style: 'thin', color: { rgb: '000000' } },
  bottom: { style: 'thin', color: { rgb: '000000' } },
  left: { style: 'thin', color: { rgb: '000000' } },
  right: { style: 'thin', color: { rgb: '000000' } }
};

/**
 * 1. FUNGSI EXPORT STANDARD (Wajib dipertahankan untuk absenOcrView.jsx)
 */
export const exportJsonToExcel = (data = [], fileName = 'Export_Data', sheetName = 'Sheet1') => {
  try {
    if (!data || !data.length) {
      alert('Tidak ada data yang dapat diekspor!');
      return;
    }

    const worksheet = XLSX.utils.json_to_sheet(data);
    const keys = Object.keys(data[0]);
    const wscols = keys.map((key) => {
      const maxLength = Math.max(
        key.length,
        ...data.map((row) => {
          const val = row[key];
          return val ? val.toString().length : 0;
        })
      );
      return { wch: maxLength + 4 };
    });
    worksheet['!cols'] = wscols;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    const safeFileName = String(fileName || 'Export_Data').replace(/\.xlsx$/i, '');
    XLSX.writeFile(workbook, `${safeFileName}.xlsx`);
  } catch (error) {
    console.error('Gagal Excel:', error);
    alert('Terjadi kesalahan: ' + error.message);
  }
};

export function extractNameFromFilename(filename = '') {
  return String(filename)
    .replace(/\.(xlsx|xls|csv)$/i, '')
    .replace(/^(import_?absensi|absen|rekap|laporan)[_\-\s]*/i, '')
    .replace(/\(\d+\)/g, '')
    .replace(/[_\-]+/g, ' ')
    .trim();
}

export function getEffectiveWorkdayBlocks(bulanTahun = '') {
  const parts = String(bulanTahun || '').trim().split(/\s+/);
  const monthName = parts[0] || '';
  const yearStr = parts[1] || '';
  const year = parseInt(yearStr, 10) || new Date().getFullYear();
  const monthIndex =
    MONTH_NAMES.indexOf(monthName) !== -1 ? MONTH_NAMES.indexOf(monthName) : new Date().getMonth();

  const firstOfMonth = new Date(year, monthIndex, 1);
  const lastOfMonth = new Date(year, monthIndex + 1, 0);

  // Cari hari Senin pada minggu pertama yang memuat tanggal 1 (jika tgl 1 Sabtu/Minggu, geser ke Senin berikutnya)
  const start = new Date(firstOfMonth);
  const firstDow = start.getDay(); // 0=Minggu, 1=Senin, ..., 6=Sabtu
  if (firstDow === 6) {
    start.setDate(start.getDate() + 2);
  } else if (firstDow === 0) {
    start.setDate(start.getDate() + 1);
  } else {
    start.setDate(start.getDate() - (firstDow - 1));
  }

  // Cari hari Jumat pada minggu terakhir yang memuat hari kerja terakhir bulan berjalan
  const end = new Date(lastOfMonth);
  const lastDow = end.getDay();
  if (lastDow === 6) {
    end.setDate(end.getDate() - 1);
  } else if (lastDow === 0) {
    end.setDate(end.getDate() - 2);
  } else {
    end.setDate(end.getDate() + (5 - lastDow));
  }

  const blocks = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const week = [];
    for (let i = 0; i < 5; i++) {
      const d = new Date(cursor);
      const isOutsideMonth = d.getMonth() !== monthIndex || d.getFullYear() !== year;
      week.push({
        day: d.getDate(),
        monthIndex: d.getMonth(),
        year: d.getFullYear(),
        label: `${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`,
        isOutsideMonth
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    blocks.push(week);
    // Lewati Sabtu & Minggu
    cursor.setDate(cursor.getDate() + 2);
  }

  return blocks;
}

export function parseAttendanceWorkbook(workbook, options = {}) {
  const {
    fileIndex = 0,
    fileName = '',
    fileKey = '',
    fallbackFileName = '',
    replaceBatchMode = true,
    userProfile = {},
    groupedList = [],
    groupIndexByKey = new Map()
  } = options;

  let detectedMonth = null;
  let detectedYear = null;

  const firstSheetName = workbook?.SheetNames?.[0];
  if (!firstSheetName) {
    return { detectedMonth, detectedYear, rowCountInFile: 0 };
  }

  const ws = workbook.Sheets[firstSheetName];
  const rawData = XLSX.utils.sheet_to_json(ws, { raw: false, header: 1 });

  const fileRecordKey = fileKey || `file_${fileIndex}_${String(fileName).toLowerCase()}`;
  let rowCountInFile = 0;

  rawData.forEach((row) => {
    if (!Array.isArray(row) || row.length === 0) return;

    const nip = row[0] !== undefined && row[0] !== null ? String(row[0]).trim() : '';
    const tanggalStr = row[1];
    const kategori = row[2];
    const waktu = row[4];

    if (!tanggalStr || String(tanggalStr).toLowerCase() === 'tanggal') return;
    if (nip.toLowerCase() === 'nip') return;

    const fullDateMatch = String(tanggalStr).match(/(\d{2})\/(\d{2})\/(\d{4})/);
    let day = NaN;

    if (fullDateMatch) {
      day = parseInt(fullDateMatch[1], 10);
      if (detectedMonth === null || detectedYear === null) {
        detectedMonth = parseInt(fullDateMatch[2], 10) - 1;
        detectedYear = parseInt(fullDateMatch[3], 10);
      }
    } else {
      const fallbackMatch = String(tanggalStr).match(/(\d{4})-(\d{2})-(\d{2})/);
      if (fallbackMatch) {
        day = parseInt(fallbackMatch[3], 10);
        if (detectedMonth === null || detectedYear === null) {
          detectedYear = parseInt(fallbackMatch[1], 10);
          detectedMonth = parseInt(fallbackMatch[2], 10) - 1;
        }
      } else {
        day = parseInt(String(tanggalStr).substring(0, 2), 10);
      }
    }

    if (Number.isNaN(day) || day < 1 || day > 31) return;

    const cleanNip = nip && nip !== '-' ? nip : `NON-NIP-${fileIndex + 1}`;
    const groupKey =
      nip && nip !== '-' && !replaceBatchMode
        ? `nip_${cleanNip}`
        : `${fileRecordKey}_${cleanNip}`;

    if (!groupIndexByKey.has(groupKey)) {
      const defaultNama =
        cleanNip === String(userProfile?.nip || '').trim()
          ? userProfile?.nama || ''
          : fallbackFileName || '';
      groupIndexByKey.set(groupKey, groupedList.length);
      groupedList.push({
        _groupKey: groupKey,
        nip: nip || '-',
        nama: defaultNama,
        sourceFile: fileName,
        attendance: {}
      });
    }

    const rec = groupedList[groupIndexByKey.get(groupKey)];
    if (!rec.attendance[day]) rec.attendance[day] = { masuk: '', pulang: '' };

    const cat = String(kategori || '').toLowerCase();
    const jamClean = String(waktu || '').trim().substring(0, 5);
    if (cat.includes('masuk')) rec.attendance[day].masuk = jamClean;
    if (cat.includes('pulang') || cat.includes('keluar')) rec.attendance[day].pulang = jamClean;
    rowCountInFile += 1;
  });

  if (rowCountInFile === 0 && !groupIndexByKey.has(fileRecordKey)) {
    groupedList.push({
      _groupKey: fileRecordKey,
      nip: '-',
      nama: fallbackFileName || '',
      sourceFile: fileName,
      attendance: {}
    });
  }

  return { detectedMonth, detectedYear, rowCountInFile };
}

export function buildKemensosExcelWorkbook({
  blocks = [],
  meta = {},
  parsedRecords = [],
  signatures = {}
}) {
  const aoa = [];
  const merges = [];
  let currentRow = 0;

  const totalCols = 18;

  blocks.forEach((blockDays, blockIdx) => {
    aoa.push([
      {
        v: 'ABSENSI PPPK - PROGRAM KELUARGA HARAPAN - KEMENTERIAN SOSIAL',
        s: { font: { bold: true, sz: 14 }, alignment: { horizontal: 'center', vertical: 'center' } }
      }
    ]);
    aoa.push([
      {
        v: `PROVINSI ${(meta.provinsi || '').toUpperCase()}, KABUPATEN ${(meta.kabupaten || '').toUpperCase()}, KECAMATAN ${(meta.kecamatan || '').toUpperCase()}`,
        s: { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center', vertical: 'center' } }
      }
    ]);
    aoa.push([
      {
        v: `BULAN ${(meta.bulanTahun || '').toUpperCase()} — MINGGU KE-${blockIdx + 1}`,
        s: { font: { bold: true, sz: 12 }, alignment: { horizontal: 'center', vertical: 'center' } }
      }
    ]);
    aoa.push([]);

    merges.push({ s: { r: currentRow, c: 0 }, e: { r: currentRow, c: totalCols - 1 } });
    merges.push({ s: { r: currentRow + 1, c: 0 }, e: { r: currentRow + 1, c: totalCols - 1 } });
    merges.push({ s: { r: currentRow + 2, c: 0 }, e: { r: currentRow + 2, c: totalCols - 1 } });
    currentRow += 4;

    const header1 = [
      { v: 'NO', s: { font: { bold: true, sz: 11 }, alignment: { vertical: 'center', horizontal: 'center' }, border: BORDER_ALL_THIN, fill: { fgColor: { rgb: 'FFF3F4F6' } } } },
      { v: 'NAMA', s: { font: { bold: true, sz: 11 }, alignment: { vertical: 'center', horizontal: 'center' }, border: BORDER_ALL_THIN, fill: { fgColor: { rgb: 'FFF3F4F6' } } } },
      { v: 'NIP', s: { font: { bold: true, sz: 11 }, alignment: { vertical: 'center', horizontal: 'center' }, border: BORDER_ALL_THIN, fill: { fgColor: { rgb: 'FFF3F4F6' } } } }
    ];
    const header2 = [
      { v: '', s: { border: BORDER_ALL_THIN } },
      { v: '', s: { border: BORDER_ALL_THIN } },
      { v: '', s: { border: BORDER_ALL_THIN } }
    ];

    merges.push({ s: { r: currentRow, c: 0 }, e: { r: currentRow + 1, c: 0 } });
    merges.push({ s: { r: currentRow, c: 1 }, e: { r: currentRow + 1, c: 1 } });
    merges.push({ s: { r: currentRow, c: 2 }, e: { r: currentRow + 1, c: 2 } });

    let colIndex = 3;
    blockDays.forEach((dayInfo) => {
      const isOutside = typeof dayInfo === 'object' && dayInfo !== null && dayInfo.isOutsideMonth;
      const dayLabel =
        typeof dayInfo === 'object' && dayInfo !== null
          ? dayInfo.label
          : `${dayInfo} ${meta.bulanTahun}`;

      const headerFill = isOutside
        ? { fgColor: { rgb: 'FFDC2626' } }
        : { fgColor: { rgb: 'FFF3F4F6' } };
      const headerFontColor = isOutside ? { rgb: 'FFFFFFFF' } : { rgb: 'FF000000' };

      header1.push({
        v: `Tanggal : ${dayLabel}`,
        s: {
          font: { bold: true, sz: 11, color: headerFontColor },
          alignment: { horizontal: 'center', vertical: 'center' },
          border: BORDER_ALL_THIN,
          fill: headerFill
        }
      });
      header1.push({ v: '', s: { border: BORDER_ALL_THIN, fill: headerFill } });
      header1.push({ v: '', s: { border: BORDER_ALL_THIN, fill: headerFill } });

      header2.push({
        v: 'Masuk',
        s: {
          font: { bold: true, sz: 10, color: headerFontColor },
          alignment: { horizontal: 'center', vertical: 'center' },
          border: BORDER_ALL_THIN,
          fill: headerFill
        }
      });
      header2.push({
        v: 'Pulang',
        s: {
          font: { bold: true, sz: 10, color: headerFontColor },
          alignment: { horizontal: 'center', vertical: 'center' },
          border: BORDER_ALL_THIN,
          fill: headerFill
        }
      });
      header2.push({
        v: 'Paraf',
        s: {
          font: { bold: true, sz: 10, color: headerFontColor },
          alignment: { horizontal: 'center', vertical: 'center' },
          border: BORDER_ALL_THIN,
          fill: headerFill
        }
      });

      merges.push({ s: { r: currentRow, c: colIndex }, e: { r: currentRow, c: colIndex + 2 } });
      colIndex += 3;
    });

    while (header1.length < totalCols) {
      header1.push({ v: '', s: {} });
      header2.push({ v: '', s: {} });
    }

    aoa.push(header1);
    aoa.push(header2);
    currentRow += 2;

    parsedRecords.forEach((rec, idx) => {
      const parafKey = rec._groupKey || rec.nip;
      const parafImg = signatures.parafPegawai?.[parafKey] || signatures.parafPegawai?.[rec.nip];

      const row = [
        { v: idx + 1, s: { font: { sz: 10 }, alignment: { horizontal: 'center', vertical: 'center' }, border: BORDER_ALL_THIN } },
        { v: rec.nama || '-', s: { font: { bold: true, sz: 10 }, alignment: { vertical: 'center' }, border: BORDER_ALL_THIN } },
        { v: rec.nip || '-', s: { font: { bold: true, sz: 10 }, alignment: { vertical: 'center' }, border: BORDER_ALL_THIN } }
      ];

      blockDays.forEach((dayInfo) => {
        const isOutside = typeof dayInfo === 'object' && dayInfo !== null && dayInfo.isOutsideMonth;
        const dayNum = typeof dayInfo === 'object' && dayInfo !== null ? dayInfo.day : dayInfo;

        if (isOutside) {
          const redEmptyStyle = {
            fill: { fgColor: { rgb: 'FFDC2626' } },
            font: { color: { rgb: 'FFFFFFFF' }, bold: true, sz: 10 },
            alignment: { horizontal: 'center', vertical: 'center' },
            border: BORDER_ALL_THIN
          };
          row.push({ v: '', s: redEmptyStyle });
          row.push({ v: '', s: redEmptyStyle });
          row.push({ v: '', s: redEmptyStyle });
          return;
        }

        const att = rec.attendance?.[dayNum];
        const isMissing = !att || (!att.masuk && !att.pulang);
        const cellStyle = isMissing
          ? { fill: { fgColor: { rgb: 'FFDC2626' } }, font: { color: { rgb: 'FFFFFFFF' }, bold: true, sz: 10 }, alignment: { horizontal: 'center', vertical: 'center' }, border: BORDER_ALL_THIN }
          : { font: { sz: 10 }, alignment: { horizontal: 'center', vertical: 'center' }, border: BORDER_ALL_THIN };

        row.push({ v: att?.masuk || '-', s: cellStyle });
        row.push({ v: att?.pulang || '-', s: cellStyle });
        row.push({ v: !isMissing && parafImg ? '[Paraf]' : '', s: cellStyle });
      });

      while (row.length < totalCols) {
        row.push({ v: '', s: {} });
      }

      aoa.push(row);
      currentRow += 1;
    });

    aoa.push([]);
    aoa.push([]);
    currentRow += 2;
  });

  const emptyRow = Array(totalCols).fill('');
  const sig1 = [...emptyRow]; sig1[13] = 'Mengetahui,'; aoa.push(sig1);
  const sig2 = [...emptyRow]; sig2[13] = meta.pejabatJabatan || 'Pejabat Penandatangan'; aoa.push(sig2);
  aoa.push([]); aoa.push([]); aoa.push([]);
  const sig3 = [...emptyRow]; sig3[13] = meta.pejabatNama || ''; aoa.push(sig3);
  const sig4 = [...emptyRow]; sig4[13] = `NIP. ${meta.pejabatNip || ''}`; aoa.push(sig4);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = merges;
  ws['!pageSetup'] = { paperSize: 14, orientation: 'landscape', scale: 85 };
  ws['!cols'] = [
    { wch: 5 },
    { wch: 28 },
    { wch: 22 },
    ...Array.from({ length: 15 }, () => ({ wch: 9 }))
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Absen_Kemensos');
  return wb;
}

/**
 * 2. FUNGSI EXPORT TEMPLATE KEMENSOS (Kompatibilitas lama)
 */
export const generateKemensosExcel = (records = [], meta = {}, filename = 'Absen_Kemensos.xlsx') => {
  try {
    const blocks = getEffectiveWorkdayBlocks(meta.bulanTahun);
    const wb = buildKemensosExcelWorkbook({
      blocks,
      meta,
      parsedRecords: records,
      signatures: {}
    });
    const safeFileName = String(filename || 'Absen_Kemensos').replace(/\.xlsx$/i, '');
    XLSX.writeFile(wb, `${safeFileName}.xlsx`);
  } catch (error) {
    console.error('Gagal Kemensos Excel:', error);
    alert('Terjadi kesalahan: ' + error.message);
  }
};
