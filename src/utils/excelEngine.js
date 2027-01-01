import * as XLSX from 'xlsx';

/**
 * 1. FUNGSI EXPORT STANDARD (Bawaan Asli)
 */
export const exportJsonToExcel = (data = [], fileName = 'Export_Data', sheetName = 'Sheet1') => {
  try {
    if (!data || !data.length) return alert('Tidak ada data yang dapat diekspor!');
    
    const worksheet = XLSX.utils.json_to_sheet(data);
    const keys = Object.keys(data[0]);
    const wscols = keys.map(key => {
      const maxLength = Math.max(
        key.length,
        ...data.map(row => { const val = row[key]; return val ? val.toString().length : 0; })
      );
      return { wch: maxLength + 2 }; 
    });
    worksheet['!cols'] = wscols; 

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    const safeFileName = fileName.replace(/\.xlsx$/i, '');
    XLSX.writeFile(workbook, `${safeFileName}.xlsx`);
  } catch (error) {
    console.error('Gagal Excel:', error);
    alert('Terjadi kesalahan: ' + error.message);
  }
};

/**
 * 2. FUNGSI EXPORT TEMPLATE KEMENSOS (Baru)
 */
export const generateKemensosExcel = (records, meta, filename = "Absen_Kemensos.xlsx") => {
  try {
    const aoa = [];
    const merges = [];
    
    const blocks = [
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
      [11, 12, 13, 14, 15],
      [16, 17, 18, 19, 20],
      [21, 22, 23, 24, 25],
      [26, 27, 28, 29, 30, 31]
    ];

    let currentRow = 0;

    blocks.forEach((blockDays) => {
      aoa.push(["ABSENSI PPPK - PROGRAM KELUARGA HARAPAN - KEMENTERIAN SOSIAL"]);
      aoa.push([`PROVINSI ${meta.provinsi.toUpperCase()}, KABUPATEN ${meta.kabupaten.toUpperCase()}, KECAMATAN ${meta.kecamatan.toUpperCase()}`]);
      aoa.push([`BULAN ${meta.bulanTahun.toUpperCase()}`]);
      aoa.push([]);
      
      merges.push({ s: {r: currentRow, c: 0}, e: {r: currentRow, c: 17} });
      merges.push({ s: {r: currentRow + 1, c: 0}, e: {r: currentRow + 1, c: 17} });
      merges.push({ s: {r: currentRow + 2, c: 0}, e: {r: currentRow + 2, c: 17} });
      
      currentRow += 4; 

      const header1 = ["NO", "NAMA", "NIP"];
      const header2 = ["", "", ""];
      
      merges.push({ s: {r: currentRow, c: 0}, e: {r: currentRow + 1, c: 0} }); 
      merges.push({ s: {r: currentRow, c: 1}, e: {r: currentRow + 1, c: 1} }); 
      merges.push({ s: {r: currentRow, c: 2}, e: {r: currentRow + 1, c: 2} }); 

      let colIndex = 3;
      blockDays.forEach(day => {
        header1.push(`Tanggal : ${day} ${meta.bulanTahun.replace(/[0-9]/g, '').trim()} ${meta.bulanTahun.replace(/[^0-9]/g, '')}`);
        header1.push(""); header1.push("");
        header2.push("Jam Masuk"); header2.push("Jam Pulang"); header2.push("Paraf");
        merges.push({ s: {r: currentRow, c: colIndex}, e: {r: currentRow, c: colIndex + 2} });
        colIndex += 3;
      });

      aoa.push(header1); aoa.push(header2);
      currentRow += 2;

      records.forEach((rec, idx) => {
        const row = [idx + 1, rec.nama, rec.nip];
        blockDays.forEach(day => {
          const att = rec.attendance[day] || { masuk: "", pulang: "" };
          row.push(att.masuk); row.push(att.pulang); row.push(""); 
        });
        aoa.push(row);
        currentRow += 1;
      });

      aoa.push([]); aoa.push([]);
      currentRow += 2;
    });

    const emptyRow = Array(18).fill("");
    let sig1 = [...emptyRow]; sig1[13] = "Mengetahui,"; aoa.push(sig1);
    let sig2 = [...emptyRow]; sig2[13] = "Pejabat Penandatangan"; aoa.push(sig2);
    aoa.push([]); aoa.push([]); aoa.push([]);
    let sig3 = [...emptyRow]; sig3[13] = meta.pejabatNama; aoa.push(sig3);
    let sig4 = [...emptyRow]; sig4[13] = `NIP. ${meta.pejabatNip}`; aoa.push(sig4);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = merges;
    ws['!cols'] = [
      {wch: 5}, {wch: 28}, {wch: 22}, 
      {wch: 11}, {wch: 11}, {wch: 6}, 
      {wch: 11}, {wch: 11}, {wch: 6}, 
      {wch: 11}, {wch: 11}, {wch: 6}, 
      {wch: 11}, {wch: 11}, {wch: 6}, 
      {wch: 11}, {wch: 11}, {wch: 6}, 
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Absen_Kemensos");
    const safeFileName = filename.replace(/\.xlsx$/i, '');
    XLSX.writeFile(wb, `${safeFileName}.xlsx`);
  } catch (error) {
    console.error('Gagal Kemensos Excel:', error);
    alert('Terjadi kesalahan: ' + error.message);
  }
};