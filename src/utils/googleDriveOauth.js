const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const USERINFO_SCOPE = 'https://www.googleapis.com/auth/userinfo.email';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const RESUMABLE_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB
const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB (kelipatan 256 KB)

const folderCreateLock = new Map();
let gisLoadPromise = null;

export function loadGoogleIdentityScript() {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.oauth2) return Promise.resolve(true);
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-gis="true"]');
    if (existing) {
      if (window.google?.accounts?.oauth2) {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => {
        gisLoadPromise = null;
        reject(new Error('Gagal memuat Google Identity Services'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.gis = 'true';
    script.onload = () => resolve(true);
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Gagal memuat Google Identity Services'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function normalizeFolderKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/\b(0?[1-9]|1[0-2])[-./](0?[1-9]|[12]\d|3[01])[-./](19|20)?\d{2}\b/g, ' ')
    .replace(/\s*[–—−-]\s*/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripDatesAndExtensions(text) {
  return String(text || '')
    .replace(/\.(pdf|xlsx|xls|doc|docx|zip|rar|png|jpg|jpeg)$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s*[–—−]\s*/g, ' - ')
    .replace(/\b\d{1,2}[-./]\d{1,2}[-./]\d{2,4}\b/g, ' ')
    .replace(/\b(19|20)\d{2}[-./]\d{1,2}[-./]\d{1,2}\b/g, ' ')
    .replace(/\b(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|ags|sep|okt|nov|nop|des|dec)\b/gi, ' ')
    .replace(/\s*-\s*-\s*/g, ' - ')
    .replace(/(?:\s*-\s*)+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractActivityOnly(filename, fallbackRhk = 'LAIN-LAIN') {
  let clean = stripDatesAndExtensions(filename);
  clean = clean.replace(/^rhk\s*\d+\s*-\s*/i, '').trim();
  return clean || fallbackRhk;
}

function getTokenStorageKeys(ownerKey = '') {
  const normalizedOwner = String(ownerKey || '').trim();
  const suffix = normalizedOwner ? `_${encodeURIComponent(normalizedOwner)}` : '_legacy_global';
  return {
    tokenKey: `google_drive_access_token${suffix}`,
    expKey: `google_drive_token_exp${suffix}`,
    emailKey: `google_drive_token_email${suffix}`,
    isScoped: Boolean(normalizedOwner)
  };
}

export function getCachedUserDriveToken(ownerKey = '', expectedEmail = '') {
  const { tokenKey, expKey, emailKey, isScoped } = getTokenStorageKeys(ownerKey);
  const token = localStorage.getItem(tokenKey) || (!isScoped ? localStorage.getItem('google_drive_access_token') || '' : '');
  const exp = Number(localStorage.getItem(expKey) || (!isScoped ? localStorage.getItem('google_drive_token_exp') || 0 : 0));
  const cachedEmail = String(
    localStorage.getItem(emailKey) || (!isScoped ? localStorage.getItem('google_drive_token_email') || '' : '')
  ).trim().toLowerCase();

  if (!token || Date.now() >= exp) return '';
  if (expectedEmail && cachedEmail && cachedEmail !== expectedEmail.trim().toLowerCase()) {
    return '';
  }
  return token;
}

export function clearCachedUserDriveToken(ownerKey = '') {
  const { tokenKey, expKey, emailKey, isScoped } = getTokenStorageKeys(ownerKey);
  [tokenKey, expKey, emailKey].forEach((k) => localStorage.removeItem(k));
  if (!isScoped) {
    ['google_drive_access_token', 'google_drive_token_exp', 'google_drive_token_email'].forEach((k) =>
      localStorage.removeItem(k)
    );
  }
}

export async function fetchTokenUserEmail(token) {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return '';
    const data = await res.json();
    return String(data?.email || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export async function requestUserDriveToken({
  loginHint = '',
  ownerKey = '',
  prompt = '',
  strictEmailMatch = true
} = {}) {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) {
    throw new Error('VITE_GOOGLE_CLIENT_ID belum di-set di .env.local / environment hosting.');
  }

  await loadGoogleIdentityScript();

  const tokenData = await new Promise((resolve, reject) => {
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: `${DRIVE_SCOPE} ${USERINFO_SCOPE}`,
      prompt,
      callback: (resp) => {
        if (resp?.error) {
          reject(new Error(resp.error_description || resp.error));
          return;
        }
        if (!resp?.access_token) {
          reject(new Error('Access token Google Drive tidak diterima.'));
          return;
        }
        resolve({
          accessToken: resp.access_token,
          expiresIn: Number(resp.expires_in || 3600)
        });
      }
    });

    tokenClient.requestAccessToken({
      hint: loginHint || undefined
    });
  });

  const tokenEmail = await fetchTokenUserEmail(tokenData.accessToken);
  const expected = String(loginHint || '').trim().toLowerCase();

  if (strictEmailMatch && expected && tokenEmail && tokenEmail !== expected) {
    clearCachedUserDriveToken(ownerKey);
    throw new Error(`Akun Google Drive (${tokenEmail}) tidak sama dengan akun login (${expected}).`);
  }

  const expiresAt = Date.now() + Math.max(60, tokenData.expiresIn - 120) * 1000;
  const { tokenKey, expKey, emailKey } = getTokenStorageKeys(ownerKey);

  localStorage.setItem(tokenKey, tokenData.accessToken);
  localStorage.setItem(expKey, String(expiresAt));
  if (tokenEmail) localStorage.setItem(emailKey, tokenEmail);

  return tokenData.accessToken;
}

async function driveJson(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`Drive API ${res.status}: ${txt.slice(0, 220)}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return {};
  return res.json();
}

export async function getDriveFolderMeta(token, folderId) {
  return driveJson(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,webViewLink,owners(emailAddress,displayName)&supportsAllDrives=true`,
    token
  );
}

export async function findOrCreateFolder(token, parentId, name) {
  const cleanName = String(name || '').trim() || 'FOLDER UTAMA';
  const lockKey = `${parentId}::${normalizeFolderKey(cleanName)}`;

  if (folderCreateLock.has(lockKey)) {
    return folderCreateLock.get(lockKey);
  }

  const promise = (async () => {
    const q = encodeURIComponent(
      `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const found = await driveJson(
      `${DRIVE_API_BASE}/files?q=${q}&pageSize=200&fields=files(id,name,webViewLink)&spaces=drive&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      token
    );

    const targetKey = normalizeFolderKey(cleanName);
    const matched = (found.files || []).find(
      (f) =>
        f.name.trim().toLowerCase() === cleanName.toLowerCase() ||
        (targetKey && normalizeFolderKey(f.name) === targetKey)
    );

    if (matched) {
      return { folder: matched, created: false };
    }

    const created = await driveJson(
      `${DRIVE_API_BASE}/files?fields=id,name,webViewLink&supportsAllDrives=true`,
      token,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId]
        })
      }
    );
    return { folder: created, created: true };
  })();

  folderCreateLock.set(lockKey, promise);
  try {
    return await promise;
  } finally {
    folderCreateLock.delete(lockKey);
  }
}

export async function ensureSingleFolder(token, rootFolderId, folderName) {
  const clean = String(folderName || '').trim();
  if (!clean) return rootFolderId;
  const { folder } = await findOrCreateFolder(token, rootFolderId, clean);
  return folder.id;
}

export async function ensureDriveFolderPath(token, rootFolderId, subfolders = []) {
  const singleName = Array.isArray(subfolders)
    ? String(subfolders[0] || '').trim()
    : String(subfolders || '').trim();
  if (!singleName) return rootFolderId;
  return ensureSingleFolder(token, rootFolderId, singleName);
}

export async function ensureActivityFolder(token, rootFolderId, _rootName, rhkFolderName, activityName) {
  const label = [rhkFolderName, activityName]
    .map((s) => stripDatesAndExtensions(s))
    .filter(Boolean)
    .join(' - ');
  return ensureSingleFolder(token, rootFolderId, label || 'KEGIATAN');
}

export async function initSkpFoldersDirect(token, rootFolderId, rootFolderName, rhkFolders = []) {
  const rootMeta = await getDriveFolderMeta(token, rootFolderId).catch(() => ({
    id: rootFolderId,
    name: rootFolderName || 'FOLDER UTAMA',
    webViewLink: `https://drive.google.com/drive/folders/${rootFolderId}`
  }));

  let createdCount = 0;
  let existingCount = 0;

  const rhkLinks = [
    {
      label: rootMeta.name || rootFolderName || 'FOLDER UTAMA',
      folderId: rootMeta.id || rootFolderId,
      isRoot: true,
      link: rootMeta.webViewLink || `https://drive.google.com/drive/folders/${rootFolderId}`,
      created: false
    }
  ];

  const seenKeys = new Set();
  for (const rawRhk of rhkFolders) {
    const cleanName = stripDatesAndExtensions(rawRhk);
    if (!cleanName) continue;
    const key = normalizeFolderKey(cleanName);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const res = await findOrCreateFolder(token, rootFolderId, cleanName);
    if (res.created) createdCount++;
    else existingCount++;
    rhkLinks.push({
      label: res.folder.name,
      folderId: res.folder.id,
      isRoot: false,
      link: res.folder.webViewLink || `https://drive.google.com/drive/folders/${res.folder.id}`,
      created: res.created
    });
  }

  return {
    status: 'success',
    rootFolderId: rootMeta.id || rootFolderId,
    rootFolderUrl: rootMeta.webViewLink || `https://drive.google.com/drive/folders/${rootFolderId}`,
    createdCount,
    existingCount,
    rhkLinks
  };
}

function detectRhkBucketLocal(text) {
  const m = String(text || '').match(/\bRHK\s*[-_]?\s*([1-9])\b/i);
  return m && m[1] ? `RHK ${m[1]}` : 'LAIN-LAIN';
}

export async function scanDriveContentsDirect(token, rootFolderId, rootFolderName = 'FOLDER UTAMA') {
  let targetRootId = rootFolderId;
  let targetRootName = rootFolderName;
  let targetRootUrl = `https://drive.google.com/drive/folders/${rootFolderId}`;

  try {
    const meta = await getDriveFolderMeta(token, rootFolderId);
    if (meta?.id) {
      targetRootId = meta.id;
      targetRootName = meta.name || rootFolderName;
      targetRootUrl = meta.webViewLink || targetRootUrl;
    }
  } catch {}

  const rhkCounts = {
    'RHK 1': 0, 'RHK 2': 0, 'RHK 3': 0, 'RHK 4': 0, 'RHK 5': 0,
    'RHK 6': 0, 'RHK 7': 0, 'RHK 8': 0, 'RHK 9': 0, 'LAIN-LAIN': 0
  };
  const allFiles = [];
  const folderSummary = [];
  const rhkLinks = [
    {
      label: targetRootName,
      folderId: targetRootId,
      isRoot: true,
      link: targetRootUrl
    }
  ];

  async function listChildren(parentId) {
    const folders = [];
    const files = [];
    let pageToken = '';
    do {
      const q = encodeURIComponent(`'${parentId}' in parents and trashed = false`);
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const data = await driveJson(
        `${DRIVE_API_BASE}/files?q=${q}&pageSize=200&fields=nextPageToken,files(id,name,mimeType,size,webViewLink,modifiedTime,owners(emailAddress,displayName))&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
        token
      );
      for (const item of data.files || []) {
        if (item.mimeType === 'application/vnd.google-apps.folder') folders.push(item);
        else files.push(item);
      }
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return { folders, files };
  }

  async function walk(folderId, folderName, rhkBucket, pathPrefix, bucketCounter) {
    const { folders, files } = await listChildren(folderId);
    for (const f of files) {
      const size = Number(f.size || 0);
      const ext = f.name.includes('.') ? f.name.split('.').pop().toUpperCase() : 'FILE';
      let resolvedBucket = rhkBucket;
      if (!resolvedBucket || resolvedBucket === 'LAIN-LAIN') {
        const fb = detectRhkBucketLocal(`${f.name} ${pathPrefix}`);
        if (fb !== 'LAIN-LAIN') resolvedBucket = fb;
      }
      rhkCounts[resolvedBucket] = (rhkCounts[resolvedBucket] || 0) + 1;
      bucketCounter.count += 1;

      const ownerObj = Array.isArray(f.owners) && f.owners[0] ? f.owners[0] : null;
      allFiles.push({
        id: f.id,
        name: f.name,
        size,
        ext,
        mimeType: f.mimeType,
        url: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
        folderId,
        folderName,
        rhkBucket: resolvedBucket,
        path: `${pathPrefix}/${f.name}`,
        lastUpdated: f.modifiedTime ? new Date(f.modifiedTime).getTime() : Date.now(),
        ownerEmail: ownerObj?.emailAddress || '',
        ownerName: ownerObj?.displayName || ''
      });
    }

    for (const sub of folders) {
      const detected = detectRhkBucketLocal(sub.name);
      const nextBucket = detected !== 'LAIN-LAIN' ? detected : rhkBucket;
      await walk(sub.id, sub.name, nextBucket, `${pathPrefix}/${sub.name}`, bucketCounter);
    }
  }

  const rootChildren = await listChildren(targetRootId);
  for (const tf of rootChildren.folders) {
    const bucket = detectRhkBucketLocal(tf.name);
    const counter = { count: 0 };
    await walk(tf.id, tf.name, bucket, tf.name, counter);
    const url = tf.webViewLink || `https://drive.google.com/drive/folders/${tf.id}`;
    folderSummary.push({
      folderId: tf.id,
      label: tf.name,
      name: tf.name,
      bucket,
      fileCount: counter.count,
      url,
      link: url
    });
    rhkLinks.push({
      label: tf.name,
      folderId: tf.id,
      isRoot: false,
      link: url,
      fileCount: counter.count
    });
  }

  for (const rf of rootChildren.files) {
    const size = Number(rf.size || 0);
    const ext = rf.name.includes('.') ? rf.name.split('.').pop().toUpperCase() : 'FILE';
    const rootBucket = detectRhkBucketLocal(rf.name);
    rhkCounts[rootBucket] = (rhkCounts[rootBucket] || 0) + 1;
    const ownerObj = Array.isArray(rf.owners) && rf.owners[0] ? rf.owners[0] : null;
    allFiles.push({
      id: rf.id,
      name: rf.name,
      size,
      ext,
      mimeType: rf.mimeType,
      url: rf.webViewLink || `https://drive.google.com/file/d/${rf.id}/view`,
      folderId: targetRootId,
      folderName: targetRootName,
      rhkBucket: rootBucket,
      path: `${targetRootName}/${rf.name}`,
      lastUpdated: rf.modifiedTime ? new Date(rf.modifiedTime).getTime() : Date.now(),
      ownerEmail: ownerObj?.emailAddress || '',
      ownerName: ownerObj?.displayName || ''
    });
  }

  return {
    status: 'success',
    rootFolderId: targetRootId,
    scannedFolderId: targetRootId,
    scannedFolderUrl: targetRootUrl,
    scannedFolderName: targetRootName,
    totalFiles: allFiles.length,
    rhkCounts,
    folderSummary,
    rhkLinks,
    files: allFiles
  };
}

export async function listDriveExactFileKeys(token, rootFolderId) {
  const scanned = await scanDriveContentsDirect(token, rootFolderId);
  const keys = new Set();
  for (const f of scanned.files || []) {
    const cleanName = String(f.name || '').trim().toLowerCase();
    const cleanSize = Number(f.size || 0);
    if (cleanName) keys.add(`${cleanName}__${cleanSize}`);
  }
  return keys;
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

export async function uploadFileResumableChunked(
  token,
  parentFolderId,
  blob,
  fileName,
  mimeType,
  ownerEmail = '',
  onChunkProgress = null
) {
  const metadata = {
    name: fileName,
    parents: [parentFolderId],
    description: ownerEmail ? `Owner: ${ownerEmail}` : undefined
  };

  const initRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,webViewLink,owners(emailAddress,displayName)&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType || blob.type || 'application/octet-stream',
        'X-Upload-Content-Length': String(blob.size)
      },
      body: JSON.stringify(metadata)
    }
  );

  if (!initRes.ok) {
    const txt = await initRes.text();
    const err = new Error(`Init resumable upload gagal (${initRes.status}): ${txt.slice(0, 220)}`);
    err.status = initRes.status;
    throw err;
  }

  const uploadSessionUri = initRes.headers.get('Location');
  if (!uploadSessionUri) {
    throw new Error('Google Drive tidak mengembalikan session URI resumable upload.');
  }

  let offset = 0;
  while (offset < blob.size) {
    const end = Math.min(offset + DEFAULT_CHUNK_SIZE, blob.size);
    const chunk = blob.slice(offset, end);

    let chunkRes = null;
    let lastChunkErr = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        chunkRes = await fetch(uploadSessionUri, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType || blob.type || 'application/octet-stream',
            'Content-Length': String(chunk.size),
            'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}`
          },
          body: chunk
        });
        if (chunkRes.status === 200 || chunkRes.status === 201 || chunkRes.status === 308) {
          lastChunkErr = null;
          break;
        }
        if (chunkRes.status === 401 || chunkRes.status === 403 || chunkRes.status === 404) {
          const txt = await chunkRes.text();
          const err = new Error(`Chunk upload gagal (${chunkRes.status}): ${txt.slice(0, 200)}`);
          err.status = chunkRes.status;
          throw err;
        }
        lastChunkErr = new Error(`Chunk retry status ${chunkRes.status}`);
      } catch (e) {
        lastChunkErr = e;
        if (e?.status === 401 || e?.status === 403 || e?.status === 404) throw e;
      }
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }

    if (lastChunkErr || !chunkRes) {
      throw lastChunkErr || new Error('Chunk upload gagal setelah retry.');
    }

    if (chunkRes.status === 200 || chunkRes.status === 201) {
      if (typeof onChunkProgress === 'function') onChunkProgress(blob.size, blob.size);
      return chunkRes.json();
    }

    const rangeHeader = chunkRes.headers.get('Range');
    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=0-(\d+)/);
      offset = match ? Number(match[1]) + 1 : end;
    } else {
      offset = end;
    }

    if (typeof onChunkProgress === 'function') onChunkProgress(offset, blob.size);
  }

  throw new Error('Resumable upload selesai tanpa respons metadata file.');
}

export async function uploadFileAsOwner(
  token,
  parentFolderId,
  fileOrBase64,
  fileName,
  mimeType,
  ownerEmail = '',
  onChunkProgress = null
) {
  const blob =
    fileOrBase64 instanceof Blob
      ? fileOrBase64
      : base64ToBlob(fileOrBase64, mimeType || 'application/octet-stream');

  if (blob.size >= RESUMABLE_THRESHOLD_BYTES) {
    return uploadFileResumableChunked(
      token,
      parentFolderId,
      blob,
      fileName,
      mimeType,
      ownerEmail,
      onChunkProgress
    );
  }

  const metadata = {
    name: fileName,
    parents: [parentFolderId],
    description: ownerEmail ? `Owner: ${ownerEmail}` : undefined
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, fileName);

  const res = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,webViewLink,owners(emailAddress,displayName)&supportsAllDrives=true`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form
    }
  );
  if (!res.ok) {
    const txt = await res.text();
    const err = new Error(`Upload Drive gagal (${res.status}): ${txt.slice(0, 220)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function updateDriveFileDirect(token, fileId, { newName = '', targetFolderId = '' }) {
  const body = {};
  if (newName) body.name = String(newName).trim();

  let query = `fields=id,name,size,webViewLink,parents&supportsAllDrives=true`;
  if (targetFolderId) {
    const current = await driveJson(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=parents&supportsAllDrives=true`,
      token
    );
    const prevParents = (current.parents || []).join(',');
    if (prevParents) {
      query += `&addParents=${encodeURIComponent(targetFolderId)}&removeParents=${encodeURIComponent(prevParents)}`;
    } else {
      query += `&addParents=${encodeURIComponent(targetFolderId)}`;
    }
  }

  return driveJson(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${query}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

export async function trashDriveFileDirect(token, fileId) {
  return driveJson(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    token,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true })
    }
  );
}

export async function resetDriveContentsDirect(token, rootFolderId) {
  let deletedFilesCount = 0;
  let deletedFoldersCount = 0;
  let pageToken = '';

  do {
    const q = encodeURIComponent(`'${rootFolderId}' in parents and trashed = false`);
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const data = await driveJson(
      `${DRIVE_API_BASE}/files?q=${q}&pageSize=200&fields=nextPageToken,files(id,mimeType)&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`,
      token
    );

    for (const item of data.files || []) {
      await trashDriveFileDirect(token, item.id);
      if (item.mimeType === 'application/vnd.google-apps.folder') deletedFoldersCount++;
      else deletedFilesCount++;
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);

  return {
    status: 'success',
    deletedFilesCount,
    deletedFoldersCount
  };
}