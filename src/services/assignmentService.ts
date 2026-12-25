import { Assignment, AssignmentComment, AssignmentSubmission } from '../types';
import { supabase, requireAppUser } from '../lib/supabase';
import { getCached, setCached, invalidateCache } from './cache';
import {
  uploadDocument,
  removeDocuments,
  uploadToCloudinary,
  deleteFromCloudinary,
} from './storageService';

export interface AssignmentDetailResponse {
  assignment: Assignment;
  comments: AssignmentComment[];
  private_comments: AssignmentComment[];
  my_submission: AssignmentSubmission | null;
  submissions: AssignmentSubmission[];
  members: Array<{
    id: number;
    full_name: string;
    email: string;
    avatar_url?: string | null;
  }>;
}

const IMAGE_ATTACHMENT_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const ALLOWED_SUBMISSION_EXTS = new Set([
  'pdf',
  'docx',
  'doc',
  'pptx',
  'ppt',
  'zip',
  'rar',
  'jpg',
  'jpeg',
  'png',
  'xlsx',
  'xls',
]);
const MAX_SUBMISSION_BYTES = 25 * 1024 * 1024;
const ASSIGNMENTS_CACHE_TTL_MS = 45_000;

export const assignmentService = {
  async getAssignments(roomId: number): Promise<{ total_members: number; assignments: Assignment[] }> {
    const appUser = await requireAppUser();
    const isAdmin = appUser.role === 'admin';
    const cacheKey = `assignments:room:${roomId}:u:${appUser.id}:${isAdmin ? 'admin' : 'student'}`;
    const cached = getCached<{ total_members: number; assignments: Assignment[] }>(cacheKey);
    if (cached) return cached;

    const { count: memberCount } = await supabase
      .from('room_members')
      .select('id', { count: 'exact', head: true })
      .eq('room_id', roomId);

    const { data: assignRows, error: assignErr } = await supabase
      .from('room_assignments')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false });

    if (assignErr) {
      throw new Error(assignErr.message || 'Gagal memuat daftar tugas');
    }

    const list = assignRows || [];
    const assignIds = list.map((a) => Number(a.id));
    const creatorIds = Array.from(new Set(list.map((a) => Number(a.created_by)).filter(Boolean)));

    const creatorMap = new Map<number, string>();
    if (creatorIds.length > 0) {
      const { data: creators } = await supabase
        .from('users')
        .select('id, full_name')
        .in('id', creatorIds);
      for (const u of creators || []) {
        creatorMap.set(Number(u.id), u.full_name);
      }
    }

    const commentCountMap = new Map<number, number>();
    const subCountMap = new Map<number, number>();
    const gradedCountMap = new Map<number, number>();
    const mySubMap = new Map<number, AssignmentSubmission>();

    if (assignIds.length > 0) {
      const [{ data: commRows }, { data: subRows }] = await Promise.all([
        supabase.from('assignment_comments').select('assignment_id').in('assignment_id', assignIds),
        supabase.from('assignment_submissions').select('*').in('assignment_id', assignIds),
      ]);

      for (const c of commRows || []) {
        const aid = Number(c.assignment_id);
        commentCountMap.set(aid, (commentCountMap.get(aid) || 0) + 1);
      }

      for (const s of (subRows || []) as AssignmentSubmission[]) {
        const aid = Number(s.assignment_id);
        subCountMap.set(aid, (subCountMap.get(aid) || 0) + 1);
        if (s.status === 'graded') {
          gradedCountMap.set(aid, (gradedCountMap.get(aid) || 0) + 1);
        }
        if (!isAdmin && Number(s.student_id) === appUser.id) {
          mySubMap.set(aid, s);
        }
      }
    }

    const assignments: Assignment[] = list.map((a: any) => {
      const aid = Number(a.id);
      return {
        ...a,
        id: aid,
        room_id: Number(a.room_id),
        max_points: Number(a.max_points) || 100,
        created_by: Number(a.created_by),
        creator_name: creatorMap.get(Number(a.created_by)) || 'Pengajar',
        comments_count: commentCountMap.get(aid) || 0,
        submissions_count: subCountMap.get(aid) || 0,
        graded_count: gradedCountMap.get(aid) || 0,
        my_submission: !isAdmin ? mySubMap.get(aid) ?? null : undefined,
      };
    });

    const result = {
      total_members: Number(memberCount || 0),
      assignments,
    };
    setCached(cacheKey, result, ASSIGNMENTS_CACHE_TTL_MS);
    return result;
  },

  async getAssignmentDetail(assignmentId: number): Promise<AssignmentDetailResponse> {
    const { data, error } = await supabase.rpc('get_assignment_detail_data', {
      p_assignment_id: assignmentId,
    });

    if (error || !data) {
      throw new Error(error?.message || 'Gagal memuat detail tugas');
    }

    const payload = data as any;
    return {
      assignment: payload.assignment,
      comments: payload.comments || [],
      private_comments: payload.private_comments || [],
      my_submission: payload.my_submission ?? null,
      submissions: payload.all_submissions ?? payload.submissions ?? [],
      members: payload.members || [],
    };
  },

  async createAssignment(formData: FormData): Promise<number> {
    const appUser = await requireAppUser();
    const roomId = Number(formData.get('room_id') || 0);
    const title = String(formData.get('title') || '').trim();
    const description = String(formData.get('description') || '').trim();
    const dueDateRaw = String(formData.get('due_date') || '').trim();
    const maxPoints = Number(formData.get('max_points') || 100) || 100;
    const attachmentEntry = formData.get('attachment');
    const attachmentFile =
      attachmentEntry instanceof File && attachmentEntry.size > 0 ? attachmentEntry : null;

    if (roomId <= 0 || !title) {
      throw new Error('Ruang kelas dan judul tugas wajib diisi.');
    }

    let attachmentPath: string | null = null;
    let attachmentName: string | null = null;
    let attachmentPublicId: string | null = null;
    let attachmentStorage: 'cloudinary' | 'supabase' = 'supabase';

    if (attachmentFile) {
      if (attachmentFile.size > MAX_SUBMISSION_BYTES) {
        throw new Error('Ukuran berkas lampiran melebihi batas maksimal 25 MB.');
      }
      const ext = attachmentFile.name.split('.').pop()?.toLowerCase() || '';
      attachmentName = attachmentFile.name;

      if (IMAGE_ATTACHMENT_EXTS.has(ext)) {
        const uploaded = await uploadToCloudinary('attachment', attachmentFile);
        attachmentPath = uploaded.secureUrl;
        attachmentPublicId = uploaded.publicId;
        attachmentStorage = 'cloudinary';
      } else {
        const uniqueName = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext || 'bin'}`;
        const storagePath = `assignment_attachments/${roomId}/${uniqueName}`;
        await uploadDocument(storagePath, attachmentFile);
        attachmentPath = storagePath;
        attachmentStorage = 'supabase';
      }
    }

    const { data, error } = await supabase
      .from('room_assignments')
      .insert({
        room_id: roomId,
        title,
        description,
        due_date: dueDateRaw || null,
        max_points: maxPoints,
        attachment_path: attachmentPath,
        attachment_name: attachmentName,
        attachment_public_id: attachmentPublicId,
        attachment_storage: attachmentFile ? attachmentStorage : null,
        created_by: appUser.id,
      })
      .select('id')
      .single();

    if (error || !data) {
      if (attachmentFile) {
        if (attachmentStorage === 'cloudinary' && attachmentPublicId) {
          void deleteFromCloudinary(attachmentPublicId, 'image');
        } else if (attachmentPath) {
          await removeDocuments([attachmentPath]);
        }
      }
      throw new Error(error?.message || 'Gagal menerbitkan tugas.');
    }

    invalidateCache(`assignments:room:${roomId}`);
    return Number(data.id);
  },

  async updateAssignment(payload: {
    id: number;
    title: string;
    description: string;
    due_date: string | null;
    max_points: number;
  }): Promise<void> {
    const title = payload.title.trim();
    if (!payload.id || !title) {
      throw new Error('ID dan judul tugas wajib diisi.');
    }

    const { error } = await supabase
      .from('room_assignments')
      .update({
        title,
        description: payload.description.trim(),
        due_date: payload.due_date || null,
        max_points: Number(payload.max_points) || 100,
        updated_at: new Date().toISOString(),
      })
      .eq('id', payload.id);

    if (error) {
      throw new Error(error.message || 'Gagal memperbarui tugas');
    }
    invalidateCache('assignments:');
  },

  async deleteAssignment(id: number): Promise<void> {
    const { data: assignRow } = await supabase
      .from('room_assignments')
      .select('id, attachment_path, attachment_public_id, attachment_storage')
      .eq('id', id)
      .maybeSingle();

    const { data: subRows } = await supabase
      .from('assignment_submissions')
      .select('storage_path')
      .eq('assignment_id', id);

    const supabaseFilesToRemove: Array<string | null | undefined> = (subRows || []).map(
      (s: any) => s.storage_path
    );

    if (assignRow) {
      if (assignRow.attachment_storage === 'cloudinary' && assignRow.attachment_public_id) {
        void deleteFromCloudinary(assignRow.attachment_public_id, 'image');
      } else if (assignRow.attachment_path) {
        supabaseFilesToRemove.push(assignRow.attachment_path);
      }
    }

    await removeDocuments(supabaseFilesToRemove);
    await supabase.from('assignment_comments').delete().eq('assignment_id', id);
    await supabase.from('assignment_submissions').delete().eq('assignment_id', id);

    const { error } = await supabase.from('room_assignments').delete().eq('id', id);
    if (error) {
      throw new Error(error.message || 'Gagal menghapus tugas');
    }
    invalidateCache('assignments:');
  },

  async submitAssignment(assignmentId: number, file: File, notes = ''): Promise<void> {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_SUBMISSION_EXTS.has(ext)) {
      throw new Error(
        'Format file tidak didukung. Harap gunakan PDF, Word, PowerPoint, Excel, ZIP, atau Gambar.'
      );
    }
    if (file.size > MAX_SUBMISSION_BYTES) {
      throw new Error('Ukuran berkas melebihi batas maksimal 25 MB.');
    }

    const appUser = await requireAppUser();

    const { data: assignRow, error: assignErr } = await supabase
      .from('room_assignments')
      .select('id, room_id')
      .eq('id', assignmentId)
      .single();

    if (assignErr || !assignRow) {
      throw new Error('Tugas tidak ditemukan.');
    }

    const roomId = Number(assignRow.room_id);
    const uniqueName = `assign_${assignmentId}_u${appUser.id}_${Date.now()}.${ext}`;
    const storagePath = `assignments/${roomId}/${appUser.id}/${uniqueName}`;

    await uploadDocument(storagePath, file);

    try {
      const { data: existing } = await supabase
        .from('assignment_submissions')
        .select('id, storage_path')
        .eq('assignment_id', assignmentId)
        .eq('student_id', appUser.id)
        .maybeSingle();

      if (existing) {
        const { error: updErr } = await supabase
          .from('assignment_submissions')
          .update({
            filename: uniqueName,
            original_name: file.name,
            storage_path: storagePath,
            notes: notes.trim(),
            status: 'submitted',
            submitted_at: new Date().toISOString(),
          })
          .eq('id', existing.id);

        if (updErr) throw new Error(updErr.message || 'Gagal memperbarui pengumpulan tugas');
        if (existing.storage_path) {
          await removeDocuments([existing.storage_path]);
        }
      } else {
        const { error: insErr } = await supabase.from('assignment_submissions').insert({
          assignment_id: assignmentId,
          room_id: roomId,
          student_id: appUser.id,
          filename: uniqueName,
          original_name: file.name,
          storage_path: storagePath,
          notes: notes.trim(),
          status: 'submitted',
          submitted_at: new Date().toISOString(),
        });

        if (insErr) throw new Error(insErr.message || 'Gagal menyimpan pengumpulan tugas');
      }
      invalidateCache(`assignments:room:${roomId}`);
    } catch (err) {
      await removeDocuments([storagePath]);
      throw err;
    }
  },

  async unsubmitAssignment(assignmentId: number): Promise<void> {
    const appUser = await requireAppUser();

    const { data: sub, error: selErr } = await supabase
      .from('assignment_submissions')
      .select('id, storage_path, status')
      .eq('assignment_id', assignmentId)
      .eq('student_id', appUser.id)
      .maybeSingle();

    if (selErr || !sub) {
      throw new Error('Pengumpulan tidak ditemukan.');
    }
    if (sub.status === 'graded' && appUser.role !== 'admin') {
      throw new Error('Tugas sudah dinilai guru dan tidak dapat dibatalkan.');
    }

    await removeDocuments([sub.storage_path]);

    const { error: delErr } = await supabase
      .from('assignment_submissions')
      .delete()
      .eq('id', sub.id);

    if (delErr) {
      throw new Error(delErr.message || 'Gagal membatalkan pengumpulan');
    }
    invalidateCache('assignments:');
  },

  async gradeSubmission(submissionId: number, grade: number | null, feedback = ''): Promise<void> {
    const { error } = await supabase
      .from('assignment_submissions')
      .update({
        grade,
        feedback: feedback.trim() || null,
        status: 'graded',
        graded_at: new Date().toISOString(),
      })
      .eq('id', submissionId);

    if (error) {
      throw new Error(error.message || 'Gagal menyimpan nilai');
    }
    invalidateCache('assignments:');
  },

  async addComment(
    assignmentId: number,
    content: string,
    commentType: 'class' | 'private' = 'class',
    targetStudentId?: number | null
  ): Promise<AssignmentComment> {
    const clean = content.trim();
    if (!clean) {
      throw new Error('Komentar tidak boleh kosong.');
    }
    const appUser = await requireAppUser();

    const { data, error } = await supabase
      .from('assignment_comments')
      .insert({
        assignment_id: assignmentId,
        user_id: appUser.id,
        content: clean,
        comment_type: commentType,
        target_student_id: commentType === 'private' ? targetStudentId ?? appUser.id : null,
      })
      .select('id, assignment_id, user_id, content, comment_type, target_student_id, created_at')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal mengirim komentar');
    }

    invalidateCache('assignments:');

    return {
      ...(data as any),
      author_name: appUser.full_name,
      author_role: appUser.role,
      author_avatar: appUser.avatar_url || null,
    } as AssignmentComment;
  },

  async deleteComment(commentId: number): Promise<void> {
    const { error } = await supabase
      .from('assignment_comments')
      .delete()
      .eq('id', commentId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus komentar');
    }
    invalidateCache('assignments:');
  },
};
