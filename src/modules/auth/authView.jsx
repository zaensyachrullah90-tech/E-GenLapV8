import React, { useState } from 'react';
import { db, auth } from '../../config/firebase';
import { ref, set, get } from 'firebase/database';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import EGLogo from '../../components/Logo';
import { LIST_JABATAN_PKH } from '../../constants/masterData';

export default function AuthView({ onLoginSuccess }) {
  const [isRegister, setIsRegister] = useState(false);
  const [loading, setLoading] = useState(false);

  const [form, setForm] = useState({
    email: '',
    password: '',
    nama: '',
    waNumber: '',
    jabatanPKH: 'KATIM PROV',
    jabatanASN: 'NON-ASN',
    kabupaten: 'Kabupaten Tapin'
  });

  // Login dengan Google (Gmail)
  const handleGoogleSignIn = async () => {
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      const cleanEmail = user.email.trim().toLowerCase();

      // Periksa apakah user sudah ada di Realtime DB
      const userSnapshot = await get(ref(db, `users/${user.uid}`));
      let userData = {};

      if (userSnapshot.exists()) {
        userData = userSnapshot.val();
      } else {
        // Buat data user baru dari profil Google
        userData = {
          uid: user.uid,
          email: cleanEmail,
          nama: user.displayName || cleanEmail.split('@')[0],
          waNumber: user.phoneNumber || '',
          jabatanPKH: 'KATIM PROV',
          jabatanASN: 'NON-ASN',
          kabupaten: 'Kabupaten Tapin',
          tokens: 5, // Bonus Token Awal Registrasi
          role: cleanEmail === 'zaenlynkid@gmail.com' ? 'admin' : 'user',
          createdAt: new Date().toISOString()
        };
        await set(ref(db, `users/${user.uid}`), userData);
      }

      alert(`🎉 Selamat Datang, ${userData.nama}! Berhasil masuk menggunakan Akun Google.`);
      if (onLoginSuccess) onLoginSuccess(userData);
    } catch (err) {
      alert('❌ Gagal login dengan Google: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    const cleanEmail = form.email.trim().toLowerCase();

    try {
      if (isRegister) {
        // PERIKSA STRICT REALTIME DB: 1 EMAIL HANYA BISA 1 AKUN
        const usersSnapshot = await get(ref(db, 'users'));
        if (usersSnapshot.exists()) {
          const allUsers = usersSnapshot.val();
          const emailExists = Object.values(allUsers).some(
            (u) => u.email && u.email.trim().toLowerCase() === cleanEmail
          );

          if (emailExists) {
            setLoading(false);
            alert(`❌ [REGISTRASI DITOLAK] Email "${cleanEmail}" sudah terdaftar dalam sistem!\n\nSatu email hanya diperbolehkan untuk 1 akun pengguna SDM PKH. Silakan gunakan menu Login.`);
            return;
          }
        }

        const userCred = await createUserWithEmailAndPassword(auth, cleanEmail, form.password);
        const user = userCred.user;

        const newUserPayload = {
          uid: user.uid,
          nama: form.nama.trim(),
          email: cleanEmail,
          waNumber: form.waNumber.trim(),
          jabatanPKH: form.jabatanPKH,
          jabatanASN: form.jabatanASN,
          kabupaten: form.kabupaten,
          tokens: 5,
          role: cleanEmail === 'zaenlynkid@gmail.com' ? 'admin' : 'user',
          createdAt: new Date().toISOString()
        };

        await set(ref(db, `users/${user.uid}`), newUserPayload);
        alert('🎉 Registrasi Berhasil! Akun Anda telah dibuat dan mendapatkan bonus 5 Token Awal.');
        if (onLoginSuccess) onLoginSuccess(newUserPayload);

      } else {
        const userCred = await signInWithEmailAndPassword(auth, cleanEmail, form.password);
        const user = userCred.user;

        const userSnapshot = await get(ref(db, `users/${user.uid}`));
        let userData = {};
        if (userSnapshot.exists()) {
          userData = userSnapshot.val();
        } else {
          userData = {
            uid: user.uid,
            email: cleanEmail,
            nama: user.displayName || cleanEmail.split('@')[0],
            role: cleanEmail === 'zaenlynkid@gmail.com' ? 'admin' : 'user',
            tokens: 5
          };
          await set(ref(db, `users/${user.uid}`), userData);
        }

        if (onLoginSuccess) onLoginSuccess(userData);
      }
    } catch (err) {
      if (err.code === 'auth/email-already-in-use') {
        alert(`❌ Email "${cleanEmail}" sudah terdaftar di Firebase! Silakan login dengan kata sandi Anda.`);
      } else if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        alert('❌ Email atau kata sandi yang Anda masukkan salah. Silakan periksa kembali.');
      } else {
        alert('Gagal memproses otentikasi: ' + err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex items-center justify-center p-4 md:p-8 relative overflow-hidden selection:bg-sky-400/30">
      {/* 3D Digital Ambient Glow & Grid */}
      <div className="absolute -top-24 -left-24 w-[520px] h-[520px] bg-sky-500/20 rounded-full blur-[120px] animate-pulse pointer-events-none" />
      <div className="absolute -bottom-28 -right-20 w-[560px] h-[560px] bg-amber-400/15 rounded-full blur-[130px] animate-pulse pointer-events-none" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[420px] h-[420px] bg-emerald-500/10 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute inset-0 bg-[radial-gradient(rgba(56,189,248,0.35)_1px,transparent_1px)] [background-size:26px_26px] opacity-15 pointer-events-none" />

      <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center relative z-10">

        {/* HERO HOOK & SHOWCASE E-GENLAP SUITE V8 (GLASSMORPHISM 3D DIGITAL) */}
        <div className="lg:col-span-6 space-y-5 text-left p-4 sm:p-6 rounded-[2rem] bg-gradient-to-br from-slate-900/75 via-slate-950/70 to-sky-950/55 backdrop-blur-2xl border border-white/15 shadow-[0_25px_70px_rgba(2,132,199,0.22),inset_0_1px_0_rgba(255,255,255,0.18)]">
          {/* Badge Hook */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-gradient-to-r from-sky-500/20 via-cyan-400/15 to-emerald-400/20 border border-sky-300/40 text-sky-200 font-black text-[11px] tracking-wider uppercase shadow-[0_8px_24px_rgba(14,165,233,0.25),inset_0_1px_0_rgba(255,255,255,0.2)]">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <span>E-GENLAP SUITE V8 • ANTI LEMBUR ADMINISTRASI</span>
          </div>

          {/* Hook Utama */}
          <div className="space-y-3">
            <p className="text-xs sm:text-sm font-black uppercase tracking-widest text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.35)]">
              Kerja keras di lapangan sudah tuntas—jangan sampai kalah di meja laporan.
            </p>
            <h1 className="text-3xl sm:text-4xl md:text-[2.65rem] font-black text-white leading-[1.12] tracking-tight drop-shadow-[0_6px_24px_rgba(0,0,0,0.6)]">
              Ubah Effort Administrasi Berat Jadi{' '}
              <span className="bg-gradient-to-r from-sky-300 via-cyan-200 to-amber-300 bg-clip-text text-transparent">
                Bukti Kerja Terukur & Kilat
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-medium">
              Selain tugas di lapangan, agar kerja kita terlihat jelas kita dituntut administrasi yang rapi, konsisten, dan tepat waktu—dan itu menuntut effort yang sangat besar. Karena itu hadir{' '}
              <strong className="text-white font-black">Sistem E-GenLap</strong>: asisten digital yang mempercepat penyusunan laporan, merapikan dokumen RHK, serta menjaga jejak kinerja Anda tetap presisi tanpa menguras energi malam hari.
            </p>
          </div>

          {/* Kehebatan Sistem Strip */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-sky-500/15 via-slate-900/80 to-emerald-500/15 border border-sky-400/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-200">
            <span className="flex items-center gap-1.5 text-emerald-300">
              <i className="fa-solid fa-gauge-high" /> Hemat Waktu Hingga 80%
            </span>
            <span className="flex items-center gap-1.5 text-sky-300">
              <i className="fa-solid fa-layer-group" /> Format Siap Arsip
            </span>
            <span className="flex items-center gap-1.5 text-amber-300">
              <i className="fa-solid fa-cloud-bolt" /> Sinkron Real-Time
            </span>
          </div>

          {/* Menu Unggulan Sistem E-GenLap */}
          <div className="space-y-2.5 pt-1">
            <div className="text-[11px] font-black uppercase tracking-widest text-sky-300 flex items-center gap-2">
              <i className="fa-solid fa-sparkles text-amber-400" /> Menu Unggulan Sistem E-GenLap
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="group p-4 rounded-2xl bg-gradient-to-b from-slate-800/75 to-slate-950/90 border border-sky-400/30 space-y-1.5 shadow-[0_12px_28px_rgba(2,132,199,0.16),inset_0_1px_0_rgba(255,255,255,0.16)] hover:-translate-y-0.5 hover:border-sky-300/70 transition-all duration-300">
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-sky-400/30 to-sky-600/20 text-sky-200 border border-sky-300/40 flex items-center justify-center font-bold text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
                    <i className="fa-solid fa-bolt text-amber-300" />
                  </div>
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-sky-400/15 text-sky-300 border border-sky-400/30">Unggulan</span>
                </div>
                <h4 className="text-xs font-black text-white">Generate AI Kilat (RHK & Harian)</h4>
                <p className="text-[11px] text-slate-400 leading-normal">Susun SKP & laporan kegiatan harian berbasis RHK otomatis dalam hitungan detik.</p>
              </div>

              <div className="group p-4 rounded-2xl bg-gradient-to-b from-slate-800/75 to-slate-950/90 border border-emerald-400/30 space-y-1.5 shadow-[0_12px_28px_rgba(16,185,129,0.14),inset_0_1px_0_rgba(255,255,255,0.16)] hover:-translate-y-0.5 hover:border-emerald-300/70 transition-all duration-300">
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-emerald-400/30 to-emerald-600/20 text-emerald-200 border border-emerald-300/40 flex items-center justify-center font-bold text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
                    <i className="fa-solid fa-camera text-emerald-300" />
                  </div>
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300 border border-emerald-400/30">Smart OCR</span>
                </div>
                <h4 className="text-xs font-black text-white">OCR Foto Absen & Bukti Lapangan</h4>
                <p className="text-[11px] text-slate-400 leading-normal">Ekstraksi cepat data foto presensi & dokumentasi kegiatan agar siap dilampirkan.</p>
              </div>

              <div className="group p-4 rounded-2xl bg-gradient-to-b from-slate-800/75 to-slate-950/90 border border-indigo-400/30 space-y-1.5 shadow-[0_12px_28px_rgba(99,102,241,0.14),inset_0_1px_0_rgba(255,255,255,0.16)] hover:-translate-y-0.5 hover:border-indigo-300/70 transition-all duration-300">
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-indigo-400/30 to-indigo-600/20 text-indigo-200 border border-indigo-300/40 flex items-center justify-center font-bold text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
                    <i className="fa-solid fa-folder-tree text-indigo-300" />
                  </div>
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-indigo-400/15 text-indigo-300 border border-indigo-400/30">Drive Sync</span>
                </div>
                <h4 className="text-xs font-black text-white">SKP Drive & Excel Multi-Jabatan</h4>
                <p className="text-[11px] text-slate-400 leading-normal">Kelola batch master RHK, arsip folder tahunan, dan anti-duplikat secara terstruktur.</p>
              </div>

              <div className="group p-4 rounded-2xl bg-gradient-to-b from-slate-800/75 to-slate-950/90 border border-amber-400/30 space-y-1.5 shadow-[0_12px_28px_rgba(245,158,11,0.14),inset_0_1px_0_rgba(255,255,255,0.16)] hover:-translate-y-0.5 hover:border-amber-300/70 transition-all duration-300">
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-amber-400/30 to-amber-600/20 text-amber-200 border border-amber-300/40 flex items-center justify-center font-bold text-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
                    <i className="fa-solid fa-shield-halved text-amber-300" />
                  </div>
                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/30">Terproteksi</span>
                </div>
                <h4 className="text-xs font-black text-white">Proteksi 1 Email 1 User & Nota</h4>
                <p className="text-[11px] text-slate-400 leading-normal">Keamanan akun Firebase Realtime DB, riwayat token, dan nota digital resmi.</p>
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-4 text-xs font-bold text-sky-300">
            <span className="flex items-center gap-1.5"><i className="fa-solid fa-circle-check text-emerald-400" /> Responsive Mobile & PC</span>
            <span className="flex items-center gap-1.5"><i className="fa-solid fa-circle-check text-emerald-400" /> Realtime Sync Firebase</span>
            <span className="flex items-center gap-1.5 text-amber-300"><i className="fa-solid fa-gift" /> Bonus 5 Token Akun Baru</span>
          </div>
        </div>

        {/* FORM LOGIN / REGISTER (GLOSSY 3D GLASSMORPHISM) */}
        <div className="lg:col-span-6">
          <div className="glossy-blue-card w-full p-7 sm:p-8 rounded-[2rem] bg-gradient-to-b from-slate-900/85 via-slate-950/90 to-slate-950/95 backdrop-blur-2xl border border-sky-400/45 shadow-[0_25px_70px_rgba(2,132,199,0.28),inset_0_1px_0_rgba(255,255,255,0.22)] space-y-5 relative overflow-hidden">
            <div className="absolute -top-24 right-0 w-56 h-56 bg-sky-400/15 rounded-full blur-3xl pointer-events-none" />

            {/* LOGO E-G ANIMATED PETIR */}
            <div className="flex flex-col items-center text-center space-y-3 relative z-10">
              <div className="p-2 rounded-2xl bg-slate-900/90 border border-sky-300/35 shadow-[0_10px_25px_rgba(56,189,248,0.25),inset_0_1px_0_rgba(255,255,255,0.2)]">
                <EGLogo className="w-16 h-16" />
              </div>
              <div>
                <h2 className="text-2xl font-black text-white tracking-wide">E-GenLap Suite V8</h2>
                <p className="text-xs text-sky-300 font-semibold mt-0.5">Automasi Laporan & SKP AI SDM PKH</p>
              </div>
            </div>

            {/* TOMBOL LOGIN GMAIL / GOOGLE AUTH */}
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="relative z-10 w-full bg-gradient-to-b from-slate-800/95 to-slate-950 hover:from-slate-700 hover:to-slate-900 text-white border border-sky-400/45 py-3 rounded-2xl font-bold flex items-center justify-center gap-2.5 transition-all shadow-[0_10px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] hover:border-sky-300 active:translate-y-0.5"
            >
              <i className="fa-brands fa-google text-rose-400 text-base" />
              <span>Masuk / Daftar Dengan Google (Gmail)</span>
            </button>

            <div className="flex items-center gap-3 my-2 relative z-10">
              <div className="h-px bg-gradient-to-r from-transparent via-sky-500/40 to-transparent flex-1" />
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Atau Email & Password</span>
              <div className="h-px bg-gradient-to-r from-transparent via-sky-500/40 to-transparent flex-1" />
            </div>

            {/* TAB TOGGLE LOGIN / REGISTER */}
            <div className="flex bg-slate-950/90 p-1 rounded-2xl border border-sky-400/25 shadow-inner relative z-10">
              <button
                type="button"
                onClick={() => setIsRegister(false)}
                className={`w-1/2 py-2.5 rounded-xl text-xs font-black transition-all ${
                  !isRegister
                    ? 'bg-gradient-to-b from-sky-300 to-sky-500 text-slate-950 shadow-[0_6px_18px_rgba(56,189,248,0.4)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Masuk Akun
              </button>
              <button
                type="button"
                onClick={() => setIsRegister(true)}
                className={`w-1/2 py-2.5 rounded-xl text-xs font-black transition-all ${
                  isRegister
                    ? 'bg-gradient-to-b from-sky-300 to-sky-500 text-slate-950 shadow-[0_6px_18px_rgba(56,189,248,0.4)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Daftar Baru
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4 text-xs relative z-10">
              {isRegister && (
                <div>
                  <label className="block text-slate-300 font-bold mb-1">Nama Lengkap & Gelar</label>
                  <input
                    type="text"
                    placeholder="Masukkan nama lengkap Anda..."
                    value={form.nama}
                    onChange={(e) => setForm({ ...form, nama: e.target.value })}
                    className="w-full p-3 rounded-xl glossy-input text-white bg-slate-900/80 border border-sky-500/30 focus:border-sky-300 outline-none"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-slate-300 font-bold mb-1">Alamat Email Terdaftar (1 Email = 1 Akun)</label>
                <input
                  type="email"
                  placeholder="nama@email.com"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full p-3 rounded-xl glossy-input text-white bg-slate-900/80 border border-sky-500/30 focus:border-sky-300 outline-none font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">Kata Sandi (Password)</label>
                <input
                  type="password"
                  placeholder="••••••••"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full p-3 rounded-xl glossy-input text-white bg-slate-900/80 border border-sky-500/30 focus:border-sky-300 outline-none font-mono"
                  required
                />
              </div>

              {isRegister && (
                <>
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">Nomor WhatsApp Aktif</label>
                    <input
                      type="text"
                      placeholder="085248238289"
                      value={form.waNumber}
                      onChange={(e) => setForm({ ...form, waNumber: e.target.value })}
                      className="w-full p-3 rounded-xl glossy-input text-white bg-slate-900/80 border border-sky-500/30 focus:border-sky-300 outline-none font-mono"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-300 font-bold mb-1">Jabatan SDM PKH</label>
                      <select
                        value={form.jabatanPKH}
                        onChange={(e) => setForm({ ...form, jabatanPKH: e.target.value })}
                        className="w-full p-3 rounded-xl glossy-input bg-slate-900 text-white border border-sky-500/30 font-bold"
                      >
                        {LIST_JABATAN_PKH.map((j) => (
                          <option key={j} value={j} className="bg-slate-900 text-white">{j}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-300 font-bold mb-1">Status Kepegawaian</label>
                      <select
                        value={form.jabatanASN}
                        onChange={(e) => setForm({ ...form, jabatanASN: e.target.value })}
                        className="w-full p-3 rounded-xl glossy-input bg-slate-900 text-white border border-sky-500/30 font-bold"
                      >
                        <option value="NON-ASN" className="bg-slate-900 text-white">NON-ASN</option>
                        <option value="PPPK" className="bg-slate-900 text-white">PPPK</option>
                        <option value="PNS" className="bg-slate-900 text-white">PNS</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm bg-gradient-to-b from-sky-300 via-cyan-300 to-sky-500 shadow-[0_12px_30px_rgba(14,165,233,0.45),inset_0_1px_0_rgba(255,255,255,0.65)] hover:brightness-105 active:translate-y-0.5 flex items-center justify-center gap-2 mt-2 disabled:opacity-50 transition-all"
              >
                {loading ? (
                  <>
                    <i className="fa-solid fa-spinner animate-spin" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <span>{isRegister ? 'Daftar Akun Baru' : 'Masuk Ke Aplikasi'}</span>
                )}
              </button>
            </form>

            <div className="text-center text-[10px] text-slate-400 font-medium pt-2 border-t border-sky-500/20 relative z-10">
              Developer: E-GenLap V8 • Security Protected System
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}