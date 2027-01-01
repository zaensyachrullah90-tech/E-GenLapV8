import React, { useState, useEffect } from 'react';
import { db } from '../../config/firebase';
import { ref, update, push, serverTimestamp, get, onValue } from 'firebase/database';
import * as XLSX from 'xlsx-js-style'; 
import { generateKemensosExcel } from '../../utils/excelEngine'; 

const monthNames = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export default function AbsenExcelView({ userProfile, setIsLoading }) {
  const [parsedRecords, setParsedRecords] = useState([]);
  const [uploadedFileNames, setUploadedFileNames] = useState([]); 
  const [riwayatList, setRiwayatList] = useState([]); // <-- State untuk Tabel Riwayat
  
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
  const isAdmin = String(userProfile?.role).toLowerCase() === 'admin';

  // ========================================================
  // SINKRONISASI HARGA TOKEN & AMBIL RIWAYAT USER
  // ========================================================
  useEffect(() => {
    const fetchAdminTokenSettings = async () => {
      try {
        const settingsRef = ref(db, 'settings/payment');
        const snapshot = await get(settingsRef);
        if (snapshot.exists()) {
          const data = snapshot.val();
          if (data.costAbsenExcel !== undefined) {
            setTokenCostExcel(Number(data.costAbsenExcel));
          }
        }
      } catch (error) {
        console.error("Gagal mengambil pengaturan token admin:", error);
      }
    };
    fetchAdminTokenSettings();

    const today = new Date();
    const currentMonth = monthNames[today.getMonth()];
    const currentYear = today.getFullYear();
    setMeta(prev => ({ ...prev, bulanTahun: `${currentMonth} ${currentYear}` }));

    // Tarik Data Riwayat Khusus User yang Sedang Login
    if (userProfile?.uid) {
      const riwayatRef = ref(db, `riwayat_excel/${userProfile.uid}`);
      const unsubscribe = onValue(riwayatRef, (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val();
          const formatted = Object.keys(data).map(key => ({ id: key, ...data[key] }));
          formatted.sort((a, b) => b.tanggal - a.tanggal); // Urutkan terbaru di atas
          setRiwayatList(formatted);
        }
      });
      return () => unsubscribe();
    }
  }, [userProfile]);

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    // MENYIMPAN NAMA FILE UNTUK DITAMPILKAN DI UI
    setUploadedFileNames(files.map(f => f.name));

    const grouped = {};
    parsedRecords.forEach(rec => {
       grouped[rec.nip] = { ...rec };
    });

    let detectedMonth = null;
    let detectedYear = null;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (evt) => {
          const wb = XLSX.read(evt.target.result, {type: 'binary'});
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rawData = XLSX.utils.sheet_to_json(ws, { raw: false, header: 1 }); 
          
          rawData.forEach(row => {
             let nip = row[0];
             if (nip !== undefined && nip !== null) {
                 nip = String(nip).trim();
             }

             const tanggalStr = row[1];
             const kategori = row[2];
             const waktu = row[4];

             if(!nip || nip.toLowerCase() === "nip" || !tanggalStr) return; 

             const fullDateMatch = String(tanggalStr).match(/(\d{2})\/(\d{2})\/(\d{4})/);
             let day = NaN;

             if (fullDateMatch) {
                 day = parseInt(fullDateMatch[1], 10);
                 if (!detectedMonth || !detectedYear) {
                     detectedMonth = parseInt(fullDateMatch[2], 10) - 1; 
                     detectedYear = parseInt(fullDateMatch[3], 10);
                 }
             } else {
                 const fallbackMatch = String(tanggalStr).match(/(\d{4})-(\d{2})-(\d{2})/);
                 if (fallbackMatch) {
                     day = parseInt(fallbackMatch[3], 10);
                     if (!detectedMonth || !detectedYear) {
                         detectedYear = parseInt(fallbackMatch[1], 10);
                         detectedMonth = parseInt(fallbackMatch[2], 10) - 1;
                     }
                 } else {
                     day = parseInt(String(tanggalStr).substring(0, 2), 10);
                 }
             }

             if(isNaN(day)) return;

             if(!grouped[nip]) {
                const defaultNama = nip === userProfile?.nip ? userProfile?.nama : "";
                grouped[nip] = { nip: nip, nama: defaultNama, attendance: {} };
             }
             if(!grouped[nip].attendance[day]) grouped[nip].attendance[day] = { masuk: "", pulang: "" };

             const cat = String(kategori).toLowerCase();
             if(cat.includes("masuk")) grouped[nip].attendance[day].masuk = String(waktu).substring(0, 5);
             if(cat.includes("pulang") || cat.includes("keluar")) grouped[nip].attendance[day].pulang = String(waktu).substring(0, 5);
          });
          resolve();
        };
        reader.readAsBinaryString(file);
      });
    }
    
    if (detectedMonth !== null && detectedYear !== null) {
        setMeta(prev => ({ 
            ...prev, 
            bulanTahun: `${monthNames[detectedMonth]} ${detectedYear}` 
        }));
    }

    setParsedRecords(Object.values(grouped));
  };

  const handleUpdateName = (idx, newName) => {
    const updated = [...parsedRecords];
    updated[idx].nama = newName;
    setParsedRecords(updated);
  };

  const handleImageUpload = (type, nip = null) => (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
        if (type === 'paraf' && nip) {
            setSignatures(prev => ({ ...prev, parafPegawai: { ...prev.parafPegawai, [nip]: evt.target.result } }));
        } else {
            setSignatures(prev => ({ ...prev, [type]: evt.target.result }));
        }
    };
    reader.readAsDataURL(file);
  };

  const getEffectiveBlocks = () => {
      const [monthName, yearStr] = meta.bulanTahun.split(' ');
      const year = parseInt(yearStr) || new Date().getFullYear();
      const monthIndex = monthNames.indexOf(monthName) !== -1 ? monthNames.indexOf(monthName) : new Date().getMonth();
      
      const effectiveDays = [];
      const date = new Date(year, monthIndex, 1);
      while (date.getMonth() === monthIndex) {
        const dayOfWeek = date.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) effectiveDays.push(date.getDate());
        date.setDate(date.getDate() + 1);
      }

      const blocks = [];
      for (let i = 0; i < effectiveDays.length; i += 5) {
          blocks.push(effectiveDays.slice(i, i + 5));
      }
      return blocks;
  };

  const hasParafText = (rec, day) => {
      const att = rec.attendance[day];
      return att && (att.masuk || att.pulang);
  };

  // ========================================================
  // FUNGSI POTONG TOKEN & LOG (DIEKSEKUSI SETELAH DOWNLOAD)
  // ========================================================
  const recordTransactionAndDeduct = async (jenisEksport, fileName) => {
      try {
          const activeUid = userProfile?.uid || userProfile?.id || userProfile?.userId;
          if (!activeUid) return;

          const historyKey = push(ref(db, 'riwayat_excel')).key; 
          
          if (!isAdmin) {
              // Ambil saldo fresh dari database
              const snap = await get(ref(db, `users/${activeUid}`));
              let freshToken = parseInt(userProfile?.token || userProfile?.tokens || 0);
              if (snap.exists()) {
                  const userData = snap.val();
                  freshToken = parseInt(userData.token !== undefined ? userData.token : (userData.tokens || 0));
              }

              const updates = {};
              const newTokenBalance = Math.max(0, freshToken - tokenCostExcel);
              
              updates[`users/${activeUid}/token`] = newTokenBalance;
              updates[`users/${activeUid}/tokens`] = newTokenBalance;
              
              updates[`riwayat_excel/${activeUid}/${historyKey}`] = {
                  tanggal: serverTimestamp(), 
                  jumlahFile: 1, 
                  tokenTerpotong: tokenCostExcel, 
                  tipe: `Converter Absen (${jenisEksport})`,
                  sisaToken: newTokenBalance,
                  namaFile: fileName,
                  bulan: meta.bulanTahun,
                  status: 'Sukses'
              };
              
              await update(ref(db), updates);
          } else {
              // Admin log tanpa potong token
              await update(ref(db, `riwayat_excel/${activeUid}/${historyKey}`), {
                  tanggal: serverTimestamp(), 
                  jumlahFile: 1, 
                  tokenTerpotong: 0, 
                  tipe: `Converter Absen (${jenisEksport})`,
                  sisaToken: parseInt(userProfile?.token || 0),
                  namaFile: fileName,
                  bulan: meta.bulanTahun,
                  status: 'Sukses (Admin)'
              });
          }

          // Lapor ke Dashboard (usage_logs)
          const logRef = ref(db, 'usage_logs');
          await push(logRef, {
              userUid: activeUid,
              nama: userProfile?.nama || 'User',
              email: userProfile?.email || '',
              menu: 'Converter Absen (PDF/Excel)', 
              keterangan: `Export ${jenisEksport} - Bulan ${meta.bulanTahun}`,
              cost: isAdmin ? 0 : tokenCostExcel,
              status: 'BERHASIL',
              timestamp: Date.now()
          });

      } catch (err) {
          console.error('Error memotong token database: ', err);
      }
  };

  // =======================================================================
  // 1. MESIN EXPORT PDF AUTO-DOWNLOAD
  // =======================================================================
  const handleExportPDF = async () => {
      // CEK SALDO TOKEN DI AWAL (TAPI BELUM DIPOTONG)
      const sisaToken = parseInt(userProfile?.token || userProfile?.tokens || 0);
      if (!isAdmin && sisaToken < tokenCostExcel) {
          alert(`TOKEN TIDAK CUKUP! Membutuhkan ${tokenCostExcel} Token untuk Cetak Laporan PDF. Sisa Token Anda: ${sisaToken}. Silakan Top-Up terlebih dahulu.`);
          return;
      }

      if (setIsLoading) setIsLoading(true);

      try {
          if (typeof window !== 'undefined' && !window.html2pdf) {
              await new Promise((resolve, reject) => {
                  const script = document.createElement('script');
                  script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
                  script.onload = resolve;
                  script.onerror = () => reject(new Error("Gagal memuat sistem pembuat PDF. Pastikan koneksi internet stabil."));
                  document.head.appendChild(script);
              });
          }

          const blocks = getEffectiveBlocks();
          
          let htmlContent = `
            <div id="pdf-container" style="font-family: 'Arial', sans-serif; font-size: 11px; color: #000; background-color: #fff; padding: 10px 15px;">
                <style>
                    .block-container { 
                        page-break-inside: avoid; 
                        width: 100%; 
                        margin-bottom: 25px; 
                    }
                    .header-container { 
                        text-align: center; 
                        margin-bottom: 12px; 
                        font-weight: bold; 
                        line-height: 1.4; 
                        font-size: 13px; 
                    }
                    table { 
                        width: 100%; 
                        border-collapse: collapse; 
                        table-layout: fixed; 
                    }
                    th, td { 
                        border: 1px solid #000; 
                        padding: 5px 3px; 
                        text-align: center; 
                        vertical-align: middle; 
                        overflow: hidden;
                        word-wrap: break-word;
                    }
                    th { 
                        font-size: 11px; 
                        background-color: #f5f5f5; 
                    }
                    .col-no { width: 3%; }
                    .col-nama { width: 17%; }
                    .col-nip { width: 14%; }
                    .col-jam { width: 4.4%; } 
                    
                    .bg-red { background-color: #ff0000 !important; color: #ffffff !important; font-weight: bold; }
                    .text-left { text-align: left !important; padding-left: 8px; }
                    .text-bold { font-weight: bold; }
                    
                    .ttd-container { 
                        width: 100%; 
                        display: flex; 
                        justify-content: flex-end; 
                        margin-top: 30px; 
                        page-break-inside: avoid; 
                    }
                    .ttd-box { 
                        width: 300px; 
                        text-align: center; 
                        font-weight: bold; 
                        position: relative; 
                        font-size: 13px; 
                    }
                    .img-paraf { max-width: 40px; max-height: 40px; display: block; margin: 0 auto; }
                    .img-ttd { max-width: 160px; max-height: 80px; position: relative; z-index: 2; margin-top: 5px; margin-bottom: 5px; }
                    .img-stempel { position: absolute; max-width: 120px; max-height: 120px; left: -25px; top: -10px; opacity: 0.85; z-index: 1; }
                </style>
          `;

          blocks.forEach((blockDays) => {
              const emptyDaysCount = 5 - blockDays.length;

              htmlContent += `
              <div class="block-container">
                  <div class="header-container">
                      <div>ABSENSI PPPK - PROGRAM KELUARGA HARAPAN - KEMENTERIAN SOSIAL</div>
                      <div>PROVINSI ${meta.provinsi.toUpperCase()}, KABUPATEN ${meta.kabupaten.toUpperCase()}, KECAMATAN ${meta.kecamatan.toUpperCase()}</div>
                      <div>BULAN ${meta.bulanTahun.toUpperCase()}</div>
                  </div>
                  
                  <table>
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
                              <th rowspan="2">NO</th>
                              <th rowspan="2">NAMA</th>
                              <th rowspan="2">NIP</th>
              `;
              
              blockDays.forEach(day => {
                  htmlContent += `<th colspan="3">Tanggal: ${day} ${meta.bulanTahun}</th>`;
              });
              
              for (let i = 0; i < emptyDaysCount; i++) {
                  htmlContent += `<th colspan="3" style="border: none !important; background: transparent !important;"></th>`;
              }
              
              htmlContent += `</tr><tr>`;
              
              blockDays.forEach(day => {
                  htmlContent += `<th>Jam<br/>Masuk</th><th>Jam<br/>Pulang</th><th>Paraf</th>`;
              });
              
              for (let i = 0; i < emptyDaysCount; i++) {
                  htmlContent += `<th style="border: none !important; background: transparent !important;"></th><th style="border: none !important; background: transparent !important;"></th><th style="border: none !important; background: transparent !important;"></th>`;
              }
              
              htmlContent += `</tr></thead><tbody>`;

              parsedRecords.forEach((rec, idx) => {
                  htmlContent += `<tr>
                      <td>${idx + 1}</td>
                      <td class="text-left text-bold">${rec.nama}</td>
                      <td class="text-bold">${rec.nip}</td>
                  `;
                  
                  blockDays.forEach(day => {
                      const att = rec.attendance[day];
                      const isMissing = !att || (!att.masuk && !att.pulang);
                      const bgClass = isMissing ? 'bg-red' : '';
                      
                      let parafHtml = "";
                      if (!isMissing) { 
                          if (isAdmin && signatures.parafPegawai[rec.nip]) {
                              parafHtml = `<img src="${signatures.parafPegawai[rec.nip]}" class="img-paraf" alt="paraf"/>`;
                          } else if (hasParafText(rec, day)) {
                             parafHtml = ""; // TELAH DIKOSONGKAN SESUAI INSTRUKSI KUNCI MATI
                          }
                      }

                      htmlContent += `
                          <td class="${bgClass}">${att?.masuk || "-"}</td>
                          <td class="${bgClass}">${att?.pulang || "-"}</td>
                          <td class="${bgClass}">${parafHtml}</td>
                      `;
                  });
                  
                  for (let i = 0; i < emptyDaysCount; i++) {
                      htmlContent += `<td style="border: none !important; background: transparent !important;"></td><td style="border: none !important; background: transparent !important;"></td><td style="border: none !important; background: transparent !important;"></td>`;
                  }
                  
                  htmlContent += `</tr>`;
              });

              htmlContent += `</tbody></table>
              </div>`;
          });

          let stempelImg = (isAdmin && signatures.stempel) ? `<img src="${signatures.stempel}" class="img-stempel"/>` : '';
          let ttdImg = (isAdmin && signatures.ttdPejabat) ? `<img src="${signatures.ttdPejabat}" class="img-ttd"/>` : '<div style="height: 60px;"></div>';

          htmlContent += `
              <div class="ttd-container">
                  <div class="ttd-box">
                      <div>Mengetahui,</div>
                      <div>${meta.pejabatJabatan}</div>
                      <div style="position: relative; display: flex; justify-content: center; align-items: center; min-height: 80px;">
                          ${stempelImg}
                          ${ttdImg}
                      </div>
                      <div style="text-decoration: underline;">${meta.pejabatNama}</div>
                      <div>NIP. ${meta.pejabatNip}</div>
                  </div>
              </div>
            </div>
          `;

          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = htmlContent;

          const pdfFileName = `Absen_Kemensos_${meta.kecamatan.replace(/\s+/g, '_')}_${meta.bulanTahun.replace(/\s+/g, '_')}.pdf`;
          const opt = {
              margin:       10, 
              filename:     pdfFileName,
              image:        { type: 'jpeg', quality: 0.98 },
              html2canvas:  { scale: 2, useCORS: true },
              jsPDF:        { unit: 'mm', format: [330, 215], orientation: 'landscape' },
              pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
          };

          // EKSEKUSI PEMBUATAN PDF
          await window.html2pdf().set(opt).from(tempDiv).save();

          // ========================================================
          // JIKA BERHASIL TER-DOWNLOAD -> BARU POTONG TOKEN & LOG
          // ========================================================
          await recordTransactionAndDeduct('PDF', pdfFileName);
          
          alert(`Sukses Luar Biasa! PDF berhasil di-download.\n${isAdmin ? 0 : tokenCostExcel} Token telah dipotong.`);

      } catch (error) {
          // JIKA GAGAL: LAPORKAN KE DASHBOARD & TOKEN AMAN (TIDAK DIPOTONG)
          try {
              const activeUid = userProfile?.uid || userProfile?.id || 'Unknown';
              const logRef = ref(db, 'usage_logs');
              await push(logRef, {
                userUid: activeUid,
                nama: userProfile?.nama || 'User',
                email: userProfile?.email || '',
                menu: 'Converter Absen (PDF)', 
                keterangan: `Gagal Export PDF. Error: ${error.message.substring(0, 50)}`,
                cost: 0, 
                status: 'GAGAL',
                timestamp: Date.now()
              });
          } catch (e) {}
          console.error("Gagal cetak otomatis PDF:", error);
          alert("Gagal memproses file: " + error.message + "\n\nTenang saja, Token Anda AMAN dan TIDAK dipotong.");
      } finally {
          if (setIsLoading) setIsLoading(false);
      }
  };


  // =======================================================================
  // 2. MESIN EXPORT EXCEL (Dipertahankan di kode sumber demi Kunci Blueprint)
  // =======================================================================
  const handleExportKemensos = async () => {
    const sisaToken = parseInt(userProfile?.token || userProfile?.tokens || 0);
    if (!isAdmin && sisaToken < tokenCostExcel) {
        alert(`TOKEN TIDAK CUKUP! Sisa Token Anda: ${sisaToken}.`);
        return;
    }

    try {
      const blocks = getEffectiveBlocks();
      const aoa = [];
      const merges = [];
      let currentRow = 0;

      const borderAll = {
        top: { style: "thin", color: { rgb: "000000" } },
        bottom: { style: "thin", color: { rgb: "000000" } },
        left: { style: "thin", color: { rgb: "000000" } },
        right: { style: "thin", color: { rgb: "000000" } }
      };

      blocks.forEach((blockDays) => {
        aoa.push([{v: "ABSENSI PPPK - PROGRAM KELUARGA HARAPAN - KEMENTERIAN SOSIAL", s: {font: {bold: true, sz: 12}, alignment: {horizontal: "center", vertical: "center"}}}]);
        aoa.push([{v: `PROVINSI ${meta.provinsi.toUpperCase()}, KABUPATEN ${meta.kabupaten.toUpperCase()}, KECAMATAN ${meta.kecamatan.toUpperCase()}`, s: {font: {bold: true, sz: 11}, alignment: {horizontal: "center", vertical: "center"}}}]);
        aoa.push([{v: `BULAN ${meta.bulanTahun.toUpperCase()}`, s: {font: {bold: true, sz: 11}, alignment: {horizontal: "center", vertical: "center"}}}]);
        aoa.push([]);
        
        merges.push({ s: {r: currentRow, c: 0}, e: {r: currentRow, c: 17} });
        merges.push({ s: {r: currentRow + 1, c: 0}, e: {r: currentRow + 1, c: 17} });
        merges.push({ s: {r: currentRow + 2, c: 0}, e: {r: currentRow + 2, c: 17} });
        
        currentRow += 4; 

        const header1 = [
          {v: "NO", s:{font:{bold:true}, alignment:{vertical:"center", horizontal:"center"}, border: borderAll}}, 
          {v: "NAMA", s:{font:{bold:true}, alignment:{vertical:"center", horizontal:"center"}, border: borderAll}}, 
          {v: "NIP", s:{font:{bold:true}, alignment:{vertical:"center", horizontal:"center"}, border: borderAll}}
        ];
        const header2 = [
          {v: "", s:{border: borderAll}}, 
          {v: "", s:{border: borderAll}}, 
          {v: "", s:{border: borderAll}}
        ];
        
        merges.push({ s: {r: currentRow, c: 0}, e: {r: currentRow + 1, c: 0} }); 
        merges.push({ s: {r: currentRow, c: 1}, e: {r: currentRow + 1, c: 1} }); 
        merges.push({ s: {r: currentRow, c: 2}, e: {r: currentRow + 1, c: 2} }); 

        let colIndex = 3;
        blockDays.forEach(day => {
          header1.push({v: `Tanggal : ${day} ${meta.bulanTahun}`, s:{font:{bold:true}, alignment:{horizontal:"center", vertical:"center"}, border: borderAll}});
          header1.push({v: "", s:{border: borderAll}}); 
          header1.push({v: "", s:{border: borderAll}});
          
          header2.push({v:"Jam Masuk", s:{font:{bold:true}, alignment:{horizontal:"center", vertical:"center"}, border: borderAll}}); 
          header2.push({v:"Jam Pulang", s:{font:{bold:true}, alignment:{horizontal:"center", vertical:"center"}, border: borderAll}}); 
          header2.push({v:"Paraf", s:{font:{bold:true}, alignment:{horizontal:"center", vertical:"center"}, border: borderAll}});
          
          merges.push({ s: {r: currentRow, c: colIndex}, e: {r: currentRow, c: colIndex + 2} });
          colIndex += 3;
        });

        aoa.push(header1); aoa.push(header2);
        currentRow += 2;

        parsedRecords.forEach((rec, idx) => {
          const row = [
            {v: idx + 1, s: {alignment: {horizontal: "center", vertical:"center"}, border: borderAll}}, 
            {v: rec.nama, s: {font: {bold: true}, alignment: {vertical:"center"}, border: borderAll}}, 
            {v: rec.nip, s: {font: {bold: true}, alignment: {vertical:"center"}, border: borderAll}}
          ];
          
          blockDays.forEach(day => {
            const att = rec.attendance[day];
            
            const isMissing = !att || (!att.masuk && !att.pulang);
            const cellStyle = isMissing 
                ? { fill: { fgColor: { rgb: "FFFF0000" } }, font: { color: { rgb: "FFFFFFFF" }, bold: true }, alignment: {horizontal:"center", vertical:"center"}, border: borderAll } 
                : { alignment: {horizontal:"center", vertical:"center"}, border: borderAll };
            
            row.push({ v: att?.masuk || "-", s: cellStyle }); 
            row.push({ v: att?.pulang || "-", s: cellStyle }); 
            
            row.push({ v: (!isMissing && isAdmin && signatures.parafPegawai[rec.nip]) ? "[Ada Paraf Digital]" : "", s: cellStyle }); 
          });
          aoa.push(row);
          currentRow += 1;
        });

        aoa.push([]); aoa.push([]);
        currentRow += 2;
      });

      const emptyRow = Array(18).fill("");
      
      let sig1 = [...emptyRow]; sig1[13] = {v: "Mengetahui,", s:{font:{bold:true}, alignment:{horizontal:"center"}}}; aoa.push(sig1);
      merges.push({ s: {r: currentRow, c: 13}, e: {r: currentRow, c: 17} });
      currentRow++;
      
      let sig2 = [...emptyRow]; sig2[13] = {v: meta.pejabatJabatan, s:{font:{bold:true}, alignment:{horizontal:"center"}}}; aoa.push(sig2);
      merges.push({ s: {r: currentRow, c: 13}, e: {r: currentRow, c: 17} });
      currentRow++;
      
      if (isAdmin && (signatures.ttdPejabat || signatures.stempel)) {
          let stempelRow = [...emptyRow]; stempelRow[13] = {v: "[GAMBAR HANYA BISA MUNCUL DI CETAK PDF]", s:{font:{color:{rgb:"FF0000"}, bold:true, italic:true}, alignment:{horizontal:"center", vertical:"center"}}}; aoa.push(stempelRow);
          aoa.push([]); aoa.push([]);
          merges.push({ s: {r: currentRow, c: 13}, e: {r: currentRow + 2, c: 17} });
          currentRow += 3;
      } else {
          aoa.push([]); aoa.push([]); aoa.push([]);
          currentRow += 3;
      }
      
      let sig3 = [...emptyRow]; sig3[13] = {v: meta.pejabatNama, s:{font:{bold:true, underline:true}, alignment:{horizontal:"center"}}}; aoa.push(sig3);
      merges.push({ s: {r: currentRow, c: 13}, e: {r: currentRow, c: 17} });
      currentRow++;

      let sig4 = [...emptyRow]; sig4[13] = {v: `NIP. ${meta.pejabatNip}`, s:{font:{bold:true}, alignment:{horizontal:"center"}}}; aoa.push(sig4);
      merges.push({ s: {r: currentRow, c: 13}, e: {r: currentRow, c: 17} });
      currentRow++;

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges'] = merges;
      
      ws['!cols'] = [
        {wch: 5}, {wch: 32}, {wch: 22}, 
        {wch: 11}, {wch: 11}, {wch: 9}, 
        {wch: 11}, {wch: 11}, {wch: 9}, 
        {wch: 11}, {wch: 11}, {wch: 9}, 
        {wch: 11}, {wch: 11}, {wch: 9}, 
        {wch: 11}, {wch: 11}, {wch: 9}, 
      ];

      ws['!pageSetup'] = { paperSize: 14, orientation: 'landscape', scale: 85 };

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Absen_Kemensos");
      
      const safeKecamatan = meta.kecamatan.replace(/\s+/g, '_').toUpperCase();
      const safeBulanTahun = meta.bulanTahun.replace(/\s+/g, '_').toUpperCase();
      const excelFileName = `Absen_Kemensos_${safeKecamatan}_${safeBulanTahun}.xlsx`;

      // EKSEKUSI PEMBUATAN EXCEL
      XLSX.writeFile(wb, excelFileName);

      // POTONG TOKEN JIKA BERHASIL TER-DOWNLOAD
      await recordTransactionAndDeduct('EXCEL', excelFileName);

    } catch (error) {
      console.error('Gagal Generate Kemensos Excel:', error);
      alert('Terjadi kesalahan format: ' + error.message + "\n\nToken AMAN dan tidak dipotong.");
    }
  };

  // Helper untuk format tanggal tabel
  const formatTanggalWaktu = (timestamp) => {
    if (!timestamp) return '-';
    const d = new Date(timestamp);
    return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 shadow-2xl">
        <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-6 flex items-center justify-between">
          <span><i className="fa-solid fa-file-pdf"></i> Converter Absensi (Export PDF)</span>
          <span className="text-xs bg-sky-900/50 text-sky-300 px-3 py-1 rounded-full border border-sky-500/30 font-mono">
             Biaya: {tokenCostExcel} Token / Export
          </span>
        </h3>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <div className="space-y-3">
              <label className="block text-xs font-bold text-slate-300">Upload Excel Mentah (Bisa Pilih Banyak File Sekaligus)</label>
              <input type="file" multiple accept=".xlsx, .xls" onChange={handleFileUpload} className="w-full text-xs text-sky-300 bg-slate-900 rounded-xl p-3 border border-sky-500/30" />
              
              {/* INDIKATOR NAMA FILE YANG BERHASIL DIUPLOAD */}
              {uploadedFileNames.length > 0 && (
                <div className="mt-2 p-3 bg-sky-900/30 rounded-xl border border-sky-500/20">
                  <span className="text-[10px] text-sky-400 font-bold block mb-1">
                    <i className="fa-solid fa-check-circle text-emerald-400 mr-1"></i> File Siap Diproses:
                  </span>
                  <ul className="list-disc pl-5 text-[10px] text-sky-200 space-y-1">
                    {uploadedFileNames.map((name, i) => (
                      <li key={i} className="font-mono">{name}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-300">Metadata Wilayah & Waktu</label>
              <div className="flex gap-2">
                <div className="w-1/2 flex flex-col">
                  <span className="text-[10px] text-slate-400 mb-1">Bulan & Tahun</span>
                  <input type="text" value={meta.bulanTahun} onChange={(e)=>setMeta({...meta, bulanTahun: e.target.value})} className="p-2 text-xs rounded-xl glossy-input font-bold text-amber-300" />
                </div>
                <div className="w-1/2 flex flex-col">
                  <span className="text-[10px] text-slate-400 mb-1">Provinsi</span>
                  <input type="text" value={meta.provinsi} onChange={(e)=>setMeta({...meta, provinsi: e.target.value})} className="p-2 text-xs rounded-xl glossy-input" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="w-1/2 flex flex-col">
                  <span className="text-[10px] text-slate-400 mb-1">Kabupaten</span>
                  <input type="text" value={meta.kabupaten} onChange={(e)=>setMeta({...meta, kabupaten: e.target.value})} className="p-2 text-xs rounded-xl glossy-input" />
                </div>
                <div className="w-1/2 flex flex-col">
                  <span className="text-[10px] text-slate-400 mb-1">Kecamatan</span>
                  <input type="text" value={meta.kecamatan} onChange={(e)=>setMeta({...meta, kecamatan: e.target.value})} className="p-2 text-xs rounded-xl glossy-input font-bold" />
                </div>
              </div>
            </div>
            
            <div className="space-y-2 md:col-span-2">
              <label className="block text-xs font-bold text-slate-300">Pejabat Penandatangan</label>
              <div className="grid grid-cols-3 gap-3">
                <div className="flex flex-col">
                   <span className="text-[10px] text-slate-400 mb-1">Jabatan</span>
                   <input type="text" value={meta.pejabatJabatan} onChange={(e)=>setMeta({...meta, pejabatJabatan: e.target.value})} placeholder="Contoh: Ketua TIM PKH" className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-sky-200" />
                </div>
                <div className="flex flex-col">
                   <span className="text-[10px] text-slate-400 mb-1">Nama Pejabat</span>
                   <input type="text" value={meta.pejabatNama} onChange={(e)=>setMeta({...meta, pejabatNama: e.target.value})} placeholder="Nama Pejabat" className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-emerald-300" />
                </div>
                <div className="flex flex-col">
                   <span className="text-[10px] text-slate-400 mb-1">NIP Pejabat</span>
                   <input type="text" value={meta.pejabatNip} onChange={(e)=>setMeta({...meta, pejabatNip: e.target.value})} placeholder="NIP Pejabat" className="w-full p-2 text-xs rounded-xl glossy-input font-mono" />
                </div>
              </div>

              {isAdmin && (
                  <div className="mt-4 p-4 rounded-2xl bg-sky-900/20 border border-sky-500/30">
                     <h4 className="text-xs font-bold text-amber-300 mb-3"><i className="fa-solid fa-crown"></i> Fitur Admin: E-Signature & Stempel (Opsional)</h4>
                     <div className="grid grid-cols-2 gap-4">
                        <div>
                           <label className="block text-[10px] text-slate-300 mb-1">Upload Tanda Tangan Pejabat (PNG Transparan)</label>
                           <input type="file" accept="image/png, image/jpeg" onChange={handleImageUpload('ttdPejabat')} className="w-full text-[10px] text-sky-300 bg-slate-900 rounded-lg p-2 border border-sky-500/30" />
                        </div>
                        <div>
                           <label className="block text-[10px] text-slate-300 mb-1">Upload Stempel Instansi (PNG Transparan)</label>
                           <input type="file" accept="image/png, image/jpeg" onChange={handleImageUpload('stempel')} className="w-full text-[10px] text-sky-300 bg-slate-900 rounded-lg p-2 border border-sky-500/30" />
                        </div>
                     </div>
                  </div>
              )}
            </div>
        </div>

        {parsedRecords.length > 0 && (
          <div className="p-4 rounded-2xl bg-slate-900/50 border border-sky-500/20 mb-6">
            <h4 className="text-sm font-bold text-sky-400 mb-3 flex items-center justify-between">
              <span>Lengkapi Nama Pegawai Berdasarkan NIP</span>
              <span className="text-[10px] bg-sky-500/20 text-sky-300 px-2 py-1 rounded-md">{parsedRecords.length} Pegawai Terdeteksi</span>
            </h4>
            {parsedRecords.map((rec, idx) => (
              <div key={idx} className="flex gap-3 mb-3 items-center flex-wrap md:flex-nowrap">
                <div className="w-full md:w-1/4 p-2 bg-slate-800 rounded-lg text-xs font-mono text-slate-400 text-center">{rec.nip}</div>
                <input type="text" value={rec.nama} onChange={(e) => handleUpdateName(idx, e.target.value)} placeholder="Ketik Nama Pegawai..." className="w-full md:w-2/4 p-2 text-xs rounded-xl glossy-input font-bold" />
                
                {isAdmin && (
                  <div className="w-full md:w-1/4">
                     <label className="block text-[9px] text-slate-400 mb-1">Upload Paraf Digital</label>
                     <input type="file" accept="image/png" onChange={handleImageUpload('paraf', rec.nip)} className="w-full text-[9px] text-sky-300 bg-slate-900 rounded-lg p-1 border border-sky-500/30" />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* HANYA TOMBOL PDF (Tombol Excel telah dihilangkan sepenuhnya dari UI) */}
        <div className="mt-4">
           <button onClick={handleExportPDF} disabled={parsedRecords.length === 0} className="w-full btn-3d-blue py-4 rounded-xl font-black text-slate-950 shadow-xl disabled:opacity-50 uppercase text-xs">
             <i className="fa-solid fa-file-pdf mr-2 text-red-600"></i> Download PDF Otomatis (F4)
           </button>
        </div>
      </div>

      {/* ========================================================= */}
      {/* TABEL RIWAYAT TRANSAKSI GENERATE PDF/EXCEL DI BAWAH       */}
      {/* ========================================================= */}
      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 shadow-2xl">
        <div className="flex justify-between items-center mb-4">
          <div>
            <h4 className="text-md font-bold text-sky-300"><i className="fa-solid fa-clock-rotate-left mr-2"></i> Riwayat Penggunaan Token (Converter Absen)</h4>
            <p className="text-[10px] text-slate-400 font-bold">Catatan histori konversi Absen ke format PDF/Kemensos.</p>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-sky-500/20 max-h-96 custom-scrollbar">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-900/90 text-sky-400 sticky top-0">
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
                       <span className={`px-2 py-1 rounded font-bold text-[10px] ${String(row.status).includes('Sukses') ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-500/20 text-slate-300 border-slate-500/40'} border`}>
                          {row.status || 'Sukses'}
                       </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="6" className="p-6 text-center text-slate-500 font-medium">Belum ada riwayat generate Laporan.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}