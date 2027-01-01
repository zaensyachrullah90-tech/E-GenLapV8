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
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 md:p-8 relative overflow-hidden">
      {/* Background Animated Glow Elements */}
      <div className="absolute top-1/4 left-1/4 w-[500px] h-[500px] bg-sky-500/10 rounded-full blur-3xl animate-pulse"></div>
      <div className="absolute bottom-1/4 right-1/4 w-[500px] h-[500px] bg-amber-500/10 rounded-full blur-3xl animate-pulse"></div>
      <div className="absolute inset-0 bg-[radial-gradient(#38bdf8_1px,transparent_1px)] [background-size:24px_24px] opacity-10"></div>

      <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center relative z-10">
        
        {/* SHOWCASE KEHEBATAN APLIKASI E-GENLAP SUITE V8 */}
        <div className="lg:col-span-6 space-y-6 text-left p-2">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-sky-500/10 border border-sky-400/30 text-sky-300 font-bold text-xs shadow-lg">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
            <span>SYSTEM AUTOMASI LAPORAN V8 • 2026 EDITION</span>
          </div>

          <div className="space-y-3">
            <h1 className="text-3xl md:text-4xl font-black text-white leading-tight tracking-tight">
              Aplikasi Automasi Terdepan <br />
              <span className="bg-gradient-to-r from-sky-400 via-amber-300 to-amber-500 bg-clip-text text-transparent">
                SDM PKH & Generasi Laporan AI
              </span>
            </h1>
            <p className="text-xs md:text-sm text-slate-300 leading-relaxed font-medium">
              E-GenLap Suite V8 mengintegrasikan kecerdasan buatan AI tercepat untuk menyusun Dokumen SKP, Laporan Harian, OCR Foto Absensi, serta Manajemen Data Master RHK secara otomatis dan presisi.
            </p>
          </div>

          {/* LIST CARD KEHEBATAN APLIKASI */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-sky-500/30 space-y-1.5 hover:border-sky-400 transition-all">
              <div className="w-8 h-8 rounded-xl bg-sky-500/20 text-sky-300 border border-sky-400/30 flex items-center justify-center font-bold text-sm">
                <i className="fa-solid fa-bolt text-amber-400"></i>
              </div>
              <h4 className="text-xs font-bold text-white">Generate AI Kilat</h4>
              <p className="text-[11px] text-slate-400 leading-normal">Penyusunan SKP & Laporan Harian berbasis RHK otomatis hitungan detik.</p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-sky-500/30 space-y-1.5 hover:border-sky-400 transition-all">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 flex items-center justify-center font-bold text-sm">
                <i className="fa-solid fa-camera text-emerald-400"></i>
              </div>
              <h4 className="text-xs font-bold text-white">OCR Foto Absen</h4>
              <p className="text-[11px] text-slate-400 leading-normal">Deteksi gambar dan ekstraksi presensi kegiatan lapangan presisi tinggi.</p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-sky-500/30 space-y-1.5 hover:border-sky-400 transition-all">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 flex items-center justify-center font-bold text-sm">
                <i className="fa-solid fa-file-excel text-indigo-400"></i>
              </div>
              <h4 className="text-xs font-bold text-white">Excel Multi-Jabatan</h4>
              <p className="text-[11px] text-slate-400 leading-normal">Pemrosesan batch data master RHK per jabatan SDM secara otomatis.</p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-sky-500/30 space-y-1.5 hover:border-sky-400 transition-all">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-bold text-sm">
                <i className="fa-solid fa-shield-halved text-amber-400"></i>
              </div>
              <h4 className="text-xs font-bold text-white">Proteksi 1 Email 1 User</h4>
              <p className="text-[11px] text-slate-400 leading-normal">Otentikasi aman Firebase Realtime DB & Nota Digital Resmi 2026.</p>
            </div>
          </div>

          <div className="pt-2 flex items-center gap-4 text-xs font-bold text-sky-400">
            <span className="flex items-center gap-1.5"><i className="fa-solid fa-circle-check text-emerald-400"></i> Responsive Mobile & PC</span>
            <span className="flex items-center gap-1.5"><i className="fa-solid fa-circle-check text-emerald-400"></i> Realtime Sync Firebase</span>
          </div>
        </div>

        {/* FORM LOGIN / REGISTER */}
        <div className="lg:col-span-6">
          <div className="glossy-blue-card w-full p-8 rounded-3xl border border-sky-500/40 shadow-2xl space-y-5 relative">
            {/* LOGO E-G ANIMATED PETIR */}
            <div className="flex flex-col items-center text-center space-y-3">
              <EGLogo className="w-16 h-16" />
              <div>
                <h2 className="text-2xl font-black text-white tracking-wide">E-GenLap Suite V8</h2>
                <p className="text-xs text-sky-400 font-semibold mt-0.5">Automasi Laporan & SKP AI SDM PKH</p>
              </div>
            </div>

            {/* TOMBOL LOGIN GMAIL / GOOGLE AUTH */}
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full bg-slate-900 hover:bg-slate-800 text-white border border-sky-500/40 py-3 rounded-2xl font-bold flex items-center justify-center gap-2.5 transition-all shadow-lg hover:border-sky-400"
            >
              <i className="fa-brands fa-google text-rose-400 text-base"></i>
              <span>Masuk / Daftar Dengan Google (Gmail)</span>
            </button>

            <div className="flex items-center gap-3 my-2">
              <div className="h-px bg-slate-800 flex-1"></div>
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Atau Email & Password</span>
              <div className="h-px bg-slate-800 flex-1"></div>
            </div>

            {/* TAB TOGGLE LOGIN / REGISTER */}
            <div className="flex bg-slate-900/90 p-1 rounded-2xl border border-sky-500/20">
              <button
                type="button"
                onClick={() => setIsRegister(false)}
                className={`w-1/2 py-2.5 rounded-xl text-xs font-bold transition-all ${
                  !isRegister ? 'bg-sky-500 text-slate-950 shadow-lg' : 'text-slate-400 hover:text-white'
                }`}
              >
                Masuk Akun
              </button>
              <button
                type="button"
                onClick={() => setIsRegister(true)}
                className={`w-1/2 py-2.5 rounded-xl text-xs font-bold transition-all ${
                  isRegister ? 'bg-sky-500 text-slate-950 shadow-lg' : 'text-slate-400 hover:text-white'
                }`}
              >
                Daftar Baru
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4 text-xs">
              {isRegister && (
                <div>
                  <label className="block text-slate-300 font-bold mb-1">Nama Lengkap & Gelar</label>
                  <input
                    type="text"
                    placeholder="Masukkan nama lengkap Anda..."
                    value={form.nama}
                    onChange={(e) => setForm({ ...form, nama: e.target.value })}
                    className="w-full p-3 rounded-xl glossy-input text-white"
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
                  className="w-full p-3 rounded-xl glossy-input text-white font-mono"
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
                  className="w-full p-3 rounded-xl glossy-input text-white font-mono"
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
                      className="w-full p-3 rounded-xl glossy-input text-white font-mono"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-300 font-bold mb-1">Jabatan SDM PKH</label>
                      <select
                        value={form.jabatanPKH}
                        onChange={(e) => setForm({ ...form, jabatanPKH: e.target.value })}
                        className="w-full p-3 rounded-xl glossy-input bg-slate-900 text-white font-bold"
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
                        className="w-full p-3 rounded-xl glossy-input bg-slate-900 text-white font-bold"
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
                className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm shadow-xl flex items-center justify-center gap-2 mt-2 disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <i className="fa-solid fa-spinner animate-spin"></i>
                    <span>Memproses...</span>
                  </>
                ) : (
                  <span>{isRegister ? 'Daftar Akun Baru' : 'Masuk Ke Aplikasi'}</span>
                )}
              </button>
            </form>

            <div className="text-center text-[10px] text-slate-400 font-medium pt-2 border-t border-sky-500/20">
              Developer: E-GenLap V8 2026 • Security Protected System
            </div>
          </div>
        </div>

      </div>
    </div>
  );
}
