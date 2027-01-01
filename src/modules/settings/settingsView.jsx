import React, { useState, useEffect } from 'react';
import { db } from '../../config/firebase';
import { ref, update } from 'firebase/database';
import { LIST_JABATAN_PKH, LIST_JABATAN_ASN } from '../../constants/masterData';

export default function SettingsView({ userProfile, setUserProfile }) {
  const [profile, setProfile] = useState({
    nama: '',
    nip: '',
    jabatanASN: LIST_JABATAN_ASN[2] || 'PENATA LAYANAN OPERASIONAL',
    jabatanPKH: LIST_JABATAN_PKH[1] || 'KATIM KABKOT',
    kabupaten: 'Tapin',
    email: '',
    ttdBase64: '',
    driveFolderId: '' // CUKUP 1 LINK ROOT FOLDER SAJA, SISTEM YANG BIKIN SUB FOLDER OTOMATIS
  });

  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (userProfile) {
      setProfile((prev) => ({
        ...prev,
        ...userProfile,
        jabatanPKH: userProfile.jabatanPKH || LIST_JABATAN_PKH[1],
        jabatanASN: userProfile.jabatanASN || LIST_JABATAN_ASN[2],
        driveFolderId: userProfile.driveFolderId || ''
      }));
    }
  }, [userProfile]);

  const handleChange = (e) => {
    setProfile({ ...profile, [e.target.name]: e.target.value });
  };

  const handleTtdUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let w = img.width;
        let h = img.height;
        if (w > 400) {
          h *= 400 / w;
          w = 400;
        }
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const base64 = canvas.toDataURL('image/png');
        setProfile((prev) => ({ ...prev, ttdBase64: base64 }));
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      localStorage.setItem('egenlap_user_profile', JSON.stringify(profile));
      if (userProfile?.uid && userProfile.uid !== 'ADMIN_SUPER') {
        await update(ref(db, `users/${userProfile.uid}`), profile);
      }
      setUserProfile(profile);
      alert('Profil, TTD Digital & Pengaturan Link Google Drive berhasil disimpan!');
    } catch (err) {
      alert('Gagal menyimpan profil: ' + err.message);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto glossy-blue-card p-6 rounded-3xl border border-sky-500/30">
      <h3 className="text-xl font-bold text-sky-300 border-b border-sky-500/20 pb-3 mb-6 flex items-center gap-2">
        <i className="fa-solid fa-gear text-sky-400 fa-3d-icon"></i> Pengaturan Biodata & TTD Digital (Sinkron Database Admin)
      </h3>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">Nama Lengkap</label>
            <input
              type="text"
              name="nama"
              value={profile.nama || ''}
              onChange={handleChange}
              placeholder="Contoh: M. Zaen Syachrullah"
              className="w-full p-3 text-sm rounded-xl glossy-input"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">NIP (Opsional)</label>
            <input
              type="text"
              name="nip"
              value={profile.nip || ''}
              onChange={handleChange}
              placeholder="Masukkan NIP jika ada"
              className="w-full p-3 text-sm rounded-xl glossy-input"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-sky-300 mb-1">Jabatan PKH / SDM (Sinkron Database Admin)</label>
            <select
              name="jabatanPKH"
              value={profile.jabatanPKH}
              onChange={handleChange}
              className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold border-2 border-sky-500/40"
              required
            >
              {LIST_JABATAN_PKH.map((j) => (
                <option key={j} value={j} className="bg-slate-900 text-slate-100">
                  {j}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">Jabatan ASN</label>
            <select
              name="jabatanASN"
              value={profile.jabatanASN}
              onChange={handleChange}
              className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900 text-slate-100 font-bold"
            >
              {LIST_JABATAN_ASN.map((j) => (
                <option key={j} value={j} className="bg-slate-900 text-slate-100">
                  {j}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">Kabupaten / Kota</label>
            <input
              type="text"
              name="kabupaten"
              value={profile.kabupaten || ''}
              onChange={handleChange}
              className="w-full p-3 text-sm rounded-xl glossy-input"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1">Email Terdaftar</label>
            <input
              type="email"
              name="email"
              value={profile.email || ''}
              onChange={handleChange}
              className="w-full p-3 text-sm rounded-xl glossy-input"
              required
            />
          </div>
        </div>

        {/* Upload TTD Section */}
        <div className="pt-2">
          <label className="block text-xs font-bold text-slate-300 mb-2">Upload Tanda Tangan Digital (PNG/JPG)</label>
          <div className="flex items-center gap-4">
            <input
              type="file"
              accept="image/png, image/jpeg"
              onChange={handleTtdUpload}
              className="text-xs text-slate-400 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-sky-500 file:text-slate-950 hover:file:bg-sky-400 cursor-pointer"
            />
            {profile.ttdBase64 && (
              <div className="relative p-1 bg-white rounded-xl border border-sky-400 shrink-0">
                <img src={profile.ttdBase64} alt="Preview TTD" className="h-10 object-contain" />
              </div>
            )}
          </div>
        </div>

        {/* CUKUP SATU LINK INI: ROOT FOLDER GOOGLE DRIVE */}
        <div className="pt-4 border-t border-sky-500/20 mt-4">
          <label className="block text-xs font-bold text-sky-300 mb-1">
            <i className="fa-solid fa-link text-emerald-400 mr-1"></i> Link Folder Utama Google Drive (Root Folder)
          </label>
          <input
            type="text"
            name="driveFolderId"
            value={profile.driveFolderId || ''}
            onChange={handleChange}
            placeholder="Contoh: https://drive.google.com/drive/folders/..."
            className="w-full p-3 text-sm rounded-xl glossy-input bg-slate-900/60 font-mono"
          />
          <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">
            *Masukkan <b>satu Link/ID Folder Utama</b> saja. Sistem E-GenLap akan <b>otomatis</b> membuatkan sub-folder sesuai RHK, Bulan, dan Kegiatan dari nama file PDF.
          </p>
        </div>

        <button 
          type="submit" 
          disabled={isLoading}
          className="w-full btn-3d-blue py-3.5 rounded-xl font-black text-slate-950 uppercase tracking-wider text-sm mt-4 shadow-xl disabled:opacity-50 flex justify-center items-center gap-2"
        >
          {isLoading ? (
            <><i className="fa-solid fa-spinner fa-spin"></i> Menyimpan...</>
          ) : (
            <><i className="fa-solid fa-floppy-disk"></i> Simpan Profil & Sinkronkan</>
          )}
        </button>
      </form>
    </div>
  );
}