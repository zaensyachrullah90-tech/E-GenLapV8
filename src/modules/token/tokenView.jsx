import React, { useState, useEffect } from 'react';
import { db } from '../../config/firebase';
import { ref, onValue, push, set, update } from 'firebase/database';

export default function BuyTokenView({ userProfile }) {
  const [paymentSettings, setPaymentSettings] = useState({
    qrisImageBase64: '',
    bankNama: 'BANK BRI',
    rekeningNomor: '4452-01-023948-53-1',
    rekeningAtasNama: 'M. ZAEN SYACHRULLAH',
    adminWaNumber: '6285248238289',
    paket1: { nama: 'Paket Hemat', token: 10, harga: 15000 },
    paket2: { nama: 'Paket Reguler', token: 30, harga: 40000 },
    paket3: { nama: 'Paket Pro', token: 100, harga: 100000 }
  });

  const [myTransactions, setMyTransactions] = useState([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);

  const [selectedPkg, setSelectedPkg] = useState(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showQrisZoom, setShowQrisZoom] = useState(false);

  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 4000);
  };

  useEffect(() => {
    const settingsRef = ref(db, 'settings/payment');
    const unsubscribeSettings = onValue(settingsRef, (snapshot) => {
      if (snapshot.exists()) {
        setPaymentSettings((prev) => ({ ...prev, ...snapshot.val() }));
      }
    });

    const txRef = ref(db, 'transaksi');
    const unsubscribeTx = onValue(txRef, (snapshot) => {
      if (snapshot.exists() && userProfile?.uid) {
        const data = snapshot.val();
        const list = Object.keys(data)
          .map((key) => ({ id: key, ...data[key] }))
          .filter((t) => t.userUid === userProfile.uid || t.email === userProfile.email)
          .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
        setMyTransactions(list);
      } else {
        setMyTransactions([]);
      }
    });

    return () => {
      unsubscribeSettings();
      unsubscribeTx();
    };
  }, [userProfile]);

  const handleInitiatePackage = (pkgKey) => {
    const pkg = paymentSettings[pkgKey] || { nama: `Paket`, token: 10, harga: 15000 };
    setSelectedPkg({ ...pkg, key: pkgKey });
    setShowConfirmModal(true);
  };

  const handleConfirmPurchase = async () => {
    if (!selectedPkg || !userProfile) return;

    try {
      const invoiceNo = `INV-${Date.now().toString().slice(-6)}`;
      const timestamp = new Date().toISOString();

      const txPayload = {
        invoiceNo,
        userUid: userProfile.uid,
        nama: userProfile.nama || 'Pengguna',
        email: userProfile.email || '-',
        paketNama: selectedPkg.nama,
        token: selectedPkg.token,
        nominal: selectedPkg.harga,
        status: 'Menunggu Pembayaran',
        buktiTerkirim: false,
        tanggal: timestamp
      };

      const newTxRef = push(ref(db, 'transaksi'));
      await set(newTxRef, txPayload);

      setActiveInvoice({ ...txPayload, id: newTxRef.key });
      setShowConfirmModal(false);
      setShowInvoiceModal(true);
      showToast(`Nota ${invoiceNo} berhasil diterbitkan dan masuk ke Riwayat Pembelian!`, 'success');
    } catch (err) {
      showToast('Gagal membuat pesanan: ' + err.message, 'error');
    }
  };

  const handleSendToWhatsApp = async (txObject) => {
    const targetTx = txObject || activeInvoice;
    if (!targetTx) return;

    try {
      if (targetTx.id) {
        await update(ref(db, `transaksi/${targetTx.id}`), {
          buktiTerkirim: true,
          status: 'Menunggu Konfirmasi Admin'
        });
      }

      const cleanWa = (paymentSettings.adminWaNumber || '6285248238289').replace(/[^0-9]/g, '');
      const formattedHarga = Number(targetTx.nominal).toLocaleString('id-ID');
      const waText = encodeURIComponent(
        `*KONFIRMASI PEMBAYARAN TOKEN AI (E-GENLAP)*\n` +
        `------------------------------------------\n` +
        `• *No. Invoice*: ${targetTx.invoiceNo}\n` +
        `• *Nama Akun*: ${targetTx.nama}\n` +
        `• *Email*: ${targetTx.email}\n` +
        `• *Paket*: ${targetTx.paketNama} (${targetTx.token} Token)\n` +
        `• *Total Transfer*: Rp ${formattedHarga}\n` +
        `• *Status*: Bukti Pembayaran Telah Dikirim\n` +
        `------------------------------------------\n` +
        `Saya telah melakukan pembayaran. Mohon verifikasi dan tambahkan token ke akun saya. Terima kasih!`
      );

      window.open(`https://wa.me/${cleanWa}?text=${waText}`, '_blank');
      showToast('Membuka WhatsApp Admin... Nota telah masuk antrean konfirmasi Admin!', 'success');
    } catch (err) {
      showToast('Gagal mengupdate status transaksi: ' + err.message, 'error');
    }
  };

  const handleCopyRekening = () => {
    navigator.clipboard.writeText(paymentSettings.rekeningNomor);
    showToast('Nomor rekening berhasil disalin!', 'info');
  };

  const handleDownloadQRIS = () => {
    if (!paymentSettings.qrisImageBase64) return showToast('QRIS belum diunggah admin', 'error');
    const a = document.createElement('a');
    a.href = paymentSettings.qrisImageBase64;
    a.download = `QRIS_EGENLAP_${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('Gambar Barcode QRIS berhasil diunduh!', 'success');
  };

  return (
    <div className="max-w-5xl mx-auto space-y-8 relative">
      {toast.show && (
        <div className="fixed top-6 right-6 z-50 animate-bounce duration-300">
          <div className={`glossy-blue-card px-5 py-3.5 rounded-2xl border flex items-center gap-3 shadow-2xl backdrop-blur-xl ${
            toast.type === 'error'
              ? 'border-rose-500/50 bg-rose-950/80 text-rose-200'
              : toast.type === 'info'
              ? 'border-sky-500/50 bg-sky-950/80 text-sky-200'
              : 'border-emerald-500/50 bg-emerald-950/80 text-emerald-200'
          }`}>
            <div className={`h-8 w-8 rounded-xl flex items-center justify-center font-black ${
              toast.type === 'error' ? 'bg-rose-500/20 text-rose-400' : 'bg-emerald-500/20 text-emerald-400'
            }`}>
              <i className={`fa-solid ${toast.type === 'error' ? 'fa-triangle-exclamation' : 'fa-circle-check'} fa-3d-icon`}></i>
            </div>
            <div>
              <p className="text-xs font-black tracking-wide">{toast.message}</p>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-slate-900/40 p-5 rounded-3xl border border-sky-500/20">
        <div className="text-left space-y-1">
          <h3 className="text-2xl font-black bg-gradient-to-r from-white via-sky-200 to-sky-400 bg-clip-text text-transparent">
            Beli Paket Token AI E-GenLap
          </h3>
          <p className="text-xs text-slate-400">
            Pilih paket token sesuai kebutuhan. Pembelian dapat diverifikasi kapan saja melalui menu Riwayat.
          </p>
        </div>

        <button
          onClick={() => setShowHistoryModal(true)}
          className="px-4 py-2.5 rounded-2xl glossy-blue-card border border-sky-400/40 text-sky-300 font-bold text-xs flex items-center gap-2.5 hover:scale-105 transition-all shadow-lg"
        >
          <i className="fa-solid fa-clock-rotate-left text-amber-400 text-sm fa-3d-icon"></i>
          <span>Riwayat Pembelian</span>
          {myTransactions.length > 0 && (
            <span className="bg-sky-500 text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full">
              {myTransactions.length}
            </span>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {['paket1', 'paket2', 'paket3'].map((pKey, idx) => {
          const pkg = paymentSettings[pKey] || { nama: `Paket ${idx + 1}`, token: (idx + 1) * 10, harga: (idx + 1) * 15000 };
          return (
            <div key={pKey} className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 flex flex-col justify-between space-y-6 hover:scale-105 transition-all group">
              <div className="space-y-3">
                <div className="inline-block bg-sky-500/20 text-sky-300 text-[10px] font-bold px-3 py-1 rounded-full border border-sky-500/30">
                  {pkg.nama.toUpperCase()}
                </div>
                <div className="text-3xl font-black text-white">
                  {pkg.token} <span className="text-sm text-sky-400 font-bold">Token</span>
                </div>
                <div className="text-2xl font-bold text-amber-300">Rp {Number(pkg.harga).toLocaleString('id-ID')}</div>
              </div>

              <button
                onClick={() => handleInitiatePackage(pKey)}
                className="w-full btn-3d-blue py-3 rounded-xl font-black text-slate-950 uppercase text-xs flex items-center justify-center gap-2 shadow-lg"
              >
                <i className="fa-solid fa-cart-shopping text-slate-950"></i> Beli Sekarang
              </button>
            </div>
          );
        })}
      </div>

      <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/30 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-5 flex flex-col items-center justify-center p-4 bg-slate-900/80 rounded-2xl border border-sky-500/20 relative group">
          <h4 className="text-xs font-bold text-sky-300 mb-3 flex items-center gap-1.5">
            <i className="fa-solid fa-qrcode text-sky-400"></i> Scan Barcode QRIS Resmi
          </h4>
          
          {paymentSettings.qrisImageBase64 ? (
            <div className="relative cursor-pointer" onClick={() => setShowQrisZoom(true)}>
              <img 
                src={paymentSettings.qrisImageBase64} 
                alt="Barcode QRIS Admin" 
                className="w-56 h-56 object-contain rounded-xl border-2 border-sky-400 shadow-xl group-hover:brightness-110 transition-all" 
              />
              <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 rounded-xl flex items-center justify-center text-white text-xs font-bold transition-all gap-1">
                <i className="fa-solid fa-magnifying-glass-plus"></i> Klik Perbesar
              </div>
            </div>
          ) : (
            <div className="w-56 h-56 rounded-xl bg-slate-950 border border-slate-800 flex flex-col items-center justify-center text-slate-500 text-xs p-4 text-center">
              <i className="fa-solid fa-image text-3xl mb-2 text-slate-600"></i>
              Gambar Barcode QRIS Belum Diunggah Admin
            </div>
          )}

          {paymentSettings.qrisImageBase64 && (
            <button
              onClick={handleDownloadQRIS}
              className="mt-3 text-[11px] bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 px-3 py-1.5 rounded-lg border border-sky-500/40 font-bold transition-all flex items-center gap-1.5"
            >
              <i className="fa-solid fa-download"></i> Unduh Gambar QRIS
            </button>
          )}
        </div>

        <div className="md:col-span-7 space-y-4">
          <h4 className="text-base font-bold text-white border-b border-sky-500/20 pb-2">Informasi Transfer Rekening Bank</h4>
          <div className="space-y-3 text-xs">
            <div className="p-3 bg-slate-900/60 rounded-xl border border-sky-500/20 flex justify-between items-center">
              <div>
                <span className="text-slate-400 block font-medium">Bank Tujuan:</span>
                <b className="text-sky-300 text-sm">{paymentSettings.bankNama}</b>
              </div>
              <i className="fa-solid fa-building-columns text-sky-400 text-xl"></i>
            </div>
            
            <div className="p-3 bg-slate-900/60 rounded-xl border border-sky-500/20 flex justify-between items-center">
              <div>
                <span className="text-slate-400 block font-medium">Nomor Rekening:</span>
                <b className="text-amber-300 text-base font-mono">{paymentSettings.rekeningNomor}</b>
              </div>
              <button 
                onClick={handleCopyRekening}
                className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/40 text-amber-300 rounded-lg border border-amber-500/30 text-[10px] font-bold transition-all flex items-center gap-1"
              >
                <i className="fa-solid fa-copy"></i> Salin
              </button>
            </div>
            
            <div className="p-3 bg-slate-900/60 rounded-xl border border-sky-500/20">
              <span className="text-slate-400 block font-medium">Atas Nama Pemilik:</span>
              <b className="text-white text-sm">{paymentSettings.rekeningAtasNama}</b>
            </div>
          </div>
        </div>
      </div>

      {showHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4">
          <div className="glossy-blue-card max-w-2xl w-full p-6 rounded-3xl border border-sky-500/40 shadow-2xl space-y-5 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center border-b border-sky-500/20 pb-3 shrink-0">
              <h4 className="text-base font-bold text-sky-300 flex items-center gap-2">
                <i className="fa-solid fa-clock-rotate-left text-amber-400 fa-3d-icon"></i> Riwayat Pembelian Token
              </h4>
              <button onClick={() => setShowHistoryModal(false)} className="text-slate-400 hover:text-white text-lg font-bold">×</button>
            </div>

            <div className="flex-grow overflow-y-auto space-y-3 custom-scrollbar pr-1">
              {myTransactions.length > 0 ? (
                myTransactions.map((tx) => (
                  <div key={tx.id} className="p-4 bg-slate-900/80 rounded-2xl border border-sky-500/20 flex flex-col md:flex-row justify-between md:items-center gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-amber-300">{tx.invoiceNo}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold border ${
                          tx.status === 'Sukses' || tx.status === 'Disetujui'
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : tx.status === 'Ditolak'
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        }`}>
                          {tx.status}
                        </span>
                      </div>
                      <p className="text-xs text-white font-bold">{tx.paketNama} ({tx.token} Token) - Rp {Number(tx.nominal).toLocaleString('id-ID')}</p>
                      <p className="text-[10px] text-slate-400">{new Date(tx.tanggal).toLocaleString('id-ID')}</p>
                    </div>

                    {tx.status !== 'Sukses' && tx.status !== 'Disetujui' && (
                      <button
                        onClick={() => handleSendToWhatsApp(tx)}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 border border-emerald-500/40 transition-all flex items-center justify-center gap-2 shrink-0"
                      >
                        <i className="fa-brands fa-whatsapp text-sm"></i> Kirim Bukti WA
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <div className="text-center py-10 text-slate-500 text-xs">
                  <i className="fa-solid fa-receipt text-3xl mb-2 text-slate-600 block"></i>
                  Belum ada riwayat transaksi token.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showConfirmModal && selectedPkg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
          <div className="glossy-blue-card max-w-md w-full p-6 rounded-3xl border border-sky-500/40 shadow-2xl space-y-5">
            <div className="flex justify-between items-center border-b border-sky-500/20 pb-3">
              <h4 className="text-base font-bold text-sky-300 flex items-center gap-2">
                <i className="fa-solid fa-cart-circle-check text-amber-400 fa-3d-icon"></i> Konfirmasi Pemesanan
              </h4>
              <button onClick={() => setShowConfirmModal(false)} className="text-slate-400 hover:text-white text-lg font-bold">×</button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-slate-300">Apakah Anda yakin ingin melanjutkan pembelian paket token ini?</p>
              <div className="p-4 bg-slate-900/80 rounded-2xl border border-sky-500/30 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-400">Paket:</span>
                  <span className="font-bold text-white">{selectedPkg.nama}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Jumlah Token:</span>
                  <span className="font-bold text-sky-300">{selectedPkg.token} Token</span>
                </div>
                <div className="flex justify-between border-t border-slate-800 pt-2">
                  <span className="text-slate-400">Total Biaya:</span>
                  <span className="font-bold text-amber-300 text-sm">Rp {Number(selectedPkg.harga).toLocaleString('id-ID')}</span>
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowConfirmModal(false)}
                className="w-1/2 py-2.5 rounded-xl text-xs font-bold bg-slate-800 text-slate-300 hover:bg-slate-700 transition-all"
              >
                Batal
              </button>
              <button
                onClick={handleConfirmPurchase}
                className="w-1/2 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-sky-400 to-blue-600 text-slate-950 hover:brightness-110 shadow-lg shadow-sky-500/20 transition-all"
              >
                Ya, Lanjutkan
              </button>
            </div>
          </div>
        </div>
      )}

      {showInvoiceModal && activeInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4">
          <div className="glossy-blue-card max-w-lg w-full p-6 rounded-3xl border border-sky-500/40 shadow-2xl space-y-5">
            <div className="flex justify-between items-center border-b border-sky-500/20 pb-3">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-xl bg-emerald-500/20 border border-emerald-400 flex items-center justify-center text-emerald-300 font-black">
                  <i className="fa-solid fa-receipt"></i>
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white">Nota Faktur Transaksi</h4>
                  <p className="text-[10px] text-amber-400 font-mono">{activeInvoice.invoiceNo}</p>
                </div>
              </div>
              <button onClick={() => setShowInvoiceModal(false)} className="text-slate-400 hover:text-white text-lg font-bold">×</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-4 bg-slate-900/90 rounded-2xl border border-sky-500/30 space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-400">Nama Akun:</span>
                  <span className="font-bold text-slate-200">{activeInvoice.nama}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Paket Token:</span>
                  <span className="font-bold text-sky-300">{activeInvoice.paketNama} ({activeInvoice.token} Token)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Total Transfer:</span>
                  <span className="font-bold text-amber-300 text-sm">Rp {Number(activeInvoice.nominal).toLocaleString('id-ID')}</span>
                </div>
              </div>

              <div className="p-3 bg-sky-950/50 rounded-xl border border-sky-500/20 text-slate-300 text-[11px] leading-relaxed">
                <p className="font-bold text-sky-300 mb-1"><i className="fa-solid fa-circle-info mr-1"></i> Langkah Selanjutnya:</p>
                1. Transfer ke Bank/QRIS resmi di atas.<br/>
                2. Klik tombol <b>"Kirim Bukti Pembayaran WA"</b> di bawah untuk meneruskan faktur ke admin. Nota ini juga tersimpan otomatis di menu <b>Riwayat Pembelian</b> Anda.
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setShowInvoiceModal(false)}
                className="w-1/3 py-3 rounded-xl text-xs font-bold bg-slate-800 text-slate-300 hover:bg-slate-700 transition-all"
              >
                Tutup Nota
              </button>
              <button
                onClick={() => handleSendToWhatsApp(activeInvoice)}
                className="w-2/3 py-3 rounded-xl text-xs font-black bg-gradient-to-r from-emerald-400 to-teal-500 text-slate-950 hover:brightness-110 shadow-lg shadow-emerald-500/20 transition-all flex items-center justify-center gap-2"
              >
                <i className="fa-brands fa-whatsapp text-base"></i> Kirim Bukti Pembayaran WA
              </button>
            </div>
          </div>
        </div>
      )}

      {showQrisZoom && paymentSettings.qrisImageBase64 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-lg p-4" onClick={() => setShowQrisZoom(false)}>
          <div className="glossy-blue-card p-6 rounded-3xl border border-sky-500/40 shadow-2xl max-w-sm w-full text-center space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center border-b border-sky-500/20 pb-2">
              <h4 className="text-xs font-bold text-sky-300">Barcode QRIS Resmi (Scan / Perbesar)</h4>
              <button onClick={() => setShowQrisZoom(false)} className="text-slate-400 hover:text-white text-lg font-bold">×</button>
            </div>

            <img 
              src={paymentSettings.qrisImageBase64} 
              alt="QRIS HD" 
              className="w-full h-auto object-contain rounded-2xl border-2 border-sky-400 shadow-2xl bg-white p-2" 
            />

            <div className="flex gap-2">
              <button
                onClick={handleDownloadQRIS}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-sky-500/20 hover:bg-sky-500/40 text-sky-300 border border-sky-500/40 transition-all flex items-center justify-center gap-2"
              >
                <i className="fa-solid fa-download"></i> Unduh Barcode
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
