import { Room, RoomMember, Book, Meeting } from '../types';
import { getCached, setCached, invalidateCache } from './cache';
import { supabase } from '../lib/supabase';

const ECOPEDIA_CACHE_TTL_MS = 60_000;
const MEETINGS_CACHE_TTL_MS = 30_000;
const ROOMS_CACHE_TTL_MS = 30_000;

function mapRoomRow(r: any): Room {
  return {
    ...r,
    id: Number(r.id),
    created_by: Number(r.created_by),
    gamification_enabled: Boolean(r.gamification_enabled),
    is_active: Boolean(r.is_active),
    members_count: r.members_count !== undefined ? Number(r.members_count) : undefined,
    is_member: r.is_member !== undefined ? Number(r.is_member) : undefined,
  };
}

export const roomService = {
  // ── Student / User Methods ──────────────────────────────────────
  async getMyRooms(): Promise<Room[]> {
    const cacheKey = 'rooms:mine';
    const cached = getCached<Room[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase.rpc('get_my_rooms');
    if (error) {
      throw new Error(error.message || 'Gagal memuat daftar kelas');
    }
    const rooms = (data || []).map(mapRoomRow);
    setCached(cacheKey, rooms, ROOMS_CACHE_TTL_MS);
    return rooms;
  },

  async getRoomDetail(roomId: number): Promise<Room> {
    const { data, error } = await supabase
      .from('rooms')
      .select('*')
      .eq('id', roomId)
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal memuat informasi kelas');
    }
    return mapRoomRow(data);
  },

  async joinRoom(roomKey: string): Promise<Room> {
    const { data, error } = await supabase.rpc('join_room_by_key', {
      p_room_key: roomKey,
    });
    if (error) {
      throw new Error(error.message || 'Kunci kelas salah atau tidak aktif');
    }
    const payload = (data || {}) as { room?: any };
    if (!payload.room) {
      throw new Error('Gagal bergabung dengan kelas.');
    }
    invalidateCache('rooms:');
    invalidateCache('assignments:');
    return mapRoomRow(payload.room);
  },

  async leaveRoom(roomId: number): Promise<void> {
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      throw new Error('Autentikasi diperlukan.');
    }
    const { data: appUser } = await supabase
      .from('users')
      .select('id')
      .eq('auth_user_id', userData.user.id)
      .single();

    if (!appUser) {
      throw new Error('Profil pengguna tidak ditemukan.');
    }

    const { error } = await supabase
      .from('room_members')
      .delete()
      .eq('room_id', roomId)
      .eq('user_id', appUser.id);

    if (error) {
      throw new Error(error.message || 'Gagal keluar dari kelas');
    }
    invalidateCache('rooms:');
    invalidateCache(`assignments:room:${roomId}`);
  },

  // ── Admin Methods ───────────────────────────────────────────────
  async getAdminRooms(): Promise<Room[]> {
    return this.getMyRooms();
  },

  async getRoomStats(roomId: number): Promise<any> {
    const { data, error } = await supabase.rpc('admin_room_stats', {
      p_room_id: roomId,
    });
    if (error) {
      throw new Error(error.message || 'Gagal memuat statistik kelas');
    }
    return data;
  },

  async createRoom(payload: {
    name: string;
    description: string;
    room_key: string;
    cover_image?: string;
    copy_contacts_from?: number;
  }): Promise<{ room_id: number; message: string }> {
    const { data, error } = await supabase.rpc('admin_create_room', {
      p_name: payload.name,
      p_room_key: payload.room_key,
      p_description: payload.description || '',
      p_cover_image: payload.cover_image || '',
      p_copy_contacts_from: payload.copy_contacts_from || 0,
    });

    if (error) {
      throw new Error(error.message || 'Gagal membuat kelas');
    }
    invalidateCache('rooms:');
    return {
      room_id: Number(data),
      message: 'Kelas berhasil dibuat.',
    };
  },

  async updateRoom(payload: {
    id: number;
    name: string;
    description: string;
    room_key: string;
    cover_image?: string;
    is_active?: boolean | number;
  }): Promise<void> {
    const name = payload.name.trim();
    const roomKey = payload.room_key.trim();
    if (!name || !roomKey) {
      throw new Error('Nama kelas dan kunci kelas wajib diisi.');
    }

    const { data: conflict } = await supabase
      .from('rooms')
      .select('id')
      .ilike('room_key', roomKey)
      .neq('id', payload.id)
      .limit(1);

    if (conflict && conflict.length > 0) {
      throw new Error('Kunci kelas tersebut sudah digunakan di kelas lain.');
    }

    const { error } = await supabase
      .from('rooms')
      .update({
        name,
        description: payload.description ?? '',
        room_key: roomKey,
        cover_image: payload.cover_image ?? '',
        is_active: payload.is_active !== undefined ? Boolean(payload.is_active) : true,
        updated_at: new Date().toISOString(),
      })
      .eq('id', payload.id);

    if (error) {
      throw new Error(error.message || 'Gagal memperbarui kelas');
    }
    invalidateCache('rooms:');
  },

  async deleteRoom(id: number): Promise<void> {
    const { error } = await supabase.rpc('admin_delete_room', { p_room_id: id });
    if (error) {
      throw new Error(error.message || 'Gagal menghapus kelas');
    }
    invalidateCache('rooms:');
    invalidateCache(`assignments:room:${id}`);
    invalidateCache(`room:${id}:`);
    invalidateCache(`contacts:${id}`);
  },

  async getRoomMembers(roomId: number): Promise<RoomMember[]> {
    const { data: memberships, error: memErr } = await supabase
      .from('room_members')
      .select('user_id, joined_at')
      .eq('room_id', roomId)
      .order('joined_at', { ascending: false });

    if (memErr) {
      throw new Error(memErr.message || 'Gagal memuat anggota kelas');
    }

    const memList = memberships || [];
    if (memList.length === 0) return [];

    const userIds = memList.map((m) => m.user_id);
    const { data: usersData, error: usrErr } = await supabase
      .from('users')
      .select('id, full_name, email, avatar_url')
      .in('id', userIds);

    if (usrErr) {
      throw new Error(usrErr.message || 'Gagal memuat profil anggota kelas');
    }

    const userMap = new Map<number, any>();
    for (const u of usersData || []) {
      userMap.set(Number(u.id), u);
    }

    const members: RoomMember[] = [];
    for (const m of memList) {
      const u = userMap.get(Number(m.user_id));
      if (!u) continue;
      members.push({
        id: Number(u.id),
        full_name: u.full_name,
        email: u.email,
        avatar_url: u.avatar_url || null,
        joined_at: m.joined_at,
      });
    }
    return members;
  },

  async removeRoomMember(roomId: number, userId: number): Promise<void> {
    const { error } = await supabase
      .from('room_members')
      .delete()
      .eq('room_id', roomId)
      .eq('user_id', userId);

    if (error) {
      throw new Error(error.message || 'Gagal mengeluarkan murid dari kelas');
    }
    invalidateCache('rooms:');
    invalidateCache(`assignments:room:${roomId}`);
  },

  // ── Room-Specific Content ───────────────────────────────────────
  async getRoomEcopedia(roomId: number): Promise<Book[]> {
    const cacheKey = `room:${roomId}:ecopedia`;
    const cached = getCached<Book[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase
      .from('room_ecopedia')
      .select('*')
      .eq('room_id', roomId)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      throw new Error(error.message || 'Gagal memuat buku kelas');
    }

    const mapped: Book[] = (data || []).map((b: any) => ({
      id: String(b.id),
      title: b.title || '',
      coverUrl: b.cover_url || '',
      category: b.category || 'Materi',
      tagClass: 'bg-emerald-100 text-emerald-800',
      icon: 'science',
      description: b.description || '',
      content: b.content || '',
      pdfUrl: b.pdf_url || '#',
      flipUrl: b.flip_url || '',
    }));
    setCached(cacheKey, mapped, ECOPEDIA_CACHE_TTL_MS);
    return mapped;
  },

  async saveRoomEcopedia(roomId: number, book: any): Promise<void> {
    const idNum = Number(book.id) || 0;
    const payload = {
      room_id: roomId,
      title: String(book.title || '').trim(),
      category: String(book.category || 'Materi').trim(),
      cover_url: String(book.cover_url || '').trim(),
      description: String(book.description || '').trim(),
      content: String(book.content || ''),
      pdf_url: String(book.pdf_url || '#').trim() || '#',
      flip_url: String(book.flip_url || '').trim(),
    };

    if (!payload.title) {
      throw new Error('Judul buku wajib diisi.');
    }

    if (idNum > 0) {
      const { error } = await supabase
        .from('room_ecopedia')
        .update(payload)
        .eq('id', idNum)
        .eq('room_id', roomId);
      if (error) throw new Error(error.message || 'Gagal menyimpan buku');
    } else {
      const { error } = await supabase.from('room_ecopedia').insert({
        ...payload,
        sort_order: Number(book.sort_order) || 0,
      });
      if (error) throw new Error(error.message || 'Gagal menambahkan buku');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
  },

  async deleteRoomEcopedia(roomId: number, bookId: number): Promise<void> {
    const { error } = await supabase
      .from('room_ecopedia')
      .delete()
      .eq('id', bookId)
      .eq('room_id', roomId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus buku');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
  },

  async getRoomMeetings(roomId: number): Promise<Meeting[]> {
    const cacheKey = `room:${roomId}:meetings`;
    const cached = getCached<Meeting[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase
      .from('room_meetings')
      .select('*')
      .eq('room_id', roomId)
      .order('number', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      throw new Error(error.message || 'Gagal memuat pertemuan kelas');
    }

    const mapped: Meeting[] = (data || []).map((m: any) => ({
      id: m.meeting_code || String(m.id),
      raw_id: Number(m.id) || 0,
      meeting_code: m.meeting_code || String(m.id),
      number: Number(m.number),
      title: m.title || '',
      description: m.description || '',
      icon: m.icon || 'science',
      status: m.status || 'scheduled',
      embed_url: m.embed_url || '',
      download_url: m.download_url || '',
    }));
    setCached(cacheKey, mapped, MEETINGS_CACHE_TTL_MS);
    return mapped;
  },

  async saveRoomMeeting(roomId: number, meeting: any): Promise<void> {
    const idNum = Number(meeting.id) || 0;
    const numberVal = Number(meeting.number) || 1;
    const meetingCode =
      String(meeting.meeting_code || '').trim() || `m${numberVal}_${Date.now()}`;

    const payload = {
      room_id: roomId,
      meeting_code: meetingCode,
      number: numberVal,
      title: String(meeting.title || '').trim(),
      description: String(meeting.description || '').trim(),
      icon: String(meeting.icon || 'science').trim(),
      status: String(meeting.status || 'scheduled').trim(),
      embed_url: String(meeting.embed_url || '').trim(),
      download_url: String(meeting.download_url || '').trim(),
      updated_at: new Date().toISOString(),
    };

    if (!payload.title) {
      throw new Error('Judul pertemuan wajib diisi.');
    }

    if (idNum > 0) {
      const { error } = await supabase
        .from('room_meetings')
        .update(payload)
        .eq('id', idNum)
        .eq('room_id', roomId);
      if (error) throw new Error(error.message || 'Gagal menyimpan pertemuan');
    } else {
      const { error } = await supabase.from('room_meetings').insert(payload);
      if (error) throw new Error(error.message || 'Gagal menambahkan pertemuan');
    }
    invalidateCache(`room:${roomId}:meetings`);
  },

  async deleteRoomMeeting(
    roomId: number,
    meetingId: number,
    meetingCode?: string,
    number?: number
  ): Promise<void> {
    let error: any = null;

    if (meetingId > 0) {
      ({ error } = await supabase
        .from('room_meetings')
        .delete()
        .eq('id', meetingId)
        .eq('room_id', roomId));
    } else if (meetingCode) {
      ({ error } = await supabase
        .from('room_meetings')
        .delete()
        .eq('room_id', roomId)
        .eq('meeting_code', meetingCode));
    } else if (number !== undefined && number > 0) {
      ({ error } = await supabase
        .from('room_meetings')
        .delete()
        .eq('room_id', roomId)
        .eq('number', number));
    }

    if (error) {
      throw new Error(error.message || 'Gagal menghapus pertemuan');
    }
    invalidateCache(`room:${roomId}:meetings`);
  },

  async resetRoomEcopediaDefault(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_reset_room_content', {
      p_room_id: roomId,
      p_section: 'ecopedia',
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengembalikan EcoPedia ke default kelas');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
    return String(data || 'Materi EcoPedia berhasil dikembalikan ke default kelas');
  },

  async applyRoomEcopediaToAll(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_apply_room_content_to_all', {
      p_source_room_id: roomId,
      p_section: 'ecopedia',
    });
    if (error) {
      throw new Error(error.message || 'Gagal menerapkan EcoPedia ke semua kelas');
    }
    invalidateCache('room:');
    return String(data || 'Materi EcoPedia berhasil diterapkan pada semua kelas');
  },

  async resetRoomMeetingsDefault(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_reset_room_content', {
      p_room_id: roomId,
      p_section: 'meetings',
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengembalikan modul LKM ke default kelas');
    }
    invalidateCache(`room:${roomId}:meetings`);
    return String(data || 'Modul LKM berhasil dikembalikan ke default kelas');
  },

  async applyRoomMeetingsToAll(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_apply_room_content_to_all', {
      p_source_room_id: roomId,
      p_section: 'meetings',
    });
    if (error) {
      throw new Error(error.message || 'Gagal menerapkan modul LKM ke semua kelas');
    }
    invalidateCache('room:');
    return String(data || 'Modul LKM berhasil diterapkan pada semua kelas');
  },

  async resetRoomEcochallengeDefault(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_reset_room_content', {
      p_room_id: roomId,
      p_section: 'ecochallenge',
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengembalikan EcoChallenge ke default kelas');
    }
    return String(data || 'Modul EcoChallenge berhasil dikembalikan ke default kelas');
  },

  async applyRoomEcochallengeToAll(roomId: number): Promise<string> {
    const { data, error } = await supabase.rpc('admin_apply_room_content_to_all', {
      p_source_room_id: roomId,
      p_section: 'ecochallenge',
    });
    if (error) {
      throw new Error(error.message || 'Gagal menerapkan EcoChallenge ke semua kelas');
    }
    return String(data || 'Modul EcoChallenge berhasil diterapkan pada semua kelas');
  },
};
