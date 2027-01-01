import { ref, runTransaction, push, set, serverTimestamp } from 'firebase/database';
import { db } from '../config/firebase';

export const SUPER_ADMIN_EMAIL = 'zaensyachrullah90@gmail.com';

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

function normalizeMode(mode) {
  const m = String(mode || 'fixed').trim().toLowerCase();
  if (m === 'per_unit' || m === 'per_n_files' || m === 'batch_ceil') {
    return 'per_n_files';
  }
  return 'fixed';
}

export function normalizeTokenRules(paymentSettings = {}, remoteRules = {}) {
  const pay = paymentSettings || {};
  const skpDrivePerToken = Math.max(1, Number(pay.filesPerTokenSkpDrive) || 5);
  const fasdikPerToken = Math.max(1, Number(pay.costFasdik) || 5);
  const p2k2PerToken = Math.max(1, Number(pay.costAbsenP2k2) || 3);

  const base = {
    egenlap: {
      mode: 'fixed',
      cost: Math.max(0, Number(pay.costEgenlap ?? 1) || 0),
      unitSize: 1,
      enabled: true,
      label: 'E-GenLap AI'
    },
    generate_skp: {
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
      unitSize: Math.max(1, Number(pay.ocrBatchSize ?? 5) || 5),
      enabled: true,
      label: 'OCR Scan'
    },
    fasdik: {
      mode: 'per_n_files',
      cost: 1,
      unitSize: fasdikPerToken,
      enabled: true,
      label: 'Fasdik PDF'
    },
    'absen-p2k2': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: p2k2PerToken,
      enabled: true,
      label: 'Absen P2K2'
    },
    'skp-drive': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: skpDrivePerToken,
      enabled: true,
      label: 'SKP Drive'
    },
    'drive-uploader': {
      mode: 'per_n_files',
      cost: 1,
      unitSize: skpDrivePerToken,
      enabled: true,
      label: 'Drive Uploader'
    },
    default: {
      mode: 'fixed',
      cost: 1,
      unitSize: 1,
      enabled: true,
      label: 'Layanan'
    }
  };

  const merged = { ...base };

  Object.entries(remoteRules || {}).forEach(([menuKey, cfg]) => {
    if (!cfg || typeof cfg !== 'object') return;
    const prev = merged[menuKey] || base.default;

    merged[menuKey] = {
      mode: normalizeMode(cfg.mode ?? prev.mode),
      cost: Math.max(0, Number(cfg.cost ?? prev.cost ?? 1) || 0),
      unitSize: Math.max(1, Number(cfg.unitSize ?? prev.unitSize ?? 1) || 1),
      enabled: cfg.enabled !== false,
      label: cfg.label || prev.label || menuKey
    };
  });

  return merged;
}

export function getRuleForMenu(menuKey, paymentSettings = {}, remoteRules = {}) {
  const key = String(menuKey || 'default').trim();
  const rules = normalizeTokenRules(paymentSettings, remoteRules);
  return rules[key] || rules.default;
}

export function calculateDynamicMenuCost(
  menuKey,
  paymentSettings = {},
  remoteRules = {},
  fileCount = 1
) {
  const key = String(menuKey || 'default').trim();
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

async function appendTokenLog(uid, payload) {
  if (!uid) return;
  try {
    const logRef = push(ref(db, `tokenLogs/${uid}`));
    await set(logRef, {
      ...payload,
      createdAtServer: serverTimestamp()
    });
  } catch {
    // Gagal tulis log audit tidak boleh menghentikan transaksi utama
  }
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
    return {
      ok: true,
      bypassed: false,
      cost: 0,
      remaining: extractTokenBalance(userProfile),
      calc
    };
  }

  const tx = await runTransaction(userRef, (curr) => {
    const data = curr || {};
    if (isSuperAdmin(userProfile, ownerIdentity, data)) {
      bypassedAdmin = true;
      return curr;
    }

    before = extractTokenBalance(data);
    if (before < calc.cost) {
      return; // Abort transaksi jika saldo tidak cukup
    }

    after = before - calc.cost;
    return {
      ...data,
      tokens: after,
      token: after,
      lastTokenUpdate: new Date().toISOString()
    };
  });

  if (bypassedAdmin) {
    return {
      ok: true,
      bypassed: true,
      cost: 0,
      remaining: Infinity,
      calc
    };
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

  await appendTokenLog(targetUid, {
    type: 'consume',
    menuKey: calc.menuKey,
    label: calc.label,
    mode: calc.mode,
    unitSize: calc.unitSize,
    fileCount: calc.fileCount,
    cost: calc.cost,
    before,
    after,
    meta
  });

  return {
    ok: true,
    bypassed: false,
    cost: calc.cost,
    remaining: after,
    calc
  };
}

export async function addUserTokensAtomic(uid, amount, meta = {}) {
  const delta = Number(amount) || 0;
  if (!uid || delta === 0) {
    return { ok: false, remaining: 0 };
  }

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
    await appendTokenLog(uid, {
      type: delta > 0 ? 'credit' : 'debit',
      amount: delta,
      before,
      after,
      meta
    });
  }

  return { ok: tx.committed, remaining: after };
}

export async function refundMenuTokens(uid, amount, menuKey, reason = 'PROCESS_FAILED') {
  const refundAmount = Math.max(0, Number(amount) || 0);
  if (!uid || refundAmount <= 0) {
    return { ok: false, remaining: 0 };
  }

  return addUserTokensAtomic(uid, refundAmount, {
    source: 'refund',
    menuKey,
    reason
  });
}