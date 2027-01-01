import React, { Suspense, lazy } from 'react';

import DashboardView from '../modules/dashboard/dashboardView';
import EgenlapView from '../modules/egenlap/egenlapView';
import AbsenOcrView from '../modules/absen-ocr/absenOcrView';
import AbsenExcelView from '../modules/absen-excel/absenExcelView';
import BuyTokenView from '../modules/token/tokenView';
import SettingsView from '../modules/settings/settingsView';
import AdminView from '../modules/admin/adminView';

// Lazy import aman untuk Vite/ESM (tidak memakai require)
const DriveUploaderView = lazy(() =>
  import('../modules/drive-uploader/driveUploaderView').catch(() => ({
    default: () => <ModulePlaceholder title="Arsip G-Drive" icon="fa-brands fa-google-drive" />
  }))
);

const SkpDriveView = lazy(() =>
  import('../modules/skp-drive/skpDriveView').catch(() => ({
    default: () => <ModulePlaceholder title="SKP Drive (Folder/ZIP)" icon="fa-folder-tree" />
  }))
);

// Registry modul opsional/baru: cukup daftarkan di sini kalau menambah menu baru
const OPTIONAL_MODULE_LOADERS = {
  'drive-uploader': DriveUploaderView,
  'skp-drive': SkpDriveView
};

export default function AppRouter({
  activeTab,
  setActiveTab,
  userProfile,
  ownerIdentity,
  setUserProfile,
  setIsLoading,
  isSuperAdmin,
  menuList = []
}) {
  const sharedProps = { userProfile, ownerIdentity, setIsLoading };

  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardView {...sharedProps} setActiveTab={setActiveTab} />;
      case 'egenlap':
        return <EgenlapView {...sharedProps} />;
      case 'absen-ocr':
        return <AbsenOcrView {...sharedProps} />;
      case 'absen-excel':
        return <AbsenExcelView userProfile={userProfile} ownerIdentity={ownerIdentity} />;
      case 'fasdik':
        return <ModulePlaceholder title="Form Fasdik Excel" icon="fa-file-csv" />;
      case 'absen-p2k2':
        return <ModulePlaceholder title="Absen P2K2 (AI)" icon="fa-users-viewfinder" />;
      case 'drive-uploader':
      case 'skp-drive': {
        const LazyComp = OPTIONAL_MODULE_LOADERS[activeTab];
        return (
          <Suspense fallback={<ModulePlaceholder title="Memuat Modul..." icon="fa-spinner" />}>
            <LazyComp {...sharedProps} />
          </Suspense>
        );
      }
      case 'token':
        return <BuyTokenView userProfile={userProfile} ownerIdentity={ownerIdentity} />;
      case 'settings':
        return (
          <SettingsView
            userProfile={userProfile}
            ownerIdentity={ownerIdentity}
            setUserProfile={setUserProfile}
          />
        );
      case 'admin':
        return isSuperAdmin ? (
          <AdminView setIsLoading={setIsLoading} ownerIdentity={ownerIdentity} />
        ) : (
          <ModulePlaceholder title="Akses Ditolak" icon="fa-lock" />
        );
      default: {
        const currentMenu = Array.isArray(menuList)
          ? menuList.find((m) => m.id === activeTab)
          : null;
        return (
          <ModulePlaceholder
            title={currentMenu?.label || 'Menu Tidak Ditemukan'}
            icon={currentMenu?.icon || 'fa-ban'}
          />
        );
      }
    }
  };

  return renderContent();
}

function ModulePlaceholder({ title, icon }) {
  const iconClass = String(icon || '').startsWith('fa-brands ')
    ? icon
    : `fa-solid ${icon || 'fa-ban'}`;

  return (
    <div className="max-w-4xl mx-auto glossy-blue-card p-8 rounded-3xl border border-sky-500/30 text-center">
      <div className="h-20 w-20 rounded-3xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mx-auto mb-4">
        <i className={`${iconClass} text-4xl text-sky-400 fa-3d-icon`}></i>
      </div>
      <h3 className="text-xl font-bold text-white mb-2">{title}</h3>
      <p className="text-xs text-slate-400 max-w-md mx-auto">
        Modul sedang dalam tahap pengembangan atau konfigurasi route belum sesuai.
      </p>
    </div>
  );
}

export const LIST_JABATAN_PKH = [
  'KATIM PROV',
  'KATIM KABKOT',
  'OPERATOR LAYANAN OP-SMA2',
  'PENGELOLA LAYANAN OP-DIII',
  'PENATA LAYANAN OPERASIONAL'
];

export const LIST_JABATAN_ASN = [
  'OPERATOR LAYANAN OPERASIONAL',
  'PENGELOLA LAYANAN OPERASIONAL',
  'PENATA LAYANAN OPERASIONAL'
];