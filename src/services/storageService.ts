import { DOCUMENTS_BUCKET, invokeEdgeFunction, supabase } from '../lib/supabase';

export type CloudinaryPurpose = 'video' | 'avatar' | 'image' | 'test' | 'attachment';

export interface CloudinarySignPayload {
  cloud_name: string;
  api_key: string;
  timestamp: number;
  signature: string;
  folder: string;
  public_id: string;
  resource_type: 'video' | 'image';
}

export interface UploadedMediaResult {
  secureUrl: string;
  publicId: string;
  resourceType: 'video' | 'image';
}

/**
 * Mengunggah media (video / gambar) langsung ke Cloudinary menggunakan tanda tangan aman dari Edge Function.
 */
export async function uploadToCloudinary(
  purpose: CloudinaryPurpose,
  file: File,
  onProgress?: (percent: number) => void
): Promise<UploadedMediaResult> {
  const signed = await invokeEdgeFunction<CloudinarySignPayload>('cloudinary-sign', {
    purpose,
    filename: file.name,
    fileSize: file.size,
  });

  return await new Promise<UploadedMediaResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file);
    formData.append('api_key', signed.api_key);
    formData.append('timestamp', String(signed.timestamp));
    formData.append('signature', signed.signature);
    formData.append('folder', signed.folder);
    formData.append('public_id', signed.public_id);

    xhr.open(
      'POST',
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloud_name)}/${signed.resource_type}/upload`,
      true
    );

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) {
          onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        }
      };
    }

    xhr.onload = () => {
      try {
        const res = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && res.secure_url && res.public_id) {
          if (onProgress) onProgress(100);
          resolve({
            secureUrl: res.secure_url,
            publicId: res.public_id,
            resourceType: signed.resource_type,
          });
        } else {
          reject(new Error(res?.error?.message || `Gagal mengunggah file ke Cloudinary (${xhr.status}).`));
        }
      } catch {
        reject(new Error(`Respon Cloudinary tidak valid (${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah ke Cloudinary.'));
    xhr.send(formData);
  });
}

/**
 * Menghapus aset dari Cloudinary lewat Edge Function yang terotorisasi.
 */
export async function deleteFromCloudinary(
  publicId: string | null | undefined,
  resourceType: 'video' | 'image' | 'raw' = 'video'
): Promise<void> {
  if (!publicId) return;
  await invokeEdgeFunction('cloudinary-delete', {
    public_id: publicId,
    resource_type: resourceType,
  });
}

/**
 * Mengunggah dokumen (PDF, DOCX, PPTX, ZIP, dll.) ke Supabase Storage bucket privat `documents`.
 */
export async function uploadDocument(objectPath: string, file: File): Promise<string> {
  const { data, error } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(objectPath, file, {
      cacheControl: '3600',
      upsert: true,
      contentType: file.type || undefined,
    });

  if (error || !data) {
    throw new Error(error?.message || 'Gagal mengunggah dokumen ke Supabase Storage.');
  }

  return data.path;
}

/**
 * Menghapus satu atau beberapa dokumen dari bucket privat `documents`.
 */
export async function removeDocuments(paths: Array<string | null | undefined>): Promise<void> {
  const valid = paths.filter((p): p is string => Boolean(p && p.trim()));
  if (valid.length === 0) return;
  const { error } = await supabase.storage.from(DOCUMENTS_BUCKET).remove(valid);
  if (error) {
    console.warn('Gagal menghapus dokumen Storage:', error.message);
  }
}

/**
 * Membuat Signed URL sementara untuk pratinjau atau unduhan dokumen di bucket privat `documents`.
 */
export async function getDocumentSignedUrl(
  objectPath: string,
  downloadFilename?: string,
  expiresInSeconds = 300
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .createSignedUrl(
      objectPath,
      expiresInSeconds,
      downloadFilename ? { download: downloadFilename } : undefined
    );

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Berkas dokumen tidak ditemukan atau belum diunggah.');
  }

  return data.signedUrl;
}

/**
 * Membuka atau mengunduh dokumen Storage (atau URL eksternal legacy) di browser.
 */
export async function openOrDownloadDocument(
  pathOrUrl: string | null | undefined,
  downloadFilename?: string
): Promise<void> {
  if (!pathOrUrl) {
    throw new Error('Berkas tidak tersedia.');
  }

  const clean = pathOrUrl.trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    window.open(clean, '_blank', 'noopener,noreferrer');
    return;
  }

  if (clean.startsWith('/uploads/')) {
    throw new Error('Berkas lama ini belum tersedia di penyimpanan cloud (perlu diunggah ulang).');
  }

  const signedUrl = await getDocumentSignedUrl(clean, downloadFilename);
  if (downloadFilename) {
    const a = document.createElement('a');
    a.href = signedUrl;
    a.download = downloadFilename;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } else {
    window.open(signedUrl, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Mengunduh video dari URL Cloudinary sebagai blob agar nama file unduhan tetap sesuai.
 */
export async function downloadRemoteMediaAsFile(url: string, downloadFilename: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Gagal mengunduh media (${response.status}).`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = downloadFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
}
