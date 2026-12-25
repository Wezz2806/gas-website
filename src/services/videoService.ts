import { supabase, requireAppUser } from '../lib/supabase';
import { getCached, setCached, invalidateCache } from './cache';
import {
  uploadToCloudinary,
  deleteFromCloudinary,
  downloadRemoteMediaAsFile,
} from './storageService';

export interface VideoItem {
  id: number;
  student_id: number;
  room_id?: number | null;
  student_name: string;
  title: string;
  category: string;
  duration: string;
  filename: string;
  original_name: string;
  storage_url?: string | null;
  storage_public_id?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reject_reason?: string | null;
  views: number;
  likes: number;
  comments_count: number;
  submitted_at: string;
  approved_at?: string | null;
}

export interface VideoComment {
  id: number;
  video_id: number;
  student_id: number;
  author: string;
  avatar_url?: string | null;
  content: string;
  created_at: string;
}

const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm']);
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEOS_CACHE_TTL_MS = 60_000;
const VIDEO_COMMENTS_CACHE_TTL_MS = 30_000;

function validateVideoFile(file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_VIDEO_EXTS.has(ext)) {
    throw new Error(`Format video "${ext}" tidak didukung. Gunakan MP4, MOV, AVI, WEBM, atau MKV.`);
  }
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error('Ukuran file video melebihi batas maksimal 50 MB.');
  }
  return ext;
}

function sanitizeDuration(duration?: string): string {
  const trimmed = (duration || '').trim();
  if (!trimmed || trimmed === 'Calculating...') return '00:00';
  return trimmed.slice(0, 10);
}

export const videoService = {
  async getVideos(roomId?: number): Promise<VideoItem[]> {
    const cacheKey = `videos:room:${roomId && roomId > 0 ? roomId : 'all'}`;
    const cached = getCached<VideoItem[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase.rpc('get_videos_with_authors', {
      p_room_id: roomId && roomId > 0 ? roomId : null,
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengambil daftar video');
    }
    const mapped = ((data || []) as any[]).map((v) => ({
      ...v,
      id: Number(v.id),
      student_id: Number(v.student_id),
      room_id: v.room_id !== null && v.room_id !== undefined ? Number(v.room_id) : null,
      views: Number(v.views) || 0,
      likes: Number(v.likes) || 0,
      comments_count: Number(v.comments_count) || 0,
    })) as VideoItem[];
    setCached(cacheKey, mapped, VIDEOS_CACHE_TTL_MS);
    return mapped;
  },

  async uploadVideo(
    title: string,
    category: string,
    duration: string,
    file: File,
    roomId?: number,
    onProgress?: (percent: number) => void
  ): Promise<VideoItem> {
    const appUser = await requireAppUser();
    const ext = validateVideoFile(file);

    const uploaded = await uploadToCloudinary('video', file, onProgress);
    const filename = `video_${appUser.id}_${Date.now()}.${ext}`;
    const nowIso = new Date().toISOString();

    const { data, error } = await supabase
      .from('eco_creation_videos')
      .insert({
        student_id: appUser.id,
        room_id: roomId && roomId > 0 ? roomId : null,
        title: title.trim().slice(0, 300),
        category: (category || 'Umum').trim().slice(0, 100),
        duration: sanitizeDuration(duration),
        filename,
        original_name: file.name,
        storage_url: uploaded.secureUrl,
        storage_public_id: uploaded.publicId,
        status: 'approved',
        approved_at: nowIso,
      })
      .select('*')
      .single();

    if (error || !data) {
      void deleteFromCloudinary(uploaded.publicId, 'video');
      throw new Error(error?.message || 'Gagal menyimpan data video.');
    }

    invalidateCache('videos:');

    return {
      ...(data as any),
      id: Number(data.id),
      student_id: Number(data.student_id),
      student_name: appUser.full_name,
      comments_count: 0,
      views: Number(data.views) || 0,
      likes: Number(data.likes) || 0,
    } as VideoItem;
  },

  async editVideo(
    videoId: number,
    title: string,
    category: string,
    duration?: string,
    newFile?: File,
    onProgress?: (percent: number) => void
  ): Promise<VideoItem> {
    const appUser = await requireAppUser();

    const { data: existing, error: fetchErr } = await supabase
      .from('eco_creation_videos')
      .select('*')
      .eq('id', videoId)
      .single();

    if (fetchErr || !existing) {
      throw new Error('Video tidak ditemukan.');
    }

    const updates: Record<string, unknown> = {
      title: title.trim().slice(0, 300),
      category: (category || 'Umum').trim().slice(0, 100),
    };

    let oldPublicIdToDelete: string | null = null;
    let newPublicIdUploaded: string | null = null;

    if (newFile) {
      const ext = validateVideoFile(newFile);
      const uploaded = await uploadToCloudinary('video', newFile, onProgress);
      newPublicIdUploaded = uploaded.publicId;
      oldPublicIdToDelete = existing.storage_public_id || null;

      updates.filename = `video_${appUser.id}_${Date.now()}.${ext}`;
      updates.original_name = newFile.name;
      updates.storage_url = uploaded.secureUrl;
      updates.storage_public_id = uploaded.publicId;
      updates.duration = sanitizeDuration(duration);
    } else if (duration) {
      updates.duration = sanitizeDuration(duration);
    }

    const { data: updated, error: updErr } = await supabase
      .from('eco_creation_videos')
      .update(updates)
      .eq('id', videoId)
      .select('*')
      .single();

    if (updErr || !updated) {
      if (newPublicIdUploaded) {
        void deleteFromCloudinary(newPublicIdUploaded, 'video');
      }
      throw new Error(updErr?.message || 'Gagal memperbarui video');
    }

    if (oldPublicIdToDelete) {
      void deleteFromCloudinary(oldPublicIdToDelete, 'video');
    }

    invalidateCache('videos:');

    return {
      ...(updated as any),
      id: Number(updated.id),
      student_id: Number(updated.student_id),
      student_name: appUser.full_name,
      comments_count: 0,
      views: Number(updated.views) || 0,
      likes: Number(updated.likes) || 0,
    } as VideoItem;
  },

  async deleteVideo(videoId: number): Promise<void> {
    const { data: existing, error: selErr } = await supabase
      .from('eco_creation_videos')
      .select('id, storage_public_id')
      .eq('id', videoId)
      .maybeSingle();

    if (selErr) {
      throw new Error(selErr.message || 'Gagal memeriksa video.');
    }
    if (!existing) {
      throw new Error('Video tidak ditemukan.');
    }

    if (existing.storage_public_id) {
      await deleteFromCloudinary(existing.storage_public_id, 'video');
    }

    await supabase.from('eco_creation_video_comments').delete().eq('video_id', videoId);

    const { error: delErr } = await supabase
      .from('eco_creation_videos')
      .delete()
      .eq('id', videoId);

    if (delErr) {
      throw new Error(delErr.message || 'Gagal menghapus video');
    }
    invalidateCache('videos:');
    invalidateCache(`video_comments:${videoId}`);
  },

  async downloadVideo(video: VideoItem): Promise<void> {
    if (!video.storage_url) {
      throw new Error('File video lama ini tidak tersimpan di cloud dan belum tersedia untuk diunduh.');
    }
    const baseTitle = (video.original_name || video.title || `video_${video.id}`)
      .replace(/[^a-zA-Z0-9._-\s]/g, '_')
      .trim();
    const filename = baseTitle.includes('.') ? baseTitle : `${baseTitle}.mp4`;
    await downloadRemoteMediaAsFile(video.storage_url, filename);
  },

  async likeVideo(videoId: number): Promise<number> {
    const { data, error } = await supabase.rpc('like_video', { p_video_id: videoId });
    if (error) {
      throw new Error(error.message || 'Gagal menyukai video');
    }
    invalidateCache('videos:');
    return Number(data) || 0;
  },

  async trackView(videoId: number): Promise<number> {
    const { data, error } = await supabase.rpc('increment_video_view', { p_video_id: videoId });
    if (error) {
      throw new Error(error.message || 'Gagal mencatat penayangan');
    }
    invalidateCache('videos:');
    return Number(data) || 0;
  },

  async getVideoComments(videoId: number): Promise<VideoComment[]> {
    const cacheKey = `video_comments:${videoId}`;
    const cached = getCached<VideoComment[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase.rpc('get_video_comments_with_authors', {
      p_video_id: videoId,
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengambil komentar');
    }
    const list = (data || []) as VideoComment[];
    setCached(cacheKey, list, VIDEO_COMMENTS_CACHE_TTL_MS);
    return list;
  },

  async addVideoComment(videoId: number, content: string): Promise<VideoComment> {
    const clean = content.trim();
    if (!clean) {
      throw new Error('Komentar tidak boleh kosong.');
    }
    const appUser = await requireAppUser();

    const { data, error } = await supabase
      .from('eco_creation_video_comments')
      .insert({
        video_id: videoId,
        student_id: appUser.id,
        content: clean,
      })
      .select('id, video_id, student_id, content, created_at')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal mengirim komentar');
    }

    invalidateCache('videos:');
    invalidateCache(`video_comments:${videoId}`);

    return {
      ...(data as any),
      author: appUser.full_name,
      avatar_url: appUser.avatar_url || null,
    } as VideoComment;
  },

  async editVideoComment(commentId: number, content: string): Promise<void> {
    const clean = content.trim();
    if (!clean) {
      throw new Error('Komentar tidak boleh kosong.');
    }
    const { error } = await supabase
      .from('eco_creation_video_comments')
      .update({ content: clean })
      .eq('id', commentId);

    if (error) {
      throw new Error(error.message || 'Gagal memperbarui komentar');
    }
    invalidateCache('videos:');
    invalidateCache('video_comments:');
  },

  async deleteVideoComment(commentId: number): Promise<void> {
    const { error } = await supabase
      .from('eco_creation_video_comments')
      .delete()
      .eq('id', commentId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus komentar');
    }
    invalidateCache('videos:');
    invalidateCache('video_comments:');
  },
};
