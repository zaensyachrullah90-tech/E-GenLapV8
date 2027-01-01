import React, { useState, useEffect } from 'react';
import { db } from '../../config/firebase';
import { ref, onValue, update, push } from 'firebase/database';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx-js-style';
import Tesseract from 'tesseract.js';

export default function AbsenP2K2View({ userProfile, setIsLoading }) {
  const [exportFormat, setExportFormat] = useState('pdf');
  
  const [photosPerToken, setPhotosPerToken] = useState(3); 
  const [selectedImages, setSelectedImages] = useState([]);
  const [imagesBase64, setImagesBase64] = useState([]);

  const [kecamatan, setKecamatan] = useState(''); 
  const [desa, setDesa] = useState(''); 
  const [tanggal, setTanggal] = useState('');
  const [jam, setJam] = useState('');
  const [modul, setModul] = useState('');
  
  const [mengetahui, setMengetahui] = useState('Pendamping Sosial PKH');
  const [namaPendamping, setNamaPendamping] = useState(userProfile?.nama || '');
  const [nip, setNip] = useState(userProfile?.nip !== '-' ? userProfile?.nip : '');

  const [attendees, setAttendees] = useState([]);

  const [ocrProgress, setOcrProgress] = useState({ active: false, text: '', percent: 0 });

  const [showSuccessModal, setShowSuccessModal] = useState({ isOpen: false, msg: '' });
  const [showTokenModal, setShowTokenModal] = useState({ isOpen: false, required: 0, current: 0 });
  const [showErrorModal, setShowErrorModal] = useState({ isOpen: false, msg: '' });

  // =========================================================================
  // STATE BARU: PILIHAN KOLOM CETAK & ORIENTASI KERTAS
  // =========================================================================
  const [printOrientation, setPrintOrientation] = useState('landscape'); 
  const [visibleColumns, setVisibleColumns] = useState({
    no_kk: true,
    nik: true,
    alamat: true,
    rt: true,
    rw: true,
    ket: true 
  });

  useEffect(() => {
    const settingsRef = ref(db, 'settings/payment/costAbsenP2k2');
    const unsubscribe = onValue(settingsRef, (snapshot) => {
      if (snapshot.exists()) {
        setPhotosPerToken(Number(snapshot.val()) || 3);
      }
    });
    return () => unsubscribe();
  }, []);

  const handleImageUpload = (e) => {
    const files = Array.from(e.target.files);
    if (files.length > 0) {
      setSelectedImages(files);
      const base64Promises = files.map(file => {
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (ev) => resolve(ev.target.result);
          reader.onerror = (err) => reject(err);
          reader.readAsDataURL(file);
        });
      });

      Promise.all(base64Promises)
        .then(results => setImagesBase64(results))
        .catch(err => console.error("Gagal convert gambar", err));
    }
  };

  const handleClearImages = () => {
    setSelectedImages([]);
    setImagesBase64([]);
    if(document.getElementById('imageInputAbsen')) {
        document.getElementById('imageInputAbsen').value = '';
    }
  };

  // =========================================================================
  // FASE 1: PROSES OCR SCAN (REVISI NAMA & DESA SUPER AKURAT)
  // =========================================================================
  const handleExtractOCR = async () => {
    if (imagesBase64.length === 0) {
      setShowErrorModal({ isOpen: true, msg: "Silakan upload foto daftar hadir / screenshot terlebih dahulu!" });
      return;
    }

    const requiredOcrToken = Math.ceil(selectedImages.length / photosPerToken);
    const sisaToken = parseInt(userProfile.token !== undefined ? userProfile.token : (userProfile.tokens || 0));
    const isUserAdmin = String(userProfile.role).toLowerCase() === 'admin' || userProfile.jabatanASN === 'ADMIN_SUPER';

    if (!isUserAdmin && sisaToken < requiredOcrToken) {
      setShowTokenModal({ isOpen: true, required: requiredOcrToken, current: sisaToken });
      return;
    }

    setIsLoading(true);
    setOcrProgress({ active: true, text: 'Mempersiapkan Mesin OCR...', percent: 0 });
    
    let allExtracted = [...attendees];
    let newEntriesCount = 0;
    let detectedDesa = desa;
    let isSuccess = false;

    try {
      for (let i = 0; i < imagesBase64.length; i++) {
        setOcrProgress({ 
          active: true, 
          text: `Membaca Teks Gambar ke-${i + 1} dari ${imagesBase64.length}...`, 
          percent: Math.round(((i) / imagesBase64.length) * 100) 
        });

        const result = await Tesseract.recognize(
          imagesBase64[i],
          'ind+eng',
          {
            logger: m => {
              if (m.status === 'recognizing text') {
                const subPct = Math.round(m.progress * 100);
                setOcrProgress(prev => ({ ...prev, text: `Proses Scan Gambar ${i + 1}: ${subPct}%` }));
              }
            }
          }
        );

        const rawText = result.data.text || '';
        const lines = rawText.split('\n');

        lines.forEach(line => {
          const cleanLine = line.replace(/\s+/g, ' ').trim();
          
          // Cari angka 14-16 digit sebagai identifikasi NIK/KK agar lebih toleran pada OCR
          const nikMatches = cleanLine.match(/\b\d{14,16}\b/g);

          if (nikMatches && nikMatches.length >= 1) {
            const no_kk = nikMatches.length >= 2 ? nikMatches[0] : nikMatches[0];
            const nik = nikMatches.length >= 2 ? nikMatches[1] : nikMatches[0]; 

            // Ekstrak Nama: Ambil teks sebelum NIK, lalu buang nomor urut di awal baris
            let namePart = cleanLine.substring(0, cleanLine.indexOf(no_kk)).trim();
            namePart = namePart.replace(/^\d+\s*/, ''); // Buang angka indeks awal
            const nama = namePart.replace(/[^a-zA-Z\s\.\,\']/g, '').trim().toUpperCase();

            if (!nama || nama.includes('ROWS PER PAGE') || nama === 'NAMA' || nama.includes('KEMAMPUAN')) return;
            if (allExtracted.some(kpm => kpm.nik === nik && kpm.nama === nama)) return; 

            // Ekstrak Alamat & RT/RW: Ambil teks setelah NIK
            let sisaTeks = cleanLine.substring(cleanLine.indexOf(nik) + nik.length).trim();
            sisaTeks = sisaTeks.replace(/[^a-zA-Z0-9\s\.\-\/]+$/, '').trim(); 

            let rt = '';
            let rw = '';
            
            // Regex diperkuat untuk mendeteksi strip "-" sebagai isian RT/RW
            const rtRwMatch = sisaTeks.match(/(?:\s+(\d{1,3}|-))?(?:\s+(\d{1,3}|-))$/);
            if (rtRwMatch) {
               if (rtRwMatch[1] && rtRwMatch[2]) {
                   rt = rtRwMatch[1]; rw = rtRwMatch[2];
               } else if (rtRwMatch[2]) {
                   rt = rtRwMatch[2]; rw = ''; 
               } else if (rtRwMatch[1]) {
                   rt = rtRwMatch[1]; rw = '';
               }
               sisaTeks = sisaTeks.substring(0, rtRwMatch.index).trim(); 
            }

            let alamat = sisaTeks;
            
            // Auto-Fill Desa: Pisahkan kata pertama jika itu Desa
            const alamatTokens = alamat.split(/\s+/);
            if (alamatTokens.length > 1) {
                const firstWord = alamatTokens[0].toUpperCase();
                if (!["JL", "JLN", "JALAN", "GG", "GANG", "BLOK", "KOMP", "RT", "RW"].some(prefix => firstWord.startsWith(prefix))) {
                    if (!detectedDesa) detectedDesa = firstWord.replace(/[^A-Z]/g, '');
                    alamat = alamat.substring(firstWord.length).trim(); 
                }
            }

            allExtracted.push({
                nama: nama,
                no_kk: no_kk,
                nik: nik,
                alamat: alamat.toUpperCase() || '-',
                rt: rt || '-',
                rw: rw || '-'
            });
            newEntriesCount++;
          }
        });
      }

      allExtracted.sort((a, b) => {
        const rtA = parseInt(a.rt.replace(/\D/g, '')) || 999; 
        const rtB = parseInt(b.rt.replace(/\D/g, '')) || 999;
        if (rtA !== rtB) return rtA - rtB;
        return a.nama.localeCompare(b.nama);
      });

      // AUTO-FILL INPUT DESA
      if (detectedDesa && !desa) setDesa(detectedDesa);
      setAttendees(allExtracted);
      isSuccess = true; 

      setShowSuccessModal({ 
        isOpen: true, 
        msg: `Sukses Scan OCR! Mendapatkan ${newEntriesCount} data KPM dengan presisi tinggi. (Baris duplikat otomatis dibuang).` 
      });

    } catch (err) {
      console.error("Gagal OCR:", err);
      setShowErrorModal({ isOpen: true, msg: "Gagal membaca teks dari gambar: " + err.message });
    } finally {
      if (isSuccess && !isUserAdmin) {
          const userRef = ref(db, `users/${userProfile.uid}`);
          await update(userRef, {
            token: Math.max(0, sisaToken - requiredOcrToken),
            tokens: Math.max(0, sisaToken - requiredOcrToken)
          });
      }
      setIsLoading(false);
      setOcrProgress({ active: false, text: '', percent: 0 });
    }
  };

  // =========================================================================
  // FASE 2: EXPORT PDF/EXCEL (KUNCI MATI TTD 1 HALAMAN & KET KANAN)
  // =========================================================================
  const handleExport = async () => {
    if (attendees.length === 0) {
      setShowErrorModal({ isOpen: true, msg: "Tabel peserta masih kosong! Silakan scan foto atau tambah manual." });
      return;
    }

    const exportTokenCost = 1; 
    const sisaToken = parseInt(userProfile.token !== undefined ? userProfile.token : (userProfile.tokens || 0));
    const isUserAdmin = String(userProfile.role).toLowerCase() === 'admin' || userProfile.jabatanASN === 'ADMIN_SUPER';

    if (!isUserAdmin && sisaToken < exportTokenCost) {
      setShowTokenModal({ isOpen: true, required: exportTokenCost, current: sisaToken });
      return;
    }

    setIsLoading(true);
    let isSuccess = false;
    const judulLaporan = `Absen P2K2 - ${desa || 'Desa'} - ${tanggal || 'Tgl'}`;

    let activeCols = ['NO', 'NAMA'];
    if (visibleColumns.no_kk) activeCols.push('NO KK');
    if (visibleColumns.nik) activeCols.push('NIK');
    if (visibleColumns.alamat) activeCols.push('ALAMAT');
    if (visibleColumns.rt) activeCols.push('RT');
    if (visibleColumns.rw) activeCols.push('RW');
    activeCols.push('TTD'); 
    if (visibleColumns.ket) activeCols.push('KET'); // KET di ujung kanan

    try {
      if (exportFormat === 'pdf') {
        const paperFormat = printOrientation === 'landscape' ? [330.2, 215.9] : [215.9, 330.2]; // Folio F4
        const orientationStr = printOrientation === 'landscape' ? 'l' : 'p';
        const doc = new jsPDF({ orientation: orientationStr, unit: 'mm', format: paperFormat });
        
        const pageWidth = doc.internal.pageSize.getWidth();

        doc.setFontSize(14);
        doc.setFont("helvetica", "bold");
        doc.text("ABSENSI PERTEMUAN PENINGKATAN KEMAMPUAN KELUARGA (P2K2)", pageWidth / 2, 20, { align: "center" });

        doc.setFontSize(11);
        doc.setFont("helvetica", "normal");
        doc.text("Kecamatan", 14, 32);        doc.text(`: ${kecamatan.toUpperCase()}`, 50, 32);
        doc.text("Desa / Kelurahan", 14, 38); doc.text(`: ${desa.toUpperCase()}`, 50, 38);
        doc.text("Tanggal", 14, 44);          doc.text(`: ${tanggal}`, 50, 44);
        doc.text("Jam", 14, 50);              doc.text(`: ${jam}`, 50, 50);
        doc.text("Modul", 14, 56);            doc.text(`: ${modul}`, 50, 56);

        const head = [activeCols.map(c => ({ content: c, styles: { halign: 'center' } }))];

        const body = attendees.map((item, idx) => {
            let row = [];
            row.push(idx + 1);
            row.push((item.nama || '').toUpperCase());
            if (visibleColumns.no_kk) row.push(item.no_kk || '');
            if (visibleColumns.nik) row.push(item.nik || '');
            if (visibleColumns.alamat) row.push((item.alamat || '').toUpperCase());
            if (visibleColumns.rt) row.push(item.rt || '');
            if (visibleColumns.rw) row.push(item.rw || '');
            row.push(''); 
            if (visibleColumns.ket) row.push(''); 
            return row;
        });

        let colStyles = {};
        activeCols.forEach((colName, index) => {
            if (colName === 'NO') colStyles[index] = { cellWidth: printOrientation === 'portrait' ? 8 : 10, halign: 'center' };
            else if (colName === 'NAMA') colStyles[index] = { minCellWidth: printOrientation === 'portrait' ? 30 : 45 };
            else if (colName === 'NO KK' || colName === 'NIK') colStyles[index] = { cellWidth: printOrientation === 'portrait' ? 30 : 40, halign: 'center' };
            else if (colName === 'ALAMAT') colStyles[index] = { minCellWidth: printOrientation === 'portrait' ? 25 : 35 }; 
            else if (colName === 'RT' || colName === 'RW') colStyles[index] = { cellWidth: 9, halign: 'center' };
            else if (colName === 'TTD') colStyles[index] = { cellWidth: printOrientation === 'portrait' ? 30 : 45 }; 
            else if (colName === 'KET') colStyles[index] = { cellWidth: printOrientation === 'portrait' ? 15 : 25 }; 
        });

        autoTable(doc, {
          startY: 62,
          head: head,
          body: body,
          theme: 'grid',
          // KUNCI MATI TTD TERIKUT (MAGNET): Margin bottom dikunci di 40mm. Tabel akan mengecil dan terpotong otomatis sebelum menabrak TTD.
          margin: { top: 60, right: 10, bottom: 40, left: 10 },
          styles: { 
              fontSize: printOrientation === 'portrait' ? 8 : 9, // Diperkecil agar rapi & muat banyak
              textColor: [0, 0, 0], 
              lineColor: [0, 0, 0], 
              lineWidth: 0.2, 
              minCellHeight: 8, // Baris dirapatkan (ditekan) agar maksimal muat 1 halaman
              valign: 'middle', 
              overflow: 'linebreak', 
              cellPadding: 1 // Padding diperkecil
          },
          headStyles: { fillColor: [230, 230, 230], fontStyle: 'bold', halign: 'center' },
          columnStyles: colStyles,
          willDrawCell: function (data) {
            const colName = activeCols[data.column.index];
            if (data.section === 'body' && data.cell.text[0] && ['NAMA', 'NO KK', 'NIK'].includes(colName)) {
                const text = data.cell.text[0];
                let fontSize = printOrientation === 'portrait' ? 8 : 9;
                doc.setFontSize(fontSize);
                let textWidth = doc.getTextWidth(text);
                let availableWidth = data.cell.width - 2; 
                
                if (textWidth > availableWidth) {
                    let newFontSize = (availableWidth / textWidth) * fontSize;
                    doc.setFontSize(Math.max(newFontSize, 5.5)); 
                }
            }
          },
          didDrawCell: function (data) {
            if (data.section === 'body' && activeCols[data.column.index] === 'TTD') {
              doc.setFontSize(8);
              doc.setTextColor(100);
              const alignOption = data.row.index % 2 === 0 ? 'left' : 'center';
              const xPos = alignOption === 'left' ? data.cell.x + 2 : data.cell.x + (data.cell.width / 2);
              doc.text(`${data.row.index + 1}.`, xPos, data.cell.y + 3.5);
              doc.setTextColor(0); 
            }
          }
        });

        // TTD otomatis tertarik ke atas dan dipastikan berdampingan dengan tabel halaman terakhir!
        const finalY = doc.lastAutoTable.finalY + 8;
        const sigCenterX = pageWidth - 45; 
        
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.text(`Mengetahui,`, sigCenterX, finalY, { align: "center" });
        doc.text(`${mengetahui}`, sigCenterX, finalY + 5, { align: "center" });
        doc.setFont("helvetica", "bold");
        doc.text(`${namaPendamping || '.............................................'}`, sigCenterX, finalY + 25, { align: "center" });
        doc.setFont("helvetica", "normal");
        if (nip) doc.text(`NIP. ${nip}`, sigCenterX, finalY + 30, { align: "center" });

        doc.save(`${judulLaporan}.pdf`);
        isSuccess = true;

      } else if (exportFormat === 'excel') {
        const wb = XLSX.utils.book_new();
        const sheetData = [];
        
        const headerStyle = {
          font: { bold: true }, alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: { top: { style: "thin", color: {auto: 1} }, bottom: { style: "thin", color: {auto: 1} }, left: { style: "thin", color: {auto: 1} }, right: { style: "thin", color: {auto: 1} } },
          fill: { fgColor: { rgb: "E6E6E6" } }
        };
        const bodyStyle = { 
          border: { top: { style: "thin", color: {auto: 1} }, bottom: { style: "thin", color: {auto: 1} }, left: { style: "thin", color: {auto: 1} }, right: { style: "thin", color: {auto: 1} } }, 
          alignment: { vertical: "center", wrapText: true } 
        };
        const centerStyle = { ...bodyStyle, alignment: { horizontal: "center", vertical: "center", wrapText: true } };

        const titleRow = Array(activeCols.length).fill("");
        titleRow[0] = { v: "ABSENSI PERTEMUAN PENINGKATAN KEMAMPUAN KELUARGA (P2K2)", s: { font: { bold: true, sz: 14 }, alignment: { horizontal: "center" } } };
        sheetData.push(titleRow);
        sheetData.push(Array(activeCols.length).fill(""));
        
        const createInfoRow = (label, val) => {
            const r = Array(activeCols.length).fill("");
            r[0] = {v: label, s:{font:{bold:true}}};
            r[1] = {v: ": " + val};
            return r;
        };
        sheetData.push(createInfoRow("Kecamatan", kecamatan.toUpperCase()));
        sheetData.push(createInfoRow("Desa / Kelurahan", desa.toUpperCase()));
        sheetData.push(createInfoRow("Tanggal", tanggal));
        sheetData.push(createInfoRow("Jam", jam));
        sheetData.push(createInfoRow("Modul", modul));
        sheetData.push(Array(activeCols.length).fill(""));
        
        sheetData.push(activeCols.map(c => ({ v: c, s: headerStyle })));
        
        attendees.forEach((item, idx) => {
          let row = [];
          row.push({ v: idx + 1, s: centerStyle });
          row.push({ v: (item.nama || '').toUpperCase(), s: bodyStyle });
          if (visibleColumns.no_kk) row.push({ v: item.no_kk || '', s: centerStyle });
          if (visibleColumns.nik) row.push({ v: item.nik || '', s: centerStyle });
          if (visibleColumns.alamat) row.push({ v: (item.alamat || '').toUpperCase(), s: bodyStyle });
          if (visibleColumns.rt) row.push({ v: item.rt || '', s: centerStyle });
          if (visibleColumns.rw) row.push({ v: item.rw || '', s: centerStyle });
          
          row.push({ v: `${idx + 1}.`, s: { ...bodyStyle, alignment: { vertical: "top", horizontal: idx % 2 === 0 ? "left" : "center" }, font: { color: { rgb: "888888" }, sz: 9 } } });
          if (visibleColumns.ket) row.push({ v: '', s: bodyStyle }); 
          
          sheetData.push(row);
        });

        const endRow = sheetData.length;
        const sigStyle = { alignment: { horizontal: "center", vertical: "center" } };
        const sigStyleBold = { font: { bold: true }, alignment: { horizontal: "center", vertical: "center" } };

        const lastColIdx = activeCols.length - 1;
        const sigColStart = Math.max(0, lastColIdx - (visibleColumns.ket ? 2 : 1));

        const createSigRow = (val, style) => {
            const r = Array(activeCols.length).fill("");
            r[sigColStart] = { v: val, s: style };
            return r;
        };

        sheetData.push(createSigRow("Mengetahui,", sigStyle));
        sheetData.push(createSigRow(mengetahui, sigStyle));
        sheetData.push(Array(activeCols.length).fill(""));
        sheetData.push(Array(activeCols.length).fill(""));
        sheetData.push(Array(activeCols.length).fill(""));
        sheetData.push(createSigRow(namaPendamping || ".............................................", sigStyleBold));
        if (nip) sheetData.push(createSigRow(`NIP. ${nip}`, sigStyle));

        const ws = XLSX.utils.aoa_to_sheet(sheetData);
        
        ws['!merges'] = [ 
            { s: {r: 0, c: 0}, e: {r: 0, c: lastColIdx} }, 
            { s: {r: endRow, c: sigColStart}, e: {r: endRow, c: lastColIdx} }, 
            { s: {r: endRow + 1, c: sigColStart}, e: {r: endRow + 1, c: lastColIdx} }, 
            { s: {r: endRow + 5, c: sigColStart}, e: {r: endRow + 5, c: lastColIdx} } 
        ];
        if (nip) ws['!merges'].push({ s: {r: endRow + 6, c: sigColStart}, e: {r: endRow + 6, c: lastColIdx} });
        
        let wsCols = [];
        activeCols.forEach(colName => {
            if (colName === 'NO') wsCols.push({ wpx: 40 });
            else if (colName === 'NAMA') wsCols.push({ wpx: 180 });
            else if (colName === 'NO KK' || colName === 'NIK') wsCols.push({ wpx: 140 });
            else if (colName === 'ALAMAT') wsCols.push({ wpx: 240 });
            else if (colName === 'RT' || colName === 'RW') wsCols.push({ wpx: 40 });
            else if (colName === 'TTD') wsCols.push({ wpx: 140 }); 
            else if (colName === 'KET') wsCols.push({ wpx: 60 }); 
        });
        ws['!cols'] = wsCols;

        XLSX.utils.book_append_sheet(wb, ws, "Absen P2K2");
        XLSX.writeFile(wb, `${judulLaporan}.xlsx`);
        isSuccess = true;
      }

      if (isSuccess) {
        if (!isUserAdmin) {
          const userRef = ref(db, `users/${userProfile.uid}`);
          await update(userRef, {
            token: Math.max(0, sisaToken - exportTokenCost),
            tokens: Math.max(0, sisaToken - exportTokenCost)
          });
        }
        
        const logRef = ref(db, 'usage_logs');
        await push(logRef, {
          userUid: userProfile.uid,
          nama: userProfile.nama || 'User',
          menu: `Absen P2K2 to ${exportFormat.toUpperCase()}`,
          keterangan: `Cetak ${exportFormat.toUpperCase()} (${printOrientation}) - ${attendees.length} KPM (Desa ${desa})`,
          cost: isUserAdmin ? 0 : exportTokenCost,
          status: 'BERHASIL',
          timestamp: Date.now()
        });

        setAttendees([]);
        handleClearImages(); 

        setShowSuccessModal({ isOpen: true, msg: `Cetak file ${exportFormat.toUpperCase()} ukuran ${printOrientation} Sukses! Data form telah di-reset bersih. (Potong ${exportTokenCost} Token)` });
      }

    } catch (error) {
      console.error("Gagal Export:", error);
      setShowErrorModal({ isOpen: true, msg: `Gagal membuat file: ${error.message}` });
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddRow = () => {
    setAttendees([...attendees, { nama: '', no_kk: '', nik: '', alamat: '', rt: '', rw: '' }]);
  };
  
  const handleRemoveRow = (idx) => {
    setAttendees(attendees.filter((_, i) => i !== idx));
  };
  
  const handleRowChange = (idx, field, val) => {
    const updated = [...attendees];
    updated[idx][field] = val;
    setAttendees(updated);
  };

  const handleSortManual = () => {
    const sorted = [...attendees].sort((a, b) => {
        const rtA = parseInt(a.rt.replace(/\D/g, '')) || 999; 
        const rtB = parseInt(b.rt.replace(/\D/g, '')) || 999;
        if (rtA !== rtB) return rtA - rtB;
        return (a.nama || '').localeCompare(b.nama || '');
    });
    setAttendees(sorted);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10 relative">
      
      {showSuccessModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-emerald-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(16,185,129,0.2)] animate-in fade-in zoom-in duration-300">
                <div className="w-24 h-24 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-6 border border-emerald-400/50 animate-bounce">
                    <i className="fa-solid fa-check-double text-5xl text-emerald-400"></i>
                </div>
                <h3 className="text-2xl font-black text-white mb-2">SUKSES!</h3>
                <p className="text-slate-300 text-sm mb-6 leading-relaxed">{showSuccessModal.msg}</p>
                <button onClick={() => setShowSuccessModal({ isOpen: false, msg: '' })} className="w-full py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 text-white rounded-xl font-bold uppercase tracking-wider text-sm">
                    Tutup
                </button>
            </div>
        </div>
      )}

      {showTokenModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-rose-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(244,63,94,0.2)]">
                <div className="w-24 h-24 bg-rose-500/20 rounded-full flex items-center justify-center mx-auto mb-6 border border-rose-400/50 animate-pulse">
                    <i className="fa-solid fa-coins text-5xl text-rose-400"></i>
                </div>
                <h3 className="text-2xl font-black text-white mb-2 uppercase">Token Tidak Cukup!</h3>
                <p className="text-slate-300 text-sm mb-6 leading-relaxed">
                    Sistem membutuhkan <b className="text-rose-400 text-lg">{showTokenModal.required} Token</b>, saldo Anda tersisa <b className="text-sky-400">{showTokenModal.current} Token</b>.
                </p>
                <button onClick={() => setShowTokenModal({ isOpen: false, required: 0, current: 0 })} className="w-full py-3 bg-gradient-to-r from-rose-600 to-rose-500 text-white rounded-xl font-bold uppercase tracking-wider text-sm mb-3">
                    Saya Mengerti
                </button>
            </div>
        </div>
      )}

      {showErrorModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-amber-500/50 rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_40px_rgba(245,158,11,0.2)]">
                <div className="w-20 h-20 bg-amber-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-amber-400/50">
                    <i className="fa-solid fa-triangle-exclamation text-4xl text-amber-400"></i>
                </div>
                <h3 className="text-xl font-black text-white mb-2">Peringatan Sistem</h3>
                <p className="text-slate-300 text-sm mb-6">{showErrorModal.msg}</p>
                <button onClick={() => setShowErrorModal({ isOpen: false, msg: '' })} className="w-full py-3 bg-slate-700 hover:bg-slate-600 text-white rounded-xl font-bold uppercase tracking-wider text-sm">
                    Tutup
                </button>
            </div>
        </div>
      )}

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 shadow-2xl">
        <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-6 flex items-center gap-2">
            <i className="fa-solid fa-file-scan text-rose-400 fa-3d-icon"></i> Auto-Generate Absen P2K2 (Lokal)
        </h3>
        
        <div className="p-5 bg-slate-900/60 rounded-2xl border border-indigo-500/30 shadow-inner mb-6 space-y-4">
            <div className="flex justify-between items-start">
                <p className="text-xs text-slate-300 leading-relaxed max-w-xl">
                    Upload SS tabel e-PKH. Sistem otomatis mengambil struktur baris, menyortir RT & A-Z, dan membuang duplikat secara instan.
                </p>
                <div className="bg-indigo-500/10 border border-indigo-500/30 px-3 py-2 rounded-xl text-center shrink-0">
                    <p className="text-[10px] text-indigo-400 font-bold uppercase mb-1">Tarif Token</p>
                    <p className="text-sm font-black text-indigo-300">Scan: {photosPerToken} Foto = 1</p>
                    <p className="text-sm font-black text-emerald-300">Cetak: 1 File = 1</p>
                </div>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col items-center justify-center border-2 border-dashed border-indigo-500/40 rounded-2xl p-6 bg-slate-900/50 hover:bg-slate-900/80 transition-all cursor-pointer group">
                  <input type="file" multiple accept="image/*" onChange={handleImageUpload} className="hidden" id="imageInputAbsen" />
                  <label htmlFor="imageInputAbsen" className="flex flex-col items-center cursor-pointer w-full text-center h-full justify-center">
                      <div className="h-12 w-12 rounded-full bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
                          <i className="fa-solid fa-images text-2xl text-indigo-400"></i>
                      </div>
                      <span className="text-sm font-bold text-slate-200 group-hover:text-indigo-300 transition-colors">
                          {selectedImages.length > 0 ? `${selectedImages.length} Foto Terpilih` : "Pilih Satu / Banyak Foto Screenshot"}
                      </span>
                  </label>
              </div>

              <div className="flex flex-col justify-center gap-3">
                 <button onClick={handleExtractOCR} disabled={selectedImages.length === 0 || ocrProgress.active} className="w-full py-4 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white rounded-xl font-black tracking-wider text-sm shadow-lg shadow-indigo-500/30 transition-all flex items-center justify-center gap-2 disabled:opacity-50">
                    <i className="fa-solid fa-eye"></i> Scan Gambar & Sortir (-{Math.ceil(selectedImages.length / photosPerToken)} Token)
                 </button>

                 {ocrProgress.active && (
                   <div className="text-center p-2 bg-slate-800 rounded-lg border border-indigo-500/30">
                      <p className="text-xs text-indigo-300 font-bold"><i className="fa-solid fa-spinner animate-spin"></i> {ocrProgress.text}</p>
                   </div>
                 )}

                 {imagesBase64.length > 0 && (
                   <div className="flex flex-col gap-2">
                      <div className="flex gap-2 overflow-x-auto custom-scrollbar pb-1">
                         {imagesBase64.map((src, i) => (
                            <img key={i} src={src} alt="Preview" className="h-16 w-16 object-cover rounded-lg border border-indigo-500/30 opacity-80 shrink-0" />
                         ))}
                      </div>
                      <button onClick={handleClearImages} className="self-end text-[11px] bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-bold py-1 px-3 rounded-lg border border-rose-500/30 transition-colors">
                          <i className="fa-solid fa-trash-can mr-1"></i> Hapus Foto
                      </button>
                   </div>
                 )}
              </div>
            </div>
        </div>

        {/* SETTING TAMPILAN CETAK (KOLOM & ORIENTASI) */}
        <div className="p-5 bg-slate-900/50 rounded-2xl border border-sky-500/40 mb-6 shadow-inner">
            <h4 className="text-sm font-bold text-sky-300 border-b border-sky-500/20 pb-2 flex items-center gap-2 mb-4">
                <i className="fa-solid fa-gears text-sky-400"></i> Konfigurasi Kertas & Kolom Cetak
            </h4>
            <div className="flex flex-col md:flex-row md:items-center gap-6">
                
                {/* Orientasi */}
                <div className="space-y-2">
                    <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block">Ukuran Kertas F4:</span>
                    <div className="flex gap-4">
                        <label className={`flex items-center gap-2 cursor-pointer px-4 py-2 rounded-lg border transition-all ${printOrientation === 'landscape' ? 'bg-sky-500/20 border-sky-500 text-sky-300 font-bold' : 'bg-slate-900 border-slate-700 text-slate-400'}`}>
                            <input type="radio" name="orientation" value="landscape" checked={printOrientation === 'landscape'} onChange={() => setPrintOrientation('landscape')} className="hidden" />
                            <i className="fa-regular fa-image"></i> Landscape
                        </label>
                        <label className={`flex items-center gap-2 cursor-pointer px-4 py-2 rounded-lg border transition-all ${printOrientation === 'portrait' ? 'bg-sky-500/20 border-sky-500 text-sky-300 font-bold' : 'bg-slate-900 border-slate-700 text-slate-400'}`}>
                            <input type="radio" name="orientation" value="portrait" checked={printOrientation === 'portrait'} onChange={() => setPrintOrientation('portrait')} className="hidden" />
                            <i className="fa-regular fa-file-image"></i> Portrait
                        </label>
                    </div>
                </div>

                {/* Visible Columns */}
                <div className="space-y-2">
                    <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block">Kolom Yang Ditampilkan:</span>
                    <div className="flex flex-wrap gap-3">
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-sky-500/50">
                            <input type="checkbox" className="accent-sky-500 w-4 h-4 rounded" checked={visibleColumns.no_kk} onChange={e => setVisibleColumns(p => ({...p, no_kk: e.target.checked}))} /> No KK
                        </label>
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-sky-500/50">
                            <input type="checkbox" className="accent-sky-500 w-4 h-4 rounded" checked={visibleColumns.nik} onChange={e => setVisibleColumns(p => ({...p, nik: e.target.checked}))} /> NIK
                        </label>
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-sky-500/50">
                            <input type="checkbox" className="accent-sky-500 w-4 h-4 rounded" checked={visibleColumns.alamat} onChange={e => setVisibleColumns(p => ({...p, alamat: e.target.checked}))} /> Alamat
                        </label>
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-sky-500/50">
                            <input type="checkbox" className="accent-sky-500 w-4 h-4 rounded" checked={visibleColumns.rt} onChange={e => setVisibleColumns(p => ({...p, rt: e.target.checked}))} /> RT
                        </label>
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-700 hover:border-sky-500/50">
                            <input type="checkbox" className="accent-sky-500 w-4 h-4 rounded" checked={visibleColumns.rw} onChange={e => setVisibleColumns(p => ({...p, rw: e.target.checked}))} /> RW
                        </label>
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer bg-slate-900 px-3 py-1.5 rounded-lg border border-amber-500/50 hover:border-amber-400">
                            <input type="checkbox" className="accent-amber-500 w-4 h-4 rounded" checked={visibleColumns.ket} onChange={e => setVisibleColumns(p => ({...p, ket: e.target.checked}))} /> KET (Keterangan)
                        </label>
                    </div>
                </div>
            </div>
            <p className="text-[10px] text-sky-400 italic mt-3">*Sistem akan otomatis menyesuaikan lebar tabel di PDF/Excel agar tulisan maksimal dan rapi berdasarkan kolom yang Anda centang.</p>
        </div>

        <div className="p-5 bg-slate-900/40 rounded-2xl border border-sky-500/30 mb-6 space-y-4">
            <h4 className="text-sm font-bold text-sky-300 border-b border-sky-500/20 pb-2 flex items-center gap-2">
                <i className="fa-solid fa-info-circle text-sky-400"></i> Informasi Pelaksanaan & Tanda Tangan
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Kecamatan</label>
                    <input type="text" value={kecamatan} onChange={(e) => setKecamatan(e.target.value)} placeholder="Ketik manual..." className="w-full p-2 text-xs rounded-xl glossy-input text-emerald-300 font-bold" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Desa / Kelurahan</label>
                    <input type="text" value={desa} onChange={(e) => setDesa(e.target.value)} placeholder="Auto/Manual..." className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-amber-300" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Tanggal Kegiatan</label>
                    <input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className="w-full p-2 text-xs rounded-xl glossy-input" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Jam Pelaksanaan</label>
                    <input type="time" value={jam} onChange={(e) => setJam(e.target.value)} className="w-full p-2 text-xs rounded-xl glossy-input" />
                </div>
                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Modul Pembelajaran</label>
                    <input type="text" value={modul} onChange={(e) => setModul(e.target.value)} placeholder="Contoh: Modul Anak" className="w-full p-2 text-xs rounded-xl glossy-input" />
                </div>

                <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1">Mengetahui (Teks TTD)</label>
                    <input type="text" value={mengetahui} onChange={(e) => setMengetahui(e.target.value)} className="w-full p-2 text-xs rounded-xl glossy-input" />
                </div>
                <div className="lg:col-span-2">
                    <label className="block text-xs font-bold text-slate-300 mb-1">Nama Pendamping & NIP</label>
                    <div className="flex gap-2">
                        <input type="text" value={namaPendamping} onChange={(e) => setNamaPendamping(e.target.value)} className="w-full p-2 text-xs rounded-xl glossy-input font-bold text-sky-300" />
                        <input type="text" value={nip} onChange={(e) => setNip(e.target.value)} placeholder="NIP..." className="w-1/2 p-2 text-xs rounded-xl glossy-input font-mono" />
                    </div>
                </div>
            </div>
        </div>
        
        <div className="p-4 bg-slate-950/50 rounded-2xl border border-emerald-500/30 mb-6">
           <div className="flex justify-between items-center mb-3">
              <h4 className="text-sm font-bold text-emerald-400"><i className="fa-solid fa-table-list mr-2"></i> Preview Data KPM P2K2</h4>
              <div className="flex gap-2">
                  <button onClick={handleSortManual} className="text-xs bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 px-3 py-1.5 rounded-lg border border-sky-500/30 transition-all font-bold">
                    <i className="fa-solid fa-arrow-down-a-z"></i> Sortir Ulang
                  </button>
                  <button onClick={handleAddRow} className="text-xs bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 px-3 py-1.5 rounded-lg border border-emerald-500/30 transition-all font-bold">
                    + Tambah Manual
                  </button>
              </div>
           </div>
           
           <div className="overflow-x-auto custom-scrollbar border border-slate-800 rounded-xl">
             <table className="w-full text-xs text-left whitespace-nowrap text-slate-300">
               <thead className="text-xs uppercase bg-slate-900 text-slate-400 border-b border-slate-700">
                 <tr>
                   <th className="px-3 py-2 text-center">No</th>
                   <th className="px-3 py-2">Nama</th>
                   {visibleColumns.no_kk && <th className="px-3 py-2">No KK</th>}
                   {visibleColumns.nik && <th className="px-3 py-2">NIK</th>}
                   {visibleColumns.alamat && <th className="px-3 py-2">Alamat</th>}
                   {visibleColumns.rt && <th className="px-3 py-2 text-center">RT</th>}
                   {visibleColumns.rw && <th className="px-3 py-2 text-center">RW</th>}
                   <th className="px-3 py-2 text-center">Aksi</th>
                 </tr>
               </thead>
               <tbody>
                 {attendees.length === 0 ? (
                   <tr><td colSpan="8" className="px-3 py-6 text-center text-slate-500 italic">Belum ada data. Silakan upload gambar untuk OCR Scan atau klik Tambah Manual.</td></tr>
                 ) : (
                   attendees.map((row, idx) => (
                     <tr key={idx} className="border-b border-slate-800/50 hover:bg-slate-900/30">
                       <td className="px-3 py-2 text-center">{idx + 1}</td>
                       <td className="px-3 py-2"><input type="text" value={row.nama} onChange={(e) => handleRowChange(idx, 'nama', e.target.value)} className="w-full min-w-[120px] p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none" /></td>
                       {visibleColumns.no_kk && <td className="px-3 py-2"><input type="text" value={row.no_kk} onChange={(e) => handleRowChange(idx, 'no_kk', e.target.value)} className="w-32 p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none font-mono" /></td>}
                       {visibleColumns.nik && <td className="px-3 py-2"><input type="text" value={row.nik} onChange={(e) => handleRowChange(idx, 'nik', e.target.value)} className="w-32 p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none font-mono" /></td>}
                       {visibleColumns.alamat && <td className="px-3 py-2"><input type="text" value={row.alamat} onChange={(e) => handleRowChange(idx, 'alamat', e.target.value)} className="w-full min-w-[150px] p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none" /></td>}
                       {visibleColumns.rt && <td className="px-3 py-2"><input type="text" value={row.rt} onChange={(e) => handleRowChange(idx, 'rt', e.target.value)} className="w-10 text-center p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none" /></td>}
                       {visibleColumns.rw && <td className="px-3 py-2"><input type="text" value={row.rw} onChange={(e) => handleRowChange(idx, 'rw', e.target.value)} className="w-10 text-center p-1 bg-transparent border-b border-slate-700 focus:border-sky-500 outline-none" /></td>}
                       <td className="px-3 py-2 text-center">
                         <button onClick={() => handleRemoveRow(idx)} className="text-rose-400 hover:text-rose-300 p-1.5 bg-rose-500/10 rounded-lg transition-colors"><i className="fa-solid fa-trash-can"></i></button>
                       </td>
                     </tr>
                   ))
                 )}
               </tbody>
             </table>
           </div>
        </div>

        <div className="flex flex-col md:flex-row items-center justify-center gap-4 mb-4">
            <label className={`w-full md:w-auto flex items-center justify-center gap-2 cursor-pointer px-6 py-3 rounded-xl border transition-all ${exportFormat === 'pdf' ? 'bg-rose-500/20 border-rose-500 text-rose-300 font-bold' : 'bg-slate-900/50 border-slate-700 text-slate-400 hover:bg-slate-800'}`}>
                <input type="radio" name="exportFormat" value="pdf" checked={exportFormat === 'pdf'} onChange={() => setExportFormat('pdf')} className="hidden" />
                <i className="fa-solid fa-file-pdf text-lg"></i> Export to PDF ({printOrientation})
            </label>
            <label className={`w-full md:w-auto flex items-center justify-center gap-2 cursor-pointer px-6 py-3 rounded-xl border transition-all ${exportFormat === 'excel' ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300 font-bold' : 'bg-slate-900/50 border-slate-700 text-slate-400 hover:bg-slate-800'}`}>
                <input type="radio" name="exportFormat" value="excel" checked={exportFormat === 'excel'} onChange={() => setExportFormat('excel')} className="hidden" />
                <i className="fa-solid fa-file-excel text-lg"></i> Export to EXCEL
            </label>
        </div>

        <button
            onClick={handleExport}
            disabled={attendees.length === 0}
            className={`w-full py-4 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm transition-all flex items-center justify-center gap-2 ${
                exportFormat === 'pdf' ? 'btn-3d-blue shadow-[0_10px_20px_rgba(14,165,233,0.2)]' : 'bg-emerald-500 hover:bg-emerald-400 shadow-[0_10px_20px_rgba(16,185,129,0.2)]'
            } disabled:opacity-40 disabled:grayscale`}
        >
            <i className={`fa-solid ${exportFormat === 'pdf' ? 'fa-print text-blue-900' : 'fa-download text-emerald-900'} mr-1 text-lg`}></i> 
            Cetak File Siap Print (-1 Token)
        </button>
      </div>
    </div>
  );
}