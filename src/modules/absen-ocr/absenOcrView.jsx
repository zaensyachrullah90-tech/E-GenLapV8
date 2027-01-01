import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../../config/firebase';
import { ref, push, serverTimestamp, onValue, update } from 'firebase/database';
import Tesseract from 'tesseract.js';
import { exportJsonToExcel } from '../../utils/excelEngine';
import MenuTokenCard from '../../components/MenuTokenCard';
import { useRealtimeTokenState } from '../../hooks/useRealtimeTokenState';
import {
  consumeMenuTokens,
  refundMenuTokens,
  calculateDynamicMenuCost,
  isSuperAdmin
} from '../../utils/tokenEngine';

export default function AbsenOcrView({
  userProfile,
  ownerIdentity,
  paymentSettings: paymentProp,
  remoteRules: rulesProp,
  onBuyToken,
  setIsLoading
}) {
  const {
    uid: activeUid,
    balance: liveBalance,
    dbUser,
    paymentSettings,
    remoteRules
  } = useRealtimeTokenState(userProfile, ownerIdentity, paymentProp, rulesProp);

  const adminFlag = isSuperAdmin(userProfile, ownerIdentity, dbUser);

  const [imageList, setImageList] = useState([]);
  const [inputNip, setInputNip] = useState(userProfile?.nip || '');
  const [timeOffset, setTimeOffset] = useState(0);
  const [riwayatList, setRiwayatList] = useState([]);

  const [showSuccessModal, setShowSuccessModal] = useState({
    isOpen: false,
    totalGambar: 0,
    totalData: 0
  });
  const [showTokenModal, setShowTokenModal] = useState({ isOpen: false, required: 0, current: 0 });
  const [showErrorModal, setShowErrorModal] = useState({ isOpen: false, msg: '' });

  useEffect(() => {
    if (!activeUid) return;
    const riwayatRef = ref(db, `riwayat_ocr/${activeUid}`);
    return onValue(riwayatRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const formatted = Object.keys(data).map((key) => ({ id: key, ...data[key] }));
        formatted.sort((a, b) => (b.tanggal || 0) - (a.tanggal || 0));
        setRiwayatList(formatted);
      } else {
        setRiwayatList([]);
      }
    });
  }, [activeUid]);

  const ocrCalc = useMemo(
    () => calculateDynamicMenuCost('absen-ocr', paymentSettings, remoteRules, Math.max(1, imageList.length)),
    [paymentSettings, remoteRules, imageList.length]
  );

  const tokenCost = adminFlag || imageList.length === 0 ? 0 : ocrCalc.cost;

  const handleImageUpload = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const validFiles = files.filter((f) => f.size <= 10 * 1024 * 1024);

    validFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (evt) => {
        setImageList((prev) => [
          ...prev,
          { preview: evt.target.result, base64: evt.target.result.split(',')[1], name: file.name }
        ]);
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const handleHapusGambar = (index) => {
    setImageList((prev) => prev.filter((_, i) => i !== index));
  };

  const adjustTime = (timeStr, offset) => {
    if (!timeStr || timeStr === '-' || offset === 0) return timeStr;
    const parts = timeStr.split(':');
    if (parts.length < 2) return timeStr;
    let h = parseInt(parts[0], 10);
    const m = parts[1];
    if (Number.isNaN(h)) return timeStr;
    h = (h + offset) % 24;
    if (h < 0) h += 24;
    return `${String(h).padStart(2, '0')}:${m}`;
  };

  const handleScanOcr = async () => {
    if (imageList.length === 0) {
      return setShowErrorModal({ isOpen: true, msg: 'Silakan unggah minimal 1 foto daftar hadir!' });
    }
    if (!inputNip) {
      return setShowErrorModal({ isOpen: true, msg: 'NIP tidak boleh kosong!' });
    }
    if (!activeUid) {
      return setShowErrorModal({ isOpen: true, msg: 'ID Pengguna tidak terdeteksi. Silakan Relogin.' });
    }

    setIsLoading(true);
    let chargedAmount = 0;

    try {
      const tx = await consumeMenuTokens({
        uid: activeUid,
        userProfile,
        ownerIdentity,
        paymentSettings,
        remoteRules,
        menuKey: 'absen-ocr',
        fileCount: imageList.length,
        meta: { nip: inputNip, timeOffset }
      });

      if (!tx.ok) {
        setShowTokenModal({
          isOpen: true,
          required: tx.cost || ocrCalc.cost,
          current: liveBalance
        });
        return;
      }

      chargedAmount = tx.bypassed ? 0 : tx.cost;

      const flatExcelData = [];
      const pushRecord = (rec) => {
        const addIfNotDuplicate = (kategori, jam, jenis) => {
          const adjustedJam = adjustTime(jam, timeOffset);
          const formattedTime = adjustedJam + (adjustedJam.length === 5 ? ':00' : '');
          const isDuplicate = flatExcelData.some(
            (item) =>
              item.TANGGAL === rec.tanggal &&
              item.KATEGORI === kategori &&
              item.WAKTU === formattedTime
          );
          if (!isDuplicate) {
            flatExcelData.push({
              NIP: inputNip,
              TANGGAL: rec.tanggal,
              KATEGORI: kategori,
              JENIS: jenis,
              WAKTU: formattedTime,
              KETERANGAN: ''
            });
          }
        };

        if (rec.jamMasuk && rec.jamMasuk !== '-') addIfNotDuplicate('Masuk', rec.jamMasuk, rec.jenis);
        if (rec.jamPulang && rec.jamPulang !== '-') addIfNotDuplicate('Pulang', rec.jamPulang, rec.jenis);
      };

      for (let i = 0; i < imageList.length; i++) {
        const result = await Tesseract.recognize(imageList[i].preview, 'ind');
        const lines = (result.data.text || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);

        let currentRecord = null;
        for (let j = 0; j < lines.length; j++) {
          const line = lines[j];
          const lowerLine = line.toLowerCase();

          if (
            [
              'home',
              'profil',
              'riwayat kehadiran',
              'data kehadiran',
              'perangkat',
              'tepat waktu',
              'geser untuk',
              'hadir',
              'terlambat',
              'cuti'
            ].some((blocked) => lowerLine.includes(blocked))
          ) {
            continue;
          }

          const dateMatch = line.match(/(\d{2})\s*[\/\-\|lI]\s*(\d{2})\s*[\/\-\|lI]\s*(\d{4})/);
          if (dateMatch) {
            if (currentRecord && (currentRecord.jamMasuk !== '-' || currentRecord.jamPulang !== '-')) {
              pushRecord(currentRecord);
            }
            currentRecord = {
              tanggal: `${dateMatch[1]}/${dateMatch[2]}/${dateMatch[3]}`,
              jamMasuk: '-',
              jamPulang: '-',
              jenis: 'Bekerja di Kantor'
            };
          }

          if (currentRecord) {
            const masukMatch = line.match(
              /Masuk\s*[:;\-\.]?\s*([0-9oOlI]{1,2})[:\.\s]+([0-9oOlI]{2})/i
            );
            if (masukMatch) {
              const h = masukMatch[1].replace(/[oO]/g, '0').replace(/[lI]/g, '1').padStart(2, '0');
              const m = masukMatch[2].replace(/[oO]/g, '0').replace(/[lI]/g, '1');
              currentRecord.jamMasuk = `${h}:${m}`;
            }

            const pulangMatch = line.match(
              /Pulang\s*[:;\-\.]?\s*([0-9oOlI]{1,2})[:\.\s]+([0-9oOlI]{2})/i
            );
            if (pulangMatch) {
              const h = pulangMatch[1].replace(/[oO]/g, '0').replace(/[lI]/g, '1').padStart(2, '0');
              const m = pulangMatch[2].replace(/[oO]/g, '0').replace(/[lI]/g, '1');
              currentRecord.jamPulang = `${h}:${m}`;
            } else if (/Pulang\s*[:;\-\.]?\s*\-/i.test(line)) {
              currentRecord.jamPulang = '-';
            }

            if (lowerLine.includes('bekerja di kant') || lowerLine.includes('bekerja di')) {
              currentRecord.jenis = 'Bekerja di Kantor';
            } else if (lowerLine.includes('flexy')) {
              currentRecord.jenis = 'Flexy';
            }
          }
        }

        if (currentRecord && (currentRecord.jamMasuk !== '-' || currentRecord.jamPulang !== '-')) {
          pushRecord(currentRecord);
        }
      }

      if (flatExcelData.length === 0) {
        throw new Error('Gagal membaca data dari gambar. Pastikan kualitas gambar jelas.');
      }

      flatExcelData.sort((a, b) => {
        const [d1, m1, y1] = a.TANGGAL.split('/');
        const [d2, m2, y2] = b.TANGGAL.split('/');
        const dateStrA = `${y1}-${m1}-${d1}`;
        const dateStrB = `${y2}-${m2}-${d2}`;
        return dateStrA === dateStrB ? a.WAKTU.localeCompare(b.WAKTU) : dateStrA.localeCompare(dateStrB);
      });

      const dateObj = new Date();
      const monthNames = [
        'Januari',
        'Februari',
        'Maret',
        'April',
        'Mei',
        'Juni',
        'Juli',
        'Agustus',
        'September',
        'Oktober',
        'November',
        'Desember'
      ];
      const currentMonth = `${monthNames[dateObj.getMonth()]} ${dateObj.getFullYear()}`;
      const fileNameStr = `Import_Absensi_${inputNip}.xlsx`;

      exportJsonToExcel(flatExcelData, fileNameStr);

      const historyKey = push(ref(db, `riwayat_ocr/${activeUid}`)).key;
      const saldoTersisa = tx.bypassed ? liveBalance : tx.remaining;

      await update(ref(db), {
        [`riwayat_ocr/${activeUid}/${historyKey}`]: {
          tanggal: serverTimestamp(),
          jumlahGambar: imageList.length,
          tokenTerpotong: chargedAmount,
          tipe: 'OCR Scanner Lokal',
          sisaToken: saldoTersisa,
          namaFile: fileNameStr,
          bulan: currentMonth,
          nip: inputNip,
          status: tx.bypassed ? 'Sukses (Admin)' : 'Sukses'
        }
      });

      await push(ref(db, 'usage_logs'), {
        userUid: activeUid,
        ownerIdentity: ownerIdentity || null,
        nama: userProfile?.nama || 'User',
        email: userProfile?.email || '',
        menu: 'Absen OCR Scanner',
        keterangan: `Ekstrak & Download ${imageList.length} Foto Absensi (NIP: ${inputNip})`,
        cost: chargedAmount,
        status: 'BERHASIL',
        timestamp: Date.now()
      });

      setShowSuccessModal({
        isOpen: true,
        totalGambar: imageList.length,
        totalData: flatExcelData.length
      });
      setImageList([]);
    } catch (err) {
      if (chargedAmount > 0) {
        await refundMenuTokens(activeUid, chargedAmount, 'absen-ocr', err?.message || 'OCR_FAILED');
      }
      setShowErrorModal({
        isOpen: true,
        msg: `GAGAL MEMPROSES: ${err.message}\n\nToken Anda AMAN / telah di-refund otomatis.`
      });
    } finally {
      setIsLoading(false);
    }
  };

  const formatTanggalWaktu = (timestamp) => {
    if (!timestamp) return '-';
    return new Date(timestamp).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 relative">
      {showSuccessModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-emerald-500/50 rounded-3xl p-8 max-w-sm w-full text-center">
            <div className="w-24 h-24 bg-emerald-500/20 rounded-full flex items-center justify-center mx-auto mb-6 animate-bounce border border-emerald-400/50">
              <i className="fa-solid fa-file-excel text-5xl text-emerald-400" />
            </div>
            <h3 className="text-2xl font-black text-white mb-2">SUKSES KILAT!</h3>
            <p className="text-slate-300 text-sm mb-6 leading-relaxed">
              Sistem OCR berhasil mengekstrak <b className="text-emerald-400">{showSuccessModal.totalGambar} Foto</b>{' '}
              menjadi <b className="text-sky-400">{showSuccessModal.totalData} Baris Data Absensi</b>.
            </p>
            <button
              type="button"
              onClick={() => setShowSuccessModal({ isOpen: false, totalGambar: 0, totalData: 0 })}
              className="w-full py-3 bg-gradient-to-r from-emerald-600 to-emerald-500 text-white rounded-xl font-bold uppercase tracking-wider text-sm"
            >
              Mantap, Tutup!
            </button>
          </div>
        </div>
      )}

      {showTokenModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-rose-500/50 rounded-3xl p-8 max-w-sm w-full text-center">
            <div className="w-24 h-24 bg-rose-500/20 rounded-full flex items-center justify-center mx-auto mb-6 animate-pulse border border-rose-400/50">
              <i className="fa-solid fa-coins text-5xl text-rose-400" />
            </div>
            <h3 className="text-2xl font-black text-white mb-2 uppercase">Token Tidak Cukup!</h3>
            <p className="text-slate-300 text-sm mb-6 leading-relaxed">
              Butuh <b className="text-rose-400 text-lg">{showTokenModal.required} Token</b>, saldo Anda tersisa{' '}
              <b className="text-sky-400">{showTokenModal.current} Token</b>.
            </p>
            <button
              type="button"
              onClick={() => setShowTokenModal({ isOpen: false, required: 0, current: 0 })}
              className="w-full py-3 bg-gradient-to-r from-rose-600 to-rose-500 text-white rounded-xl font-bold uppercase tracking-wider text-sm"
            >
              Saya Mengerti
            </button>
          </div>
        </div>
      )}

      {showErrorModal.isOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-amber-500/50 rounded-3xl p-8 max-w-sm w-full text-center">
            <div className="w-20 h-20 bg-amber-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-amber-400/50">
              <i className="fa-solid fa-triangle-exclamation text-4xl text-amber-400" />
            </div>
            <h3 className="text-xl font-black text-white mb-2">Peringatan Sistem</h3>
            <p className="text-slate-300 text-sm mb-6">{showErrorModal.msg}</p>
            <button
              type="button"
              onClick={() => setShowErrorModal({ isOpen: false, msg: '' })}
              className="w-full py-3 bg-slate-700 text-white rounded-xl font-bold uppercase tracking-wider text-sm"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30">
        <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-6 flex items-center gap-2 justify-between">
          <span>
            <i className="fa-solid fa-camera-retro text-sky-400 fa-3d-icon" /> OCR Scanner (Ekstrak Excel Mentah)
          </span>
          <span className="text-xs bg-sky-900/50 text-sky-300 px-3 py-1 rounded-full border border-sky-500/30 font-mono">
            Biaya: {ocrCalc.cost || 1} Token / {ocrCalc.unitSize} Gambar
          </span>
        </h3>

        <MenuTokenCard
          menuKey="absen-ocr"
          label="Absen OCR Scanner"
          userProfile={userProfile}
          ownerIdentity={ownerIdentity}
          paymentSettings={paymentSettings}
          remoteRules={remoteRules}
          estimatedUnits={Math.max(1, imageList.length)}
          onBuyToken={onBuyToken}
        />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
          <div>
            <div className="flex flex-col items-center justify-center border-2 border-dashed border-sky-500/40 rounded-2xl p-6 bg-slate-900/50 hover:bg-slate-900/80 transition-all cursor-pointer">
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleImageUpload}
                className="hidden"
                id="ocrInputFile"
              />
              <label htmlFor="ocrInputFile" className="flex flex-col items-center cursor-pointer w-full text-center">
                <div className="h-14 w-14 rounded-full bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mb-3">
                  <i className="fa-solid fa-images text-2xl text-sky-400 fa-3d-icon" />
                </div>
                <span className="text-sm font-bold text-slate-200">Unggah Foto Daftar Hadir</span>
                <span className="text-[10px] text-slate-400 mt-1">Gunakan Tesseract OCR. (Bisa Pilih Banyak)</span>
              </label>
            </div>

            {imageList.length > 0 && (
              <div className="mt-4 p-3 rounded-xl bg-slate-900/40 border border-sky-500/20">
                <p className="text-xs text-sky-400 font-bold mb-2">
                  {imageList.length} Gambar Siap Scan (Total Biaya: {tokenCost} Token):
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {imageList.map((img, idx) => (
                    <div key={idx} className="relative rounded-lg overflow-hidden border border-sky-500/30">
                      <img src={img.preview} alt={`Preview ${idx}`} className="w-full h-12 object-cover" />
                      <button
                        type="button"
                        onClick={() => handleHapusGambar(idx)}
                        className="absolute top-0 right-0 bg-rose-600 text-white rounded-bl-lg px-1 text-[10px]"
                      >
                        X
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col space-y-3">
            <label className="block text-xs font-bold text-slate-300">Konfirmasi NIP Pegawai</label>
            <input
              type="text"
              value={inputNip}
              onChange={(e) => setInputNip(e.target.value)}
              placeholder="Ketik NIP..."
              className="w-full p-4 text-sm rounded-xl glossy-input bg-slate-900 text-sky-300 font-mono font-bold border border-sky-500/30"
            />

            <label className="block text-xs font-bold text-slate-300 mt-1">Penyesuaian Zona Waktu (Opsional)</label>
            <select
              value={timeOffset}
              onChange={(e) => setTimeOffset(Number(e.target.value))}
              className="w-full p-4 text-sm rounded-xl glossy-input bg-slate-900 text-sky-300 font-bold border border-sky-500/30 cursor-pointer"
            >
              <option value={0}>Sesuai Gambar (Tidak Ada Perubahan)</option>
              <option value={1}>+1 Jam (Contoh: WIB → WITA)</option>
              <option value={2}>+2 Jam (Contoh: WIB → WIT)</option>
              <option value={-1}>-1 Jam (Contoh: WITA → WIB)</option>
              <option value={-2}>-2 Jam (Contoh: WIT → WIB)</option>
            </select>

            <button
              type="button"
              onClick={handleScanOcr}
              disabled={imageList.length === 0}
              className="w-full btn-3d-blue py-4 rounded-xl font-black text-slate-950 uppercase tracking-widest text-xs mt-auto disabled:opacity-50 shadow-xl"
            >
              <i className="fa-solid fa-microscope mr-2" /> Pindai & Download (-{tokenCost} Token)
            </button>
          </div>
        </div>
      </div>

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30">
        <h4 className="text-md font-bold text-sky-300 mb-4">
          <i className="fa-solid fa-clock-rotate-left mr-2" /> Riwayat Penggunaan Token (OCR)
        </h4>
        <div className="overflow-x-auto rounded-xl border border-sky-500/20 max-h-96 custom-scrollbar">
          <table className="w-full text-left text-xs text-slate-200">
            <thead className="bg-slate-900/90 text-sky-400 sticky top-0">
              <tr>
                <th className="p-3">Tanggal Generate</th>
                <th className="p-3">Bulan Data</th>
                <th className="p-3">NIP</th>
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
                    <td className="p-3 font-mono">{row.nip || '-'}</td>
                    <td className="p-3 text-sky-300 font-mono text-[10px]">{row.namaFile || '-'}</td>
                    <td className="p-3 text-center">
                      <span className="bg-rose-500/20 text-rose-300 border border-rose-500/40 px-2 py-1 rounded font-bold">
                        -{row.tokenTerpotong}
                      </span>
                    </td>
                    <td className="p-3 text-center">
                      <span className="px-2 py-1 rounded font-bold text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        {row.status || 'Sukses'}
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="6" className="p-6 text-center text-slate-500 font-medium">
                    Belum ada riwayat generate OCR.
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