import { supabase, requireAppUser } from '../lib/supabase';

export interface CommentItem {
  id: number;
  student_id: number;
  author: string;
  content: string;
  created_at: string;
  room_id?: number | null;
}

export const commentService = {
  async getComments(roomId?: number): Promise<CommentItem[]> {
    const { data, error } = await supabase.rpc('get_challenge_comments_with_authors', {
      p_room_id: roomId ?? null,
    });
    if (error) {
      throw new Error(error.message || 'Gagal memuat komentar.');
    }
    return (data || []) as CommentItem[];
  },

  async addComment(content: string, roomId?: number): Promise<CommentItem> {
    const cleanContent = content.trim();
    if (!cleanContent) {
      throw new Error('Komentar tidak boleh kosong.');
    }
    const appUser = await requireAppUser();

    const { data, error } = await supabase
      .from('eco_challenge_comments')
      .insert({
        student_id: appUser.id,
        room_id: roomId ?? null,
        content: cleanContent,
      })
      .select('id, student_id, room_id, content, created_at')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal mengirim komentar.');
    }

    return {
      ...(data as Omit<CommentItem, 'author'>),
      author: appUser.full_name,
    };
  },

  async editComment(commentId: number, content: string): Promise<boolean> {
    const cleanContent = content.trim();
    if (!cleanContent) {
      throw new Error('Komentar tidak boleh kosong.');
    }

    const { error } = await supabase
      .from('eco_challenge_comments')
      .update({ content: cleanContent })
      .eq('id', commentId);

    if (error) {
      throw new Error(error.message || 'Gagal memperbarui komentar.');
    }
    return true;
  },

  async deleteComment(commentId: number): Promise<boolean> {
    const { error } = await supabase
      .from('eco_challenge_comments')
      .delete()
      .eq('id', commentId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus komentar.');
    }
    return true;
  },
};
