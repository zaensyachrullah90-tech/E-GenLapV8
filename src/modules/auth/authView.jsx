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
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-4 sm:p-6 lg:p-10 relative overflow-hidden selection:bg-cyan-400/30">
      {/* Subtle World-Class Ambient Layers */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(56,189,248,0.14),transparent_55%)] pointer-events-none" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,rgba(16,185,129,0.10),transparent_55%)] pointer-events-none" />
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.06)_1px,transparent_1px)] bg-[size:36px_36px] [mask-image:radial-gradient(ellipse_at_center,black_40%,transparent_85%)] pointer-events-none" />

      <div className="max-w-6xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center relative z-10">

        {/* HERO SHOWCASE — RINGKAS, TAJAM, TERSTRUKTUR */}
        <div className="lg:col-span-6 p-6 sm:p-8 lg:p-9 rounded-3xl bg-slate-900/65 backdrop-blur-xl border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.45)] flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            {/* Eyebrow */}
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.04] border border-white/10 text-[11px] font-semibold tracking-wider uppercase text-cyan-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              <span>E-GenLap Suite V8 • Anti Lembur</span>
            </div>

            {/* Headline */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold tracking-wide text-amber-300/90">
                Lapangan tuntas. Jangan kalah di meja laporan.
              </p>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.65rem] font-bold tracking-tight text-white leading-[1.08]">
                Bukti kerja terukur,{' '}
                <span className="bg-gradient-to-r from-cyan-300 via-sky-300 to-emerald-300 bg-clip-text text-transparent">
                  selesai seketika.
                </span>
              </h1>
              <p className="text-sm text-slate-400 leading-relaxed max-w-xl">
                Asisten <strong className="text-slate-200 font-semibold">E-GenLap</strong> menyusun RHK, laporan harian, dan arsip SDM PKH secara presisi tanpa menguras malam Anda.
              </p>
            </div>

            {/* Compact Metrics Strip */}
            <div className="grid grid-cols-3 gap-2.5 pt-1">
              <div className="px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                  <i className="fa-solid fa-gauge-high text-[11px]" />
                  <span>-80% Waktu</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Hemat effort</div>
              </div>
              <div className="px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                  <i className="fa-solid fa-layer-group text-[11px]" />
                  <span>Siap Arsip</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Format rapi</div>
              </div>
              <div className="px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                  <i className="fa-solid fa-cloud-bolt text-[11px]" />
                  <span>Real-Time</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">Sinkron instan</div>
              </div>
            </div>
          </div>

          {/* 4 Fitur Utama — Bento Clean */}
          <div className="space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400 flex items-center gap-2">
              <i className="fa-solid fa-sparkles text-amber-300/90" />
              <span>Menu Unggulan</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="group p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.08] hover:border-cyan-400/40 transition-all duration-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center text-xs">
                    <i className="fa-solid fa-bolt text-amber-300" />
                  </div>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-cyan-400/10 text-cyan-300 border border-cyan-400/20">
                    Unggulan
                  </span>
                </div>
                <h4 className="text-xs font-semibold text-white">Generate AI Kilat (RHK & Harian)</h4>
                <p className="text-[11px] text-slate-400 leading-snug">
                  SKP & laporan harian berbasis RHK dalam hitungan detik.
                </p>
              </div>

              <div className="group p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.08] hover:border-emerald-400/40 transition-all duration-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center text-xs">
                    <i className="fa-solid fa-camera" />
                  </div>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-400/10 text-emerald-300 border border-emerald-400/20">
                    Smart OCR
                  </span>
                </div>
                <h4 className="text-xs font-semibold text-white">OCR Foto Absen & Bukti Lapangan</h4>
                <p className="text-[11px] text-slate-400 leading-snug">
                  Ekstraksi data presensi & dokumentasi siap lampir.
                </p>
              </div>

              <div className="group p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.08] hover:border-indigo-400/40 transition-all duration-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-indigo-300 flex items-center justify-center text-xs">
                    <i className="fa-solid fa-folder-tree" />
                  </div>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-400/10 text-indigo-300 border border-indigo-400/20">
                    Drive Sync
                  </span>
                </div>
                <h4 className="text-xs font-semibold text-white">SKP Drive & Excel Multi-Jabatan</h4>
                <p className="text-[11px] text-slate-400 leading-snug">
                  Batch master RHK, folder tahunan, dan anti-duplikat.
                </p>
              </div>

              <div className="group p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.055] border border-white/[0.08] hover:border-amber-400/40 transition-all duration-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center text-xs">
                    <i className="fa-solid fa-shield-halved" />
                  </div>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-400/10 text-amber-300 border border-amber-400/20">
                    Terproteksi
                  </span>
                </div>
                <h4 className="text-xs font-semibold text-white">Proteksi 1 Email 1 User & Nota</h4>
                <p className="text-[11px] text-slate-400 leading-snug">
                  Keamanan Firebase Realtime DB, token, & nota resmi.
                </p>
              </div>
            </div>
          </div>

          {/* Footer Proof */}
          <div className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3 text-[11px] font-medium text-slate-400">
            <span className="flex items-center gap-1.5 text-slate-300">
              <i className="fa-solid fa-circle-check text-emerald-400" /> Mobile & PC
            </span>
            <span className="flex items-center gap-1.5 text-slate-300">
              <i className="fa-solid fa-circle-check text-emerald-400" /> Firebase Realtime
            </span>
            <span className="flex items-center gap-1.5 text-amber-300 font-semibold">
              <i className="fa-solid fa-gift" /> Bonus 5 Token Akun Baru
            </span>
          </div>
        </div>

        {/* AUTH PANEL — BERSIH, FOKUS, KONTRAS TINGGI */}
        <div className="lg:col-span-6">
          <div className="glossy-blue-card w-full p-6 sm:p-8 rounded-3xl bg-slate-900/80 backdrop-blur-2xl border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.55)] space-y-5 relative overflow-hidden">
            <div className="absolute -top-24 -right-24 w-60 h-60 bg-cyan-400/10 rounded-full blur-3xl pointer-events-none" />

            {/* Brand Header */}
            <div className="flex flex-col items-center text-center space-y-2.5 relative z-10">
              <div className="p-2 rounded-2xl bg-slate-950/90 border border-white/15 shadow-lg">
                <EGLogo className="w-14 h-14" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">E-GenLap Suite V8</h2>
                <p className="text-xs text-slate-400 font-medium mt-0.5">Automasi Laporan & SKP AI SDM PKH</p>
              </div>
            </div>

            {/* Google Sign-In */}
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="relative z-10 w-full bg-white/[0.06] hover:bg-white/[0.11] text-white border border-white/15 hover:border-cyan-300/40 py-2.5 px-4 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all active:scale-[0.99] disabled:opacity-50"
            >
              <i className="fa-brands fa-google text-rose-400 text-base" />
              <span>Masuk / Daftar Dengan Google (Gmail)</span>
            </button>

            {/* Divider */}
            <div className="flex items-center gap-3 relative z-10">
              <div className="h-px bg-white/10 flex-1" />
              <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-widest">Atau Email & Password</span>
              <div className="h-px bg-white/10 flex-1" />
            </div>

            {/* Segmented Toggle */}
            <div className="grid grid-cols-2 bg-slate-950/90 p-1 rounded-xl border border-white/10 relative z-10">
              <button
                type="button"
                onClick={() => setIsRegister(false)}
                className={`py-2 rounded-lg text-xs font-semibold transition-all ${
                  !isRegister
                    ? 'bg-gradient-to-b from-cyan-300 to-sky-400 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Masuk Akun
              </button>
              <button
                type="button"
                onClick={() => setIsRegister(true)}
                className={`py-2 rounded-lg text-xs font-semibold transition-all ${
                  isRegister
                    ? 'bg-gradient-to-b from-cyan-300 to-sky-400 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Daftar Baru
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5 text-xs relative z-10">
              {isRegister && (
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Nama Lengkap & Gelar</label>
                  <input
                    type="text"
                    placeholder="Masukkan nama lengkap Anda..."
                    value={form.nama}
                    onChange={(e) => setForm({ ...form, nama: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl glossy-input text-white bg-slate-950/70 border border-white/10 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/15 outline-none transition"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-slate-300 font-medium mb-1">Alamat Email Terdaftar (1 Email = 1 Akun)</label>
                <input
                  type="email"
                  placeholder="nama@email.com"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl glossy-input text-white bg-slate-950/70 border border-white/10 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/15 outline-none font-mono transition"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Kata Sandi (Password)</label>
                <input
                  type="password"
                  placeholder="••••••••"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl glossy-input text-white bg-slate-950/70 border border-white/10 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/15 outline-none font-mono transition"
                  required
                />
              </div>

              {isRegister && (
                <>
                  <div>
                    <label className="block text-slate-300 font-medium mb-1">Nomor WhatsApp Aktif</label>
                    <input
                      type="text"
                      placeholder="085248238289"
                      value={form.waNumber}
                      onChange={(e) => setForm({ ...form, waNumber: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl glossy-input text-white bg-slate-950/70 border border-white/10 focus:border-cyan-400/60 focus:ring-2 focus:ring-cyan-400/15 outline-none font-mono transition"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-300 font-medium mb-1">Jabatan SDM PKH</label>
                      <select
                        value={form.jabatanPKH}
                        onChange={(e) => setForm({ ...form, jabatanPKH: e.target.value })}
                        className="w-full px-3.5 py-2.5 rounded-xl glossy-input bg-slate-950 text-white border border-white/10 focus:border-cyan-400/60 outline-none font-medium"
                      >
                        {LIST_JABATAN_PKH.map((j) => (
                          <option key={j} value={j} className="bg-slate-950 text-white">{j}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-300 font-medium mb-1">Status Kepegawaian</label>
                      <select
                        value={form.jabatanASN}
                        onChange={(e) => setForm({ ...form, jabatanASN: e.target.value })}
                        className="w-full px-3.5 py-2.5 rounded-xl glossy-input bg-slate-950 text-white border border-white/10 focus:border-cyan-400/60 outline-none font-medium"
                      >
                        <option value="NON-ASN" className="bg-slate-950 text-white">NON-ASN</option>
                        <option value="PPPK" className="bg-slate-950 text-white">PPPK</option>
                        <option value="PNS" className="bg-slate-950 text-white">PNS</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full btn-3d-blue py-3 rounded-xl font-bold text-slate-950 tracking-wide text-sm bg-gradient-to-b from-cyan-300 via-sky-300 to-cyan-500 shadow-[0_10px_30px_rgba(56,189,248,0.3)] hover:brightness-105 active:scale-[0.99] flex items-center justify-center gap-2 mt-2 disabled:opacity-50 transition-all"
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

            <div className="text-center text-[10px] text-slate-500 font-medium pt-3 border-t border-white/[0.08] relative z-10">
              Developer: E-GenLap V8 • Security Protected System
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}