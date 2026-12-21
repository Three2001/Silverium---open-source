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
  'User-Agent': 'Silverium/1.0.0 (Silver Palace Mod Hub)',
};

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

interface RawGbRecord {
  _idRow?: number;
  _sName?: string;
  _sProfileUrl?: string;
  _aPreviewMedia?: { _aImages?: RawGbImage[] };
  _aSubmitter?: RawGbSubmitter;
  _aRootCategory?: { _sName?: string };
  _aCategory?: { _sName?: string };
  _nLikeCount?: number;
  _nViewCount?: number;
  _nPostCount?: number;
  _tsDateAdded?: number;
  _tsDateModified?: number;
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
  }>;
}

function extractImages(raw: RawGbRecord): string[] {
  const imgs = raw._aPreviewMedia?._aImages || [];
  const urls: string[] = [];
  for (const img of imgs) {
    const base = img._sBaseUrl;
    const file = img._sFile530 || img._sFile || img._sFile220;
    if (base && file) {
      urls.push(`${base}/${file}`);
    }
  }
  return urls;
}

function mapModSummary(raw: RawGbRecord): GbModSummary {
  const images = extractImages(raw);
  return {
    id: Number(raw._idRow || 0),
    name: raw._sName || 'Untitled Mod',
    profileUrl: raw._sProfileUrl || `https://gamebanana.com/mods/${raw._idRow || 0}`,
    thumbnailUrl: images[0],
    images,
    authorName: raw._aSubmitter?._sName || 'Unknown Creator',
    authorAvatar: raw._aSubmitter?._sAvatarUrl || raw._aSubmitter?._sHdAvatarUrl,
    categoryName: raw._aRootCategory?._sName || raw._aCategory?._sName || 'Mods',
    likeCount: Number(raw._nLikeCount || 0),
    viewCount: Number(raw._nViewCount || 0),
    postCount: Number(raw._nPostCount || 0),
    dateAdded: Number(raw._tsDateAdded || 0),
    dateModified: Number(raw._tsDateModified || raw._tsDateAdded || 0),
    isNsfw: Boolean(raw._bIsNsfw || raw._bHasContentRatings),
    wasFeatured: Boolean(raw._bWasFeatured),
    hasFiles: raw._bHasFiles !== false,
    version: raw._sVersion || undefined,
  };
}

export async function gbGetCategories(): Promise<GbCategory[]> {
  try {
    const url = `${GB_API_BASE}/Game/${GAME_ID}/ProfilePage`;
    const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      _aModRootCategories?: Array<{
        _idRow?: number;
        _sName?: string;
        _nItemCount?: number;
        _sUrl?: string;
      }>;
    };
    const cats = data._aModRootCategories || [];
    return cats.map((c) => ({
      id: Number(c._idRow || 0),
      name: c._sName || 'Category',
      itemCount: Number(c._nItemCount || 0),
      url: c._sUrl,
    }));
  } catch {
    return [];
  }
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
    let url: string;
    if (search) {
      const qs = new URLSearchParams({
        _sModelName: 'Mod',
        _idGameRow: String(GAME_ID),
        _sSearchString: search,
        _nPage: String(page),
      });
      url = `${GB_API_BASE}/Util/Search/Results?${qs.toString()}`;
    } else if (params.categoryId && params.categoryId > 0) {
      const qs = new URLSearchParams({
        _nPage: String(page),
        _nPerpage: String(perPage),
      });
      qs.set('_aFilters[Generic_Category]', String(params.categoryId));
      // GameBanana API v11 /Mod/Index rejects _sSort=Generic_Default with HTTP 400
      if (params.sort && params.sort !== 'Generic_Default') {
        qs.set('_sSort', params.sort);
      }
      url = `${GB_API_BASE}/Mod/Index?${qs.toString()}`;
    } else {
      const qs = new URLSearchParams({
        _nPage: String(page),
        _nPerpage: String(perPage),
        _csvModelInclusions: 'Mod',
      });
      const rawSort = (params.sort || '').toLowerCase();
      let subfeedSort: 'default' | 'new' | 'updated' = 'default';
      if (rawSort === 'new' || rawSort === 'newest' || rawSort.includes('newest')) {
        subfeedSort = 'new';
      } else if (rawSort === 'updated' || rawSort.includes('updated')) {
        subfeedSort = 'updated';
      }
      qs.set('_sSort', subfeedSort);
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
    const items = records.map(mapModSummary).filter((m) => m.id > 0);
    const rawSort = (params.sort || '').toLowerCase();
    if (rawSort.includes('liked') || rawSort === 'top') {
      items.sort((a, b) => b.likeCount - a.likeCount);
    } else if (rawSort.includes('viewed')) {
      items.sort((a, b) => b.viewCount - a.viewCount);
    }
    const total = Number(data._aMetadata?._nRecordCount ?? items.length);
    const isComplete = Boolean(data._aMetadata?._bIsComplete ?? items.length < perPage);

    return { items, total, page, isComplete };
  } catch {
    return { items: [], total: 0, page, isComplete: true };
  }
}

export async function gbGetModDetail(modId: number): Promise<GbModDetail> {
  const url = `${GB_API_BASE}/Mod/${modId}/ProfilePage`;
  const res = await fetch(url, { headers: GB_HEADERS, signal: AbortSignal.timeout(12000) });
  if (!res.ok) {
    throw new Error(`GameBanana API returned HTTP ${res.status} for mod #${modId}`);
  }
  const raw = (await res.json()) as RawGbRecord;
  const summary = mapModSummary(raw);
  const files: GbFileEntry[] = (raw._aFiles || []).map((f) => ({
    id: Number(f._idRow || 0),
    fileName: f._sFile || `mod_${modId}.zip`,
    filesize: Number(f._nFilesize || 0),
    downloadUrl: f._sDownloadUrl || `https://gamebanana.com/dl/${f._idRow || 0}`,
    downloadCount: Number(f._nDownloadCount || 0),
    md5: f._sMd5Checksum,
    avResult: f._sAvResult,
    dateAdded: Number(f._tsDateAdded || 0),
  }));

  return {
    ...summary,
    descriptionHtml: raw._sText || '',
    files,
  };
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
  },
  onProgress: (event: DownloadProgressEvent) => void
): Promise<ModItem> {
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

  try {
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

    let descriptionHtml = params.descriptionHtml;
    let version = params.version;
    if ((!descriptionHtml || !version) && params.modId > 0) {
      try {
        const detRes = await fetch(`${GB_API_BASE}/Mod/${params.modId}/ProfilePage`, {
          headers: GB_HEADERS,
          signal: AbortSignal.timeout(6000),
        });
        if (detRes.ok) {
          const detRaw = (await detRes.json()) as RawGbRecord;
          if (!descriptionHtml && detRaw._sText) descriptionHtml = detRaw._sText;
          if (!version && detRaw._sVersion) version = detRaw._sVersion;
        }
      } catch {
        // non-fatal best-effort metadata fetch
      }
    }

    if (!version) {
      const vm = params.fileName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
      if (vm) version = `v${vm[1]}`;
    } else if (!/^v/i.test(version)) {
      version = `v${version}`;
    }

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
      authorName: params.authorName,
      gbModId: params.modId,
      thumbnailUrl: params.thumbnailUrl,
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
      if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
  }
}
