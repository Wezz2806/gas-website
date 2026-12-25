import type React from 'react';

const TEST_IMAGE_FALLBACK_MAP: Record<string, string> = {
  '/uploads/test/kasus1_sampah_plastik.jpg': '/test/kasus1_sampah_plastik.jpg',
  '/uploads/test/kasus1_alur_mikroplastik.png': '/test/kasus1_alur_mikroplastik.png',
  '/uploads/test/kasus2_busa_sungai.jpg': '/test/kasus2_busa_sungai.jpg',
  '/uploads/test/kasus2_alur_eutrofikasi.png': '/test/kasus2_alur_eutrofikasi.png',
  '/uploads/test/kasus3_penggunaan_pestisida.jpg': '/test/kasus3_penggunaan_pestisida.jpg',
  '/uploads/test/kasus3_tren_pestisida.png': '/test/kasus3_tren_pestisida.png',
  '/uploads/test/kasus4_pabrik_gas.jpg': '/test/kasus4_pabrik_gas.jpg',
  '/uploads/test/kasus5_proses_pembakaran.png': '/test/kasus5_proses_pembakaran.png',
  '/uploads/test/kasus5_energi_perubahan_iklim.png': '/test/kasus5_energi_perubahan_iklim.png',
};

export function getTestImageFallback(path: string | null | undefined): string {
  if (!path) return '';
  const cleanPath = path.trim();
  if (TEST_IMAGE_FALLBACK_MAP[cleanPath]) {
    return TEST_IMAGE_FALLBACK_MAP[cleanPath];
  }
  const baseName = cleanPath.split('/').pop()?.split('?')[0] || '';
  if (baseName) {
    const byName = TEST_IMAGE_FALLBACK_MAP[`/uploads/test/${baseName}`];
    if (byName) return byName;
  }
  return '';
}

const CLOUDINARY_UPLOAD_RE =
  /^(https?:\/\/res\.cloudinary\.com\/[^/]+\/(?:image|video)\/upload\/)(.+)$/i;

/**
 * Injects Cloudinary automatic format & quality delivery params (`f_auto,q_auto`)
 * on untransformed upload URLs to reduce egress without altering non-Cloudinary URLs.
 */
export function optimizeCloudinaryUrl(url: string | null | undefined): string {
  if (!url) return '';
  const clean = url.trim();
  if (!clean) return '';

  const match = clean.match(CLOUDINARY_UPLOAD_RE);
  if (!match) return clean;

  const [, prefix, rest] = match;
  const firstSeg = rest.split('/')[0] || '';
  const hasTransform =
    !/^v\d+$/.test(firstSeg) && /(?:^|,)(?:f|q|w|h|c|fl|vc|br|ac|so|eo|du)_/.test(firstSeg);
  if (hasTransform) return clean;

  return `${prefix}f_auto,q_auto/${rest}`;
}

/**
 * Resolves image URLs from Cloudinary, static public assets (/test/*, /*.jpg),
 * or legacy /uploads/* paths (falling back cleanly to /test/* where available).
 */
export function getImageUrl(path: string | null | undefined): string {
  if (!path) return '';
  const cleanPath = path.trim();
  if (!cleanPath) return '';

  if (
    cleanPath.startsWith('http://') ||
    cleanPath.startsWith('https://') ||
    cleanPath.startsWith('blob:') ||
    cleanPath.startsWith('data:')
  ) {
    return optimizeCloudinaryUrl(cleanPath);
  }

  if (cleanPath.startsWith('./')) {
    return cleanPath.substring(1);
  }

  const testFallback = getTestImageFallback(cleanPath);
  if (testFallback && cleanPath.startsWith('/uploads/test/')) {
    return testFallback;
  }

  if (cleanPath.startsWith('/uploads/')) {
    return '';
  }

  return cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
}

export function handleImageError(
  e: React.SyntheticEvent<HTMLImageElement, Event>,
  originalPath?: string
): void {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied === '1') {
    img.style.display = 'none';
    return;
  }
  img.dataset.fallbackApplied = '1';

  const fallback = getTestImageFallback(originalPath || img.getAttribute('src'));
  if (fallback && img.getAttribute('src') !== fallback) {
    img.src = fallback;
    return;
  }

  img.style.display = 'none';
}
