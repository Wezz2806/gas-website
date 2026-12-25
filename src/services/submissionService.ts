import { supabase, requireAppUser } from '../lib/supabase';
import { uploadDocument, removeDocuments } from './storageService';

export interface StudentSubmission {
  id: number;
  student_id: number;
  room_id: number | null;
  meeting_id: string;
  filename: string;
  original_name: string;
  storage_path: string | null;
  grade: number | null;
  teacher_comment: string | null;
  status: string;
  submitted_at: string;
  graded_at: string | null;
}

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'xls',
  'xlsx',
  'zip',
  'rar',
  'txt',
  'jpg',
  'jpeg',
  'png',
]);
const MAX_SUBMISSION_BYTES = 25 * 1024 * 1024;

export const submissionService = {
  async getSubmissions(roomId?: number): Promise<Record<string, StudentSubmission>> {
    const appUser = await requireAppUser();

    let query = supabase
      .from('student_submissions')
      .select('*')
      .eq('student_id', appUser.id)
      .order('submitted_at', { ascending: false });

    if (roomId && roomId > 0) {
      query = query.or(`room_id.eq.${roomId},room_id.is.null`);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(error.message || 'Gagal mengambil data pengumpulan.');
    }

    const result: Record<string, StudentSubmission> = {};
    for (const row of (data || []) as StudentSubmission[]) {
      const existing = result[row.meeting_id];
      // Prefer exact room match over global null-room row if both exist
      if (!existing || (roomId && row.room_id === roomId && existing.room_id !== roomId)) {
        result[row.meeting_id] = row;
      }
    }
    return result;
  },

  async uploadSubmission(
    meetingId: string,
    file: File,
    roomId?: number
  ): Promise<StudentSubmission> {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new Error('Format file tidak didukung. Gunakan PDF, DOCX, PPTX, gambar, atau ZIP/RAR.');
    }
    if (file.size > MAX_SUBMISSION_BYTES) {
      throw new Error('Ukuran file maksimal adalah 25 MB.');
    }

    const appUser = await requireAppUser();
    const cleanMeeting = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
    const uniqueName = `sub_${appUser.id}_${cleanMeeting}_${Date.now()}.${ext}`;
    const storagePath = `submissions/${appUser.id}/${uniqueName}`;

    await uploadDocument(storagePath, file);

    try {
      let existingQuery = supabase
        .from('student_submissions')
        .select('id, storage_path')
        .eq('student_id', appUser.id)
        .eq('meeting_id', meetingId);

      if (roomId && roomId > 0) {
        existingQuery = existingQuery.eq('room_id', roomId);
      } else {
        existingQuery = existingQuery.is('room_id', null);
      }

      const { data: existingRow } = await existingQuery.maybeSingle();

      if (existingRow) {
        const { data: updated, error: updErr } = await supabase
          .from('student_submissions')
          .update({
            filename: uniqueName,
            original_name: file.name,
            storage_path: storagePath,
            status: 'submitted',
            submitted_at: new Date().toISOString(),
          })
          .eq('id', existingRow.id)
          .select('*')
          .single();

        if (updErr || !updated) {
          throw new Error(updErr?.message || 'Gagal memperbarui pengumpulan.');
        }

        if (existingRow.storage_path) {
          await removeDocuments([existingRow.storage_path]);
        }
        return updated as StudentSubmission;
      }

      const { data: inserted, error: insErr } = await supabase
        .from('student_submissions')
        .insert({
          student_id: appUser.id,
          room_id: roomId && roomId > 0 ? roomId : null,
          meeting_id: meetingId,
          filename: uniqueName,
          original_name: file.name,
          storage_path: storagePath,
          status: 'submitted',
          submitted_at: new Date().toISOString(),
        })
        .select('*')
        .single();

      if (insErr || !inserted) {
        throw new Error(insErr?.message || 'Gagal menyimpan data pengumpulan.');
      }

      return inserted as StudentSubmission;
    } catch (err) {
      await removeDocuments([storagePath]);
      throw err;
    }
  },

  async deleteSubmission(meetingId: string, roomId?: number): Promise<void> {
    const appUser = await requireAppUser();

    let query = supabase
      .from('student_submissions')
      .select('id, storage_path')
      .eq('student_id', appUser.id)
      .eq('meeting_id', meetingId);

    if (roomId && roomId > 0) {
      query = query.eq('room_id', roomId);
    }

    const { data: rows, error: selErr } = await query;
    if (selErr) {
      throw new Error(selErr.message || 'Gagal mencari berkas pengumpulan.');
    }

    const rowList = (rows || []) as Array<{ id: number; storage_path: string | null }>;
    if (rowList.length === 0) return;

    await removeDocuments(rowList.map((r) => r.storage_path));

    const { error: delErr } = await supabase
      .from('student_submissions')
      .delete()
      .in(
        'id',
        rowList.map((r) => r.id)
      );

    if (delErr) {
      throw new Error(delErr.message || 'Gagal menghapus berkas pengumpulan.');
    }
  },
};
