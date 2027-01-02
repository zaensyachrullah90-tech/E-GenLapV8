import { ref, runTransaction, push, set, serverTimestamp } from 'firebase/database';
import { db } from '../config/firebase';

export const SUPER_ADMIN_EMAIL = 'zaensyachrullah90@gmail.com';

export const AUDIT_STATUS = Object.freeze({
  OK: 'OK',
  FREE_MENU: 'FREE_MENU',
  BYPASS_ADMIN: 'BYPASS_ADMIN',
  REFUND: 'REFUND',
  TOPUP_VERIFIED: 'TOPUP_VERIFIED',
  MISMATCH_TARIF: 'MISMATCH_TARIF',
  SALDO_TIDAK_COCOK: 'SALDO_TIDAK_COCOK',
  POTENSI_BYPASS: 'POTENSI_BYPASS'
});

const MENU_ALIAS_MAP = Object.freeze({
  generate_skp: 'generate-skp',
  skp: 'generate-skp',
  absen_ocr: 'absen-ocr',
  ocr: 'absen-ocr',
  absen_excel: 'absen-excel',
  excel: 'absen-excel',
  absen_p2k2: 'absen-p2k2',
  p2k2: 'absen-p2k2',
  skp_drive: 'skp-drive',
  drive_uploader: 'drive-uploader',
  gdrive: 'drive-uploader'
});

export function canonicalizeMenuKey(menuKey) {
  const raw = String(menuKey || 'default').trim().toLowerCase();
  if (!raw) return 'default';
  return MENU_ALIAS_MAP[raw] || raw;
}

export function resolveUid(userProfile, ownerIdentity) {
  return (
    ownerIdentity?.uid ||
    userProfile?.ownerUid ||
    userProfile?.uid ||
    userProfile?.id ||
    userProfile?.localId ||
    userProfile?.user_id ||
    ''
  );
}

export function resolveEmail(userProfile, ownerIdentity) {
  return String(
    ownerIdentity?.email ||
      userProfile?.ownerEmail ||
      userProfile?.email ||
      ''
  )
    .trim()
    .toLowerCase();
}

export function resolveDisplayName(userProfile, ownerIdentity) {
  return (
    ownerIdentity?.nama ||
    userProfile?.nama ||
    userProfile?.ownerName ||
    userProfile?.displayName ||
    (resolveEmail(userProfile, ownerIdentity)
      ? resolveEmail(userProfile, ownerIdentity).split('@')[0]
      : 'User')
  );
}

export function extractTokenBalance(source) {
  if (!source || typeof source !== 'object') return 0;
  const raw = source.tokens !== undefined ? source.tokens : source.token;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export function isSuperAdmin(userProfile, ownerIdentity, dbUser = null) {
  const email = resolveEmail(userProfile, ownerIdentity);
  const dbEmail = String(dbUser?.email || '').trim().toLowerCase();
  const role = String(dbUser?.role || userProfile?.role || '').toLowerCase();
  const jabatan = dbUser?.jabatanASN || userProfile?.jabatanASN;

  return (
    role === 'admin' ||
    jabatan === 'ADMIN_SUPER' ||
    email === SUPER_ADMIN_EMAIL ||
    dbEmail === SUPER_ADMIN_EMAIL
  );
}

export function normalizeMode(mode) {
  const m = String(mode || 'fixed').trim().toLowerCase();
  if (m === 'per_unit' || m === 'per_n_files' || m === 'batch_ceil') {
    return 'per_n_files';
  }
  return 'fixed';
}

export function buildDefaultRules(paymentSettings = {}) {
  const pay = paymentSettings || {};
  const skpDrivePerToken = Math.max(1, Number(pay.filesPerTokenSkpDrive) || 5);
  const driveUploaderPerToken = Math.max(1, Number(pay.filesPerTokenDriveUploader) || 3);
  const fasdikPerToken = Math.max(1, Number(pay.costFasdik) || 5);
  const p2k2PerToken = Math.max(1, Number(pay.costAbsenP2k2) || 3);
  const ocrBatchSize = Math.max(1, Number(pay.ocrBatchSize) || 5);

  return {
    egenlap: {
      mode: 'fixed',
      cost: Math.max(0, Number(pay.costEgenlap ?? 1) || 0),
      unitSize: 1,
      enabled: true,
      label: 'E-GenLap AI & SKP'
    },
    'generate-skp': {
      mode: 'fixed',
      cost: Math.max(0, Number(pay.costGenerateSkp ?? 3) || 0),
      unitSize: 1,
      enabled: true,
      label: 'Generate SKP'
    },
    'absen-excel': {
      mode: 'fixed',
      cost: Math.max(0, Number(pay.costAbsenExcel ?? 1) || 0),
      unitSize: 1,
      enabled: true,
      label: 'Excel Converter'
    },
    'absen-ocr': {
      mode: 'per_n_files',
      cost: Math.max(0, Number(pay.costAbsenOcr ?? 1) || 0),
      unitSize: ocrBatchSize,
      enabled: true,
      label: 'OCR Absen (Foto)'
    },
    fasdik: {
      mode: 'per_n_files',
      cost: 1,
      unitSize: fasdikPerToken,
      enabled: true,
      label: 'Form Fasdik Excel'
    },
    'absen-p2k2': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: p2k2PerToken,
      enabled: true,
      label: 'Absen P2K2 (AI)'
    },
    'skp-drive': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: skpDrivePerToken,
      enabled: true,
      label: 'SKP Drive (Folder/ZIP)'
    },
    'drive-uploader': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: driveUploaderPerToken,
      enabled: true,
      label: 'Arsip G-Drive'
    },
    default: {
      mode: 'fixed',
      cost: 1,
      unitSize: 1,
      enabled: true,
      label: 'Layanan'
    }
  };
}

export function normalizeTokenRules(paymentSettings = {}, remoteRules = {}) {
  const base = buildDefaultRules(paymentSettings);
  const merged = { ...base };

  if (remoteRules && typeof remoteRules === 'object') {
    if (remoteRules.generate_skp && !remoteRules['generate-skp']) {
      merged['generate-skp'] = {
        ...merged['generate-skp'],
        ...remoteRules.generate_skp,
        mode: normalizeMode(remoteRules.generate_skp.mode ?? merged['generate-skp'].mode)
      };
    }

    Object.entries(remoteRules).forEach(([menuKey, cfg]) => {
      if (!cfg || typeof cfg !== 'object') return;
      const normalizedKey = canonicalizeMenuKey(menuKey);
      const prev = merged[normalizedKey] || base.default;
      merged[normalizedKey] = {
        mode: normalizeMode(cfg.mode ?? prev.mode),
        cost: Math.max(0, Number(cfg.cost ?? prev.cost ?? 1) || 0),
        unitSize: Math.max(1, Number(cfg.unitSize ?? prev.unitSize ?? 1) || 1),
        enabled: cfg.enabled !== false,
        label: cfg.label || prev.label || normalizedKey
      };
    });
  }

  return merged;
}

export function getRuleForMenu(menuKey, paymentSettings = {}, remoteRules = {}) {
  const key = canonicalizeMenuKey(menuKey);
  const rules = normalizeTokenRules(paymentSettings, remoteRules);
  return rules[key] || rules.default;
}

export function calculateDynamicMenuCost(
  menuKey,
  paymentSettings = {},
  remoteRules = {},
  fileCount = 1
) {
  const key = canonicalizeMenuKey(menuKey);
  const rule = getRuleForMenu(key, paymentSettings, remoteRules);
  const qty = Math.max(1, Number(fileCount) || 1);

  if (!rule.enabled || rule.cost <= 0) {
    return {
      menuKey: key,
      label: rule.label || key,
      mode: rule.mode || 'fixed',
      unitSize: Math.max(1, Number(rule.unitSize) || 1),
      fileCount: qty,
      cost: 0,
      enabled: Boolean(rule.enabled)
    };
  }

  const unitSize = Math.max(1, Number(rule.unitSize) || 1);
  const cost =
    rule.mode === 'per_n_files'
      ? Math.ceil(qty / unitSize) * rule.cost
      : rule.cost;

  return {
    menuKey: key,
    label: rule.label || key,
    mode: rule.mode,
    unitSize,
    fileCount: qty,
    cost,
    enabled: true
  };
}

export function evaluateAuditRecord(row = {}, userMap = new Map(), menuTokenRules = {}) {
  const uid = row.userUid || row.uid || '';
  const emailLower = String(row.email || '').trim().toLowerCase();
  const userObj = userMap.get(uid) || userMap.get(emailLower) || {};

  const menuKey = canonicalizeMenuKey(row.menuKey || row.menu || 'default');
  const ruleCfg = menuTokenRules?.[menuKey] || menuTokenRules?.[row.menuKey] || {};
  const fileCount = Math.max(1, Number(row.fileCount ?? row.meta?.fileCount ?? 1) || 1);
  const mode = normalizeMode(ruleCfg.mode ?? row.mode ?? 'fixed');
  const unitSize = Math.max(1, Number(ruleCfg.unitSize ?? row.unitSize ?? 1) || 1);
  const tariff = Math.max(0, Number(ruleCfg.cost ?? 0) || 0);

  const isConsume =
    row.type === 'consume' ||
    (!row.type && (Number(row.cost ?? 0) > 0 || Boolean(row.menuKey)));

  const expectedCost =
    row.expectedCost !== undefined
      ? Math.max(0, Number(row.expectedCost) || 0)
      : isConsume
        ? mode === 'per_n_files'
          ? Math.ceil(fileCount / unitSize) * tariff
          : tariff
        : 0;

  const actualCost =
    row.actualCost !== undefined
      ? Math.max(0, Number(row.actualCost) || 0)
      : isConsume
        ? Math.max(0, Number(row.cost ?? 0) || 0)
        : 0;

  const before = row.before !== undefined && row.before !== null ? Number(row.before) : null;
  const after = row.after !== undefined && row.after !== null ? Number(row.after) : null;
  const balanceDelta = before !== null && after !== null ? before - after : null;
  const variance = isConsume ? actualCost - expectedCost : 0;

  let auditStatus = row.auditStatus || AUDIT_STATUS.OK;
  const userIsAdmin = isSuperAdmin(null, { email: emailLower }, userObj);

  if (row.type === 'refund' || row.meta?.source === 'refund') {
    auditStatus = AUDIT_STATUS.REFUND;
  } else if (row.type === 'credit' || row.type === 'debit') {
    auditStatus = AUDIT_STATUS.TOPUP_VERIFIED;
  } else if (isConsume && userIsAdmin && actualCost === 0) {
    auditStatus = AUDIT_STATUS.BYPASS_ADMIN;
  } else if (isConsume && actualCost === 0 && expectedCost > 0) {
    auditStatus = AUDIT_STATUS.POTENSI_BYPASS;
  } else if (isConsume && variance !== 0 && auditStatus !== AUDIT_STATUS.BYPASS_ADMIN) {
    auditStatus = AUDIT_STATUS.MISMATCH_TARIF;
  } else if (isConsume && balanceDelta !== null && balanceDelta !== actualCost) {
    auditStatus = AUDIT_STATUS.SALDO_TIDAK_COCOK;
  }

  const isAnomaly = [
    AUDIT_STATUS.POTENSI_BYPASS,
    AUDIT_STATUS.MISMATCH_TARIF,
    AUDIT_STATUS.SALDO_TIDAK_COCOK
  ].includes(auditStatus);

  const timestamp = Number(row.timestamp || row.tanggal || row.approvedAt || 0) || 0;

  return {
    ...row,
    userUid: uid,
    nama: row.nama || userObj.nama || 'User',
    email: row.email || userObj.email || '-',
    jabatan: userObj.jabatanPKH || userObj.jabatanASN || '-',
    menuKey,
    menuLabel: row.menu || row.label || ruleCfg.label || menuKey,
    fileCount,
    isConsume,
    expectedCost,
    actualCost,
    variance,
    before,
    after,
    auditStatus,
    isAnomaly,
    timestamp
  };
}

async function appendTokenLog(uid, payload) {
  if (!uid) return;
  try {
    const logRef = push(ref(db, `tokenLogs/${uid}`));
    await set(logRef, {
      userUid: uid,
      timestamp: Date.now(),
      ...payload,
      createdAtServer: serverTimestamp()
    });
  } catch {}
}

async function appendUsageLog(uid, payload) {
  if (!uid) return;
  try {
    const logRef = push(ref(db, 'usage_logs'));
    await set(logRef, {
      userUid: uid,
      timestamp: Date.now(),
      ...payload
    });
  } catch {}
}

export async function consumeMenuTokens({
  uid,
  userProfile,
  ownerIdentity,
  paymentSettings = {},
  remoteRules = {},
  menuKey,
  fileCount = 1,
  meta = {}
}) {
  const targetUid = uid || resolveUid(userProfile, ownerIdentity);
  const email = resolveEmail(userProfile, ownerIdentity);
  const nama = resolveDisplayName(userProfile, ownerIdentity);

  if (!targetUid) {
    return {
      ok: false,
      reason: 'NO_UID',
      cost: 0,
      remaining: 0,
      message: 'UID pengguna tidak ditemukan.'
    };
  }

  const calc = calculateDynamicMenuCost(menuKey, paymentSettings, remoteRules, fileCount);
  if (!calc.enabled) {
    return {
      ok: false,
      reason: 'MENU_DISABLED',
      cost: 0,
      remaining: 0,
      message: `Menu ${calc.label} sedang dinonaktifkan oleh admin.`
    };
  }

  const userRef = ref(db, `users/${targetUid}`);
  let bypassedAdmin = false;
  let before = 0;
  let after = 0;

  if (calc.cost <= 0) {
    const bal = extractTokenBalance(userProfile);
    const payload = {
      type: 'consume',
      email,
      nama,
      menuKey: calc.menuKey,
      menu: calc.label,
      mode: calc.mode,
      unitSize: calc.unitSize,
      fileCount: calc.fileCount,
      expectedCost: 0,
      actualCost: 0,
      cost: 0,
      variance: 0,
      before: bal,
      after: bal,
      auditStatus: AUDIT_STATUS.FREE_MENU,
      status: 'BERHASIL',
      keterangan: meta?.keterangan || `Pemakaian ${calc.label} (Gratis / Tarif 0)`,
      meta
    };
    await appendTokenLog(targetUid, payload);
    await appendUsageLog(targetUid, payload);
    return { ok: true, bypassed: false, cost: 0, remaining: bal, calc };
  }

  const tx = await runTransaction(userRef, (curr) => {
    const data = curr || {};
    if (isSuperAdmin(userProfile, ownerIdentity, data)) {
      bypassedAdmin = true;
      before = extractTokenBalance(data);
      after = before;
      return curr;
    }

    before = extractTokenBalance(data);
    if (before < calc.cost) return;

    after = before - calc.cost;
    return {
      ...data,
      tokens: after,
      token: after,
      lastTokenUpdate: new Date().toISOString()
    };
  });

  if (bypassedAdmin) {
    const payload = {
      type: 'consume',
      email,
      nama,
      menuKey: calc.menuKey,
      menu: calc.label,
      mode: calc.mode,
      unitSize: calc.unitSize,
      fileCount: calc.fileCount,
      expectedCost: calc.cost,
      actualCost: 0,
      cost: 0,
      variance: -calc.cost,
      before,
      after,
      auditStatus: AUDIT_STATUS.BYPASS_ADMIN,
      status: 'BERHASIL',
      keterangan: meta?.keterangan || `Bypass Super Admin pada ${calc.label} (Tarif normal ${calc.cost} Tkn)`,
      meta
    };
    await appendTokenLog(targetUid, payload);
    await appendUsageLog(targetUid, payload);
    return { ok: true, bypassed: true, cost: 0, remaining: Infinity, calc };
  }

  if (!tx.committed) {
    return {
      ok: false,
      reason: 'INSUFFICIENT_TOKENS',
      cost: calc.cost,
      remaining: before,
      message: `Token tidak cukup. ${calc.label} membutuhkan ${calc.cost} token.`
    };
  }

  const actualCost = Math.max(0, before - after);
  const variance = actualCost - calc.cost;
  const auditStatus = variance === 0 ? AUDIT_STATUS.OK : AUDIT_STATUS.MISMATCH_TARIF;

  const payload = {
    type: 'consume',
    email,
    nama,
    menuKey: calc.menuKey,
    menu: calc.label,
    mode: calc.mode,
    unitSize: calc.unitSize,
    fileCount: calc.fileCount,
    expectedCost: calc.cost,
    actualCost,
    cost: actualCost,
    variance,
    before,
    after,
    auditStatus,
    status: 'BERHASIL',
    keterangan:
      meta?.keterangan ||
      `Pemakaian ${calc.label} (${calc.fileCount} unit, Harusnya ${calc.cost} Tkn, Terpotong ${actualCost} Tkn)`,
    meta
  };

  await appendTokenLog(targetUid, payload);
  await appendUsageLog(targetUid, payload);

  return { ok: true, bypassed: false, cost: actualCost, remaining: after, calc };
}

export async function addUserTokensAtomic(uid, amount, meta = {}) {
  const delta = Number(amount) || 0;
  if (!uid || delta === 0) return { ok: false, remaining: 0 };

  const userRef = ref(db, `users/${uid}`);
  let before = 0;
  let after = 0;

  const tx = await runTransaction(userRef, (curr) => {
    const data = curr || {};
    before = extractTokenBalance(data);
    after = Math.max(0, before + delta);
    return {
      ...data,
      tokens: after,
      token: after,
      lastTokenUpdate: new Date().toISOString()
    };
  });

  if (tx.committed) {
    const isRefund = meta?.source === 'refund';
    const payload = {
      type: isRefund ? 'refund' : delta > 0 ? 'credit' : 'debit',
      email: String(meta?.email || '').toLowerCase(),
      nama: meta?.nama || 'User',
      menuKey: canonicalizeMenuKey(meta?.menuKey || meta?.source || 'topup'),
      menu: isRefund ? `Refund (${meta?.menuKey || 'Sistem'})` : 'Top-Up / Koreksi Saldo',
      amount: delta,
      expectedCost: 0,
      actualCost: 0,
      cost: 0,
      variance: 0,
      before,
      after,
      auditStatus: isRefund ? AUDIT_STATUS.REFUND : AUDIT_STATUS.TOPUP_VERIFIED,
      status: 'BERHASIL',
      keterangan: meta?.reason || `${delta > 0 ? '+' : ''}${delta} Token (${meta?.source || 'admin'})`,
      meta
    };
    await appendTokenLog(uid, payload);
    await appendUsageLog(uid, payload);
  }

  return { ok: tx.committed, remaining: after };
}

export async function refundMenuTokens(uid, amount, menuKey, reason = 'PROCESS_FAILED') {
  const refundAmount = Math.max(0, Number(amount) || 0);
  if (!uid || refundAmount <= 0) return { ok: false, remaining: 0 };
  return addUserTokensAtomic(uid, refundAmount, {
    source: 'refund',
    menuKey: canonicalizeMenuKey(menuKey),
    reason
  });
}