import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  DownloadProgressEvent,
  GbCategory,
  GbFileEntry,
  GbModDetail,
  GbModSummary,
  ModItem,
} from '../../src/shared/types';
import { SILVERIUM_BRANDING } from '../../src/shared/branding';
import { ensureDirSync, getTempDir } from './storage';
import { installModArchive } from './modManager';

const GB_API_BASE = 'https://gamebanana.com/apiv11';
const GAME_ID = SILVERIUM_BRANDING.gameBananaGameId; // 24145 (Silver Palace)

const GB_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': `Silverium/${SILVERIUM_BRANDING.version} (Silver Palace Mod Hub)`,
};

const CATEGORIES_CACHE_TTL_MS = 120_000;
const DETAIL_CACHE_TTL_MS = 180_000;

let categoriesCache: { expiresAt: number; items: GbCategory[] } | null = null;
const detailCache = new Map<number, { expiresAt: number; detail: GbModDetail }>();

interface RawGbImage {
  _sBaseUrl?: string;
  _sFile?: string;
  _sFile530?: string;
  _sFile220?: string;
  _sFile100?: string;
}

interface RawGbSubmitter {
  _sName?: string;
  _sAvatarUrl?: string;
  _sHdAvatarUrl?: string;
}

interface RawGbCategoryRef {
  _idRow?: number;
  _sName?: string;
  _nItemCount?: number;
  _nCategoryCount?: number;
  _sUrl?: string;
  _sIconUrl?: string;
}

interface RawGbRecord {
  _idRow?: number;
  _sName?: string;
  _sProfileUrl?: string;
  _aPreviewMedia?: { _aImages?: RawGbImage[] };
  _aSubmitter?: RawGbSubmitter;
  _aRootCategory?: RawGbCategoryRef;
  _aCategory?: RawGbCategoryRef;
  _aSubCategory?: RawGbCategoryRef;
  _nLikeCount?: number;
  _nViewCount?: number;
  _nPostCount?: number;
  _tsDateAdded?: number;
  _tsDateModified?: number;
  _tsDateUpdated?: number;
  _bHasContentRatings?: boolean;
  _bIsNsfw?: boolean;
  _bWasFeatured?: boolean;
  _bHasFiles?: boolean;
  _sVersion?: string;
  _sText?: string;
  _aFiles?: Array<{
    _idRow?: number;
    _sFile?: string;
    _nFilesize?: number;
    _sDownloadUrl?: string;
    _nDownloadCount?: number;
    _sMd5Checksum?: string;
    _sAvResult?: string;
    _tsDateAdded?: number;
    _sDescription?: string;
  }>;
}

function extractImages(raw: RawGbRecord, preferFullRes = false): string[] {
  const imgs = raw._aPreviewMedia?._aImages || [];
  const urls: string[] = [];
  for (const img of imgs) {
    const base = img._sBaseUrl;
    const file = preferFullRes
      ? img._sFile || img._sFile530 || img._sFile220
      : img._sFile530 || img._sFile || img._sFile220;
    if (base && file) {
      urls.push(`${base}/${file}`);
    }
  }
  return urls;
}

function mapModSummary(raw: RawGbRecord, preferFullRes = false): GbModSummary {
  const images = extractImages(raw, preferFullRes);
  const rootCatId = Number(raw._aRootCategory?._idRow || 0) || undefined;
  const subCatRef = raw._aSubCategory || raw._aCategory;
  const subCatId = Number(subCatRef?._idRow || 0) || undefined;
  const subCatName = subCatRef?._sName || undefined;
  const rootCatName = raw._aRootCategory?._sName || raw._aCategory?._sName || 'Mods';
  return {
    id: Number(raw._idRow || 0),
    name: raw._sName || 'Untitled Mod',
    profileUrl: raw._sProfileUrl || `https://gamebanana.com/mods/${raw._idRow || 0}`,
    thumbnailUrl: images[0],
    images,
    authorName: raw._aSubmitter?._sName || 'Unknown Creator',
    authorAvatar: raw._aSubmitter?._sAvatarUrl || raw._aSubmitter?._sHdAvatarUrl,
    categoryName: rootCatName,
    rootCategoryId: rootCatId,
    subCategoryId: subCatId && subCatId !== rootCatId ? subCatId : subCatId,
    subCategoryName:
      subCatName && subCatName.toLowerCase() !== rootCatName.toLowerCase()
        ? subCatName
        : undefined,
    likeCount: Number(raw._nLikeCount || 0),
    viewCount: Number(raw._nViewCount || 0),
    postCount: Number(raw._nPostCount || 0),
    dateAdded: Number(raw._tsDateAdded || 0),
    dateModified: Number(raw._tsDateUpdated || raw._tsDateModified || raw._tsDateAdded || 0),
    isNsfw: Boolean(raw._bIsNsfw || raw._bHasContentRatings),
    wasFeatured: Boolean(raw._bWasFeatured),
    hasFiles: raw._bHasFiles !== false,
    version: raw._sVersion || undefined,
  };
}

function sortModSummaries(items: GbModSummary[], sort?: string): GbModSummary[] {
  const rawSort = (sort || '').toLowerCase();
  if (rawSort.includes('liked') || rawSort === 'top') {
    return [...items].sort((a, b) => b.likeCount - a.likeCount);
  }
  if (rawSort.includes('viewed')) {
    return [...items].sort((a, b) => b.viewCount - a.viewCount);
  }
  if (rawSort.includes('newest') || rawSort === 'new') {
    return [...items].sort((a, b) => b.dateAdded - a.dateAdded);
  }
  if (rawSort.includes('modified') || rawSort.includes('updated')) {
    return [...items].sort((a, b) => b.dateModified - a.dateModified);
  }
  return items;
}

export async function gbGetCategories(forceRefresh = false): Promise<GbCategory[]> {
  if (!forceRefresh && categoriesCache && categoriesCache.expiresAt > Date.now()) {
    return categoriesCache.items;
  }

  try {
    const url = `${GB_API_BASE}/Game/${GAME_ID}/ProfilePage`;
    const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return categoriesCache?.items || [];
    const data = (await res.json()) as {
      _aModRootCategories?: RawGbCategoryRef[];
    };
    const rawRoots = data._aModRootCategories || [];

    const mapped = await Promise.all(
      rawRoots.map(async (c): Promise<GbCategory> => {
        const catId = Number(c._idRow || 0);
        const childCount = Number(c._nCategoryCount || 0);
        let children: GbCategory[] | undefined;

        if (catId > 0 && childCount > 0) {
          try {
            const subUrl = `${GB_API_BASE}/Mod/Categories?_idCategoryRow=${catId}&_sSort=a_to_z&_bShowEmpty=true`;
            const subRes = await fetch(subUrl, {
              headers: GB_HEADERS,
              signal: AbortSignal.timeout(10000),
            });
            if (subRes.ok) {
              const subData = (await subRes.json()) as RawGbCategoryRef[];
              if (Array.isArray(subData)) {
                children = subData
                  .filter((s) => Number(s._idRow || 0) > 0)
                  .map((s) => ({
                    id: Number(s._idRow || 0),
                    name: s._sName || 'Category',
                    itemCount: Number(s._nItemCount || 0),
                    url: s._sUrl,
                    parentId: catId,
                    iconUrl: s._sIconUrl || undefined,
                  }));
              }
            }
          } catch {
            // keep root category even if subcategory fetch fails transiently
          }
        }

        return {
          id: catId,
          name: c._sName || 'Category',
          itemCount: Number(c._nItemCount || 0),
          url: c._sUrl,
          children,
        };
      })
    );

    if (mapped.length > 0) {
      categoriesCache = { expiresAt: Date.now() + CATEGORIES_CACHE_TTL_MS, items: mapped };
    }
    return mapped;
  } catch {
    return categoriesCache?.items || [];
  }
}

async function fetchCategoryRecordsPage(
  categoryId: number,
  page: number,
  perPage: number,
  sort?: string
): Promise<{
  items: GbModSummary[];
  total: number;
  isComplete: boolean;
}> {
  const qs = new URLSearchParams({
    _nPage: String(page),
    _nPerpage: String(perPage),
  });
  qs.set('_aFilters[Generic_Category]', String(categoryId));
  // GameBanana API v11 /Mod/Index rejects _sSort=Generic_Default with HTTP 400
  if (sort && sort !== 'Generic_Default') {
    qs.set('_sSort', sort);
  }
  const url = `${GB_API_BASE}/Mod/Index?${qs.toString()}`;
  const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    return { items: [], total: 0, isComplete: true };
  }
  const data = (await res.json()) as {
    _aRecords?: RawGbRecord[];
    _aMetadata?: {
      _nRecordCount?: number;
      _bIsComplete?: boolean;
    };
  };
  const records = Array.isArray(data._aRecords) ? data._aRecords : [];
  const items = records.map((r) => mapModSummary(r)).filter((m) => m.id > 0);
  const total = Number(data._aMetadata?._nRecordCount ?? items.length);
  const isComplete = Boolean(data._aMetadata?._bIsComplete ?? items.length < perPage);
  return { items, total, isComplete };
}

export async function gbGetFeed(params: {
  page?: number;
  perPage?: number;
  sort?: string;
  categoryId?: number;
  search?: string;
}): Promise<{
  items: GbModSummary[];
  total: number;
  page: number;
  isComplete: boolean;
}> {
  const page = Math.max(1, params.page || 1);
  const perPage = Math.min(50, Math.max(1, params.perPage || 20));
  const search = params.search?.trim();

  try {
    // Case 1: Both categoryId and search query are set.
    // GameBanana /Mod/Index rejects Generic_Name and /Util/Search/Results ignores categoryId.
    if (params.categoryId && params.categoryId > 0 && search) {
      const needle = search.toLowerCase();
      const firstPage = await fetchCategoryRecordsPage(params.categoryId, 1, 50, params.sort);
      let combined = [...firstPage.items];
      if (!firstPage.isComplete) {
        const secondPage = await fetchCategoryRecordsPage(params.categoryId, 2, 50, params.sort);
        const seen = new Set(combined.map((item) => item.id));
        for (const item of secondPage.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            combined.push(item);
          }
        }
      }
      const filtered = sortModSummaries(
        combined.filter((item) => {
          const hay = `${item.name} ${item.authorName} ${item.categoryName} ${item.subCategoryName || ''}`.toLowerCase();
          return hay.includes(needle);
        }),
        params.sort
      );
      const start = (page - 1) * perPage;
      const sliced = filtered.slice(start, start + perPage);
      return {
        items: sliced,
        total: filtered.length,
        page,
        isComplete: start + perPage >= filtered.length,
      };
    }

    // Case 2: Specific category or character subcategory without search query.
    if (params.categoryId && params.categoryId > 0) {
      const res = await fetchCategoryRecordsPage(params.categoryId, page, perPage, params.sort);
      return { ...res, page };
    }

    // Case 3: Global text search across Silver Palace mods.
    let url: string;
    if (search) {
      const qs = new URLSearchParams({
        _sModelName: 'Mod',
        _idGameRow: String(GAME_ID),
        _sSearchString: search,
        _nPage: String(page),
      });
      url = `${GB_API_BASE}/Util/Search/Results?${qs.toString()}`;
    } else if (
      params.sort &&
      [
        'Generic_MostLiked',
        'Generic_MostDownloaded',
        'Generic_MostViewed',
        'Generic_Newest',
        'Generic_LatestModified',
      ].includes(params.sort)
    ) {
      // Case 4a: Unfiltered global feed with server-side sort across the entire game.
      const qs = new URLSearchParams({
        _nPage: String(page),
        _nPerpage: String(perPage),
      });
      qs.set('_aFilters[Generic_Game]', String(GAME_ID));
      qs.set('_sSort', params.sort);
      url = `${GB_API_BASE}/Mod/Index?${qs.toString()}`;
    } else {
      // Case 4b: Default unfiltered Silver Palace subfeed.
      const qs = new URLSearchParams({
        _nPage: String(page),
        _nPerpage: String(perPage),
        _csvModelInclusions: 'Mod',
        _sSort: 'default',
      });
      url = `${GB_API_BASE}/Game/${GAME_ID}/Subfeed?${qs.toString()}`;
    }

    const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(12000) });
    if (!res.ok) {
      return { items: [], total: 0, page, isComplete: true };
    }
    const data = (await res.json()) as {
      _aRecords?: RawGbRecord[];
      _aMetadata?: {
        _nRecordCount?: number;
        _bIsComplete?: boolean;
      };
    };

    const records = Array.isArray(data._aRecords) ? data._aRecords : [];
    const items = sortModSummaries(
      records.map((r) => mapModSummary(r)).filter((m) => m.id > 0),
      search ? params.sort : undefined
    );
    const total = Number(data._aMetadata?._nRecordCount ?? items.length);
    const isComplete = Boolean(data._aMetadata?._bIsComplete ?? items.length < perPage);

    return { items, total, page, isComplete };
  } catch {
    return { items: [], total: 0, page, isComplete: true };
  }
}

export async function gbGetGameModIndexSnapshot(
  maxPages = 3
): Promise<Map<number, { dateModified: number; version?: string; subCategoryName?: string }>> {
  const indexMap = new Map<
    number,
    { dateModified: number; version?: string; subCategoryName?: string }
  >();
  for (let page = 1; page <= maxPages; page++) {
    try {
      const qs = new URLSearchParams({
        _nPage: String(page),
        _nPerpage: '50',
      });
      qs.set('_aFilters[Generic_Game]', String(GAME_ID));
      qs.set('_sSort', 'Generic_LatestModified');
      const res = await fetch(`${GB_API_BASE}/Mod/Index?${qs.toString()}`, {
        headers: GB_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) break;
      const data = (await res.json()) as {
        _aRecords?: RawGbRecord[];
        _aMetadata?: { _bIsComplete?: boolean };
      };
      const records = Array.isArray(data._aRecords) ? data._aRecords : [];
      for (const r of records) {
        const id = Number(r._idRow || 0);
        if (id > 0) {
          indexMap.set(id, {
            dateModified: Number(r._tsDateUpdated || r._tsDateModified || r._tsDateAdded || 0),
            version: r._sVersion || undefined,
            subCategoryName: r._aSubCategory?._sName || r._aCategory?._sName || undefined,
          });
        }
      }
      if (data._aMetadata?._bIsComplete || records.length < 50) break;
    } catch {
      break;
    }
  }
  return indexMap;
}

export async function gbGetModDetail(
  modId: number,
  forceRefresh = false
): Promise<GbModDetail> {
  if (!forceRefresh) {
    const cached = detailCache.get(modId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.detail;
    }
  }

  const url = `${GB_API_BASE}/Mod/${modId}/ProfilePage`;
  const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    throw new Error(`GameBanana API returned HTTP ${res.status} for mod #${modId}`);
  }
  const raw = (await res.json()) as RawGbRecord;
  const summary = mapModSummary(raw, true);
  const files: GbFileEntry[] = (raw._aFiles || []).map((f) => ({
    id: Number(f._idRow || 0),
    fileName: f._sFile || `mod_${modId}.zip`,
    filesize: Number(f._nFilesize || 0),
    downloadUrl: f._sDownloadUrl || `https://gamebanana.com/dl/${f._idRow || 0}`,
    downloadCount: Number(f._nDownloadCount || 0),
    md5: f._sMd5Checksum,
    avResult: f._sAvResult,
    dateAdded: Number(f._tsDateAdded || 0),
    description: f._sDescription || undefined,
  }));

  const detail: GbModDetail = {
    ...summary,
    descriptionHtml: raw._sText || '',
    files,
  };
  detailCache.set(modId, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, detail });
  return detail;
}

export async function gbDownloadArchiveToTemp(
  params: {
    modId: number;
    fileId: number;
    downloadUrl: string;
    fileName: string;
    modName: string;
  },
  onProgress: (event: DownloadProgressEvent) => void
): Promise<string> {
  const tempDir = getTempDir();
  ensureDirSync(tempDir);
  const safeFile = params.fileName.replace(/[<>:"/\\|?*]/g, '_');
  const tempFilePath = path.join(tempDir, `gb-${params.modId}-${params.fileId}-${safeFile}`);

  const emit = (
    percent: number,
    status: DownloadProgressEvent['status'],
    error?: string
  ) => {
    onProgress({
      modId: params.modId,
      fileId: params.fileId,
      modName: params.modName,
      percent,
      status,
      error,
    });
  };

  emit(2, 'downloading');
  const res = await fetch(params.downloadUrl, {
    headers: { 'User-Agent': GB_HEADERS['User-Agent'] },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed with HTTP ${res.status}`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const fileStream = fs.createWriteStream(tempFilePath);
  const reader = res.body.getReader();
  let receivedBytes = 0;
  let lastEmitTime = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      fileStream.write(Buffer.from(value));
      receivedBytes += value.byteLength;
      const now = Date.now();
      if (now - lastEmitTime > 120) {
        lastEmitTime = now;
        const pct =
          totalBytes > 0
            ? Math.min(85, Math.round((receivedBytes / totalBytes) * 85))
            : Math.min(80, Math.round(receivedBytes / 102400));
        emit(pct, 'downloading');
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    fileStream.end(() => resolve());
    fileStream.on('error', reject);
  });

  return tempFilePath;
}

export async function gbDownloadAndInstall(
  params: {
    modId: number;
    fileId: number;
    downloadUrl: string;
    fileName: string;
    modName: string;
    authorName?: string;
    thumbnailUrl?: string;
    characterId?: string;
    descriptionHtml?: string;
    version?: string;
    isMultiFileVariant?: boolean;
    categoryName?: string;
    subCategoryName?: string;
    fileDateAdded?: number;
    profileUrl?: string;
    images?: string[];
  },
  onProgress: (event: DownloadProgressEvent) => void
): Promise<ModItem> {
  let tempFilePath = '';
  const emit = (
    percent: number,
    status: DownloadProgressEvent['status'],
    error?: string
  ) => {
    onProgress({
      modId: params.modId,
      fileId: params.fileId,
      modName: params.modName,
      percent,
      status,
      error,
    });
  };

  try {
    tempFilePath = await gbDownloadArchiveToTemp(
      {
        modId: params.modId,
        fileId: params.fileId,
        downloadUrl: params.downloadUrl,
        fileName: params.fileName,
        modName: params.modName,
      },
      onProgress
    );

    let detailSnapshot: GbModDetail | undefined;
    if (params.modId > 0) {
      try {
        detailSnapshot = await gbGetModDetail(params.modId);
      } catch {
        // non-fatal best-effort metadata fetch
      }
    }

    const descriptionHtml = params.descriptionHtml || detailSnapshot?.descriptionHtml;
    const rawVersion = detailSnapshot?.version || params.version;
    let version = rawVersion;
    if (!version) {
      const vm = params.fileName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
      if (vm) version = `v${vm[1]}`;
    } else if (!/^v/i.test(version)) {
      version = `v${version}`;
    }

    const matchedFile = detailSnapshot?.files.find((f) => f.id === params.fileId);
    const categoryHint =
      detailSnapshot?.subCategoryName ||
      params.subCategoryName ||
      detailSnapshot?.categoryName ||
      params.categoryName;

    let resolvedModName = params.modName;
    if (params.isMultiFileVariant) {
      const fileStem = path
        .basename(params.fileName, path.extname(params.fileName))
        .replace(/[_-]+/g, ' ')
        .trim();
      const baseNorm = params.modName.toLowerCase().replace(/[^a-z0-9]/g, '');
      const stemNorm = fileStem.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (fileStem && stemNorm !== baseNorm) {
        resolvedModName = `${params.modName} (${fileStem.slice(0, 32)})`;
      }
    }

    emit(88, 'extracting');
    const installed = await installModArchive(tempFilePath, params.characterId, {
      modName: resolvedModName,
      authorName: params.authorName || detailSnapshot?.authorName,
      gbModId: params.modId,
      gbFileId: params.fileId,
      gbFileName: params.fileName,
      gbFileDateAdded: matchedFile?.dateAdded || params.fileDateAdded,
      gbVersion: rawVersion,
      gbProfileUrl: detailSnapshot?.profileUrl || params.profileUrl,
      categoryHint,
      gbDetailSnapshot: detailSnapshot,
      thumbnailUrl: params.thumbnailUrl || detailSnapshot?.thumbnailUrl || params.images?.[0],
      version,
      descriptionHtml,
    });

    emit(100, 'installed');
    return installed;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit(0, 'error', message);
    throw err;
  } finally {
    try {
      if (tempFilePath && fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
  }
}
