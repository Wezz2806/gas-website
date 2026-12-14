// src/services/roomService.ts
import { Room, RoomMember, Book, Meeting } from '../types';
import { getCached, setCached, invalidateCache } from './cache';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';
const ECOPEDIA_CACHE_TTL_MS = 60_000;
const MEETINGS_CACHE_TTL_MS = 30_000;

export const roomService = {
  // ── Student / User Methods ──────────────────────────────────────
  async getMyRooms(): Promise<Room[]> {
    const response = await fetch(`${API_BASE}/rooms.php?action=my_rooms`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat daftar kelas');
    }
    return data.rooms || [];
  },

  async getRoomDetail(roomId: number): Promise<Room> {
    const response = await fetch(`${API_BASE}/rooms.php?action=detail&id=${roomId}`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat informasi kelas');
    }
    return data.room;
  },

  async joinRoom(roomKey: string): Promise<Room> {
    const response = await fetch(`${API_BASE}/rooms.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ action: 'join', room_key: roomKey })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Kunci kelas salah atau tidak aktif');
    }
    return data.room;
  },

  async leaveRoom(roomId: number): Promise<void> {
    const response = await fetch(`${API_BASE}/rooms.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ action: 'leave', room_id: roomId })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal keluar dari kelas');
    }
  },

  // ── Admin Methods ───────────────────────────────────────────────
  async getAdminRooms(): Promise<Room[]> {
    const response = await fetch(`${API_BASE}/admin/rooms.php`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat kelas');
    }
    return data.rooms || [];
  },

  async getRoomStats(roomId: number): Promise<any> {
    const response = await fetch(`${API_BASE}/admin/room-stats.php?room_id=${roomId}`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat statistik kelas');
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
    const response = await fetch(`${API_BASE}/admin/rooms.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'create',
        ...payload
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal membuat kelas');
    }
    return data;
  },

  async updateRoom(payload: {
    id: number;
    name: string;
    description: string;
    room_key: string;
    cover_image?: string;
    is_active?: boolean | number;
  }): Promise<void> {
    const response = await fetch(`${API_BASE}/admin/rooms.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'update',
        ...payload,
        is_active: payload.is_active !== undefined ? (payload.is_active ? 1 : 0) : 1
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memperbarui kelas');
    }
  },

  async deleteRoom(id: number): Promise<void> {
    const response = await fetch(`${API_BASE}/admin/rooms.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ action: 'delete', id })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menghapus kelas');
    }
    invalidateCache(`room:${id}:`);
    invalidateCache(`contacts:${id}`);
  },

  async getRoomMembers(roomId: number): Promise<RoomMember[]> {
    const response = await fetch(`${API_BASE}/admin/room-members.php?room_id=${roomId}`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat anggota kelas');
    }
    return data.members || [];
  },

  async removeRoomMember(roomId: number, userId: number): Promise<void> {
    const response = await fetch(`${API_BASE}/admin/room-members.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({ action: 'remove', room_id: roomId, user_id: userId })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal mengeluarkan murid dari kelas');
    }
  },

  // ── Room-Specific Content ───────────────────────────────────────
  async getRoomEcopedia(roomId: number): Promise<Book[]> {
    const cacheKey = `room:${roomId}:ecopedia`;
    const cached = getCached<Book[]>(cacheKey);
    if (cached) return cached;

    const response = await fetch(`${API_BASE}/room-content.php?room_id=${roomId}&type=ecopedia`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat buku kelas');
    }
    const mapped: Book[] = (data.books || []).map((b: any) => ({
      id: String(b.id),
      title: b.title || '',
      coverUrl: b.cover_url || '',
      category: b.category || 'Materi',
      tagClass: 'bg-emerald-100 text-emerald-800',
      icon: 'science',
      description: b.description || '',
      content: b.content || '',
      pdfUrl: b.pdf_url || '#',
      flipUrl: b.flip_url || ''
    }));
    setCached(cacheKey, mapped, ECOPEDIA_CACHE_TTL_MS);
    return mapped;
  },

  async saveRoomEcopedia(roomId: number, book: any): Promise<void> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'save_ecopedia',
        room_id: roomId,
        ...book
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menyimpan buku');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
  },

  async deleteRoomEcopedia(roomId: number, bookId: number): Promise<void> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'delete_ecopedia',
        room_id: roomId,
        id: bookId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menghapus buku');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
  },

  async getRoomMeetings(roomId: number): Promise<Meeting[]> {
    const cacheKey = `room:${roomId}:meetings`;
    const cached = getCached<Meeting[]>(cacheKey);
    if (cached) return cached;

    const response = await fetch(`${API_BASE}/room-content.php?room_id=${roomId}&type=meetings`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal memuat pertemuan kelas');
    }
    const mapped: Meeting[] = (data.meetings || []).map((m: any) => ({
      id: m.meeting_code || String(m.id),
      raw_id: Number(m.raw_id !== undefined ? m.raw_id : m.id) || 0,
      meeting_code: m.meeting_code || String(m.id),
      number: Number(m.number),
      title: m.title || '',
      description: m.description || '',
      icon: m.icon || 'science',
      status: m.status || 'scheduled',
      embed_url: m.embed_url || '',
      download_url: m.download_url || ''
    }));
    setCached(cacheKey, mapped, MEETINGS_CACHE_TTL_MS);
    return mapped;
  },

  async saveRoomMeeting(roomId: number, meeting: any): Promise<void> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'save_meeting',
        room_id: roomId,
        ...meeting
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menyimpan pertemuan');
    }
    invalidateCache(`room:${roomId}:meetings`);
  },

  async deleteRoomMeeting(roomId: number, meetingId: number, meetingCode?: string, number?: number): Promise<void> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'delete_meeting',
        room_id: roomId,
        id: meetingId,
        meeting_code: meetingCode || '',
        number: number !== undefined ? number : 0
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menghapus pertemuan');
    }
    invalidateCache(`room:${roomId}:meetings`);
  },

  async resetRoomEcopediaDefault(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'reset_ecopedia_default',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal mengembalikan EcoPedia ke default kelas');
    }
    invalidateCache(`room:${roomId}:ecopedia`);
    return data.message || 'Materi EcoPedia berhasil dikembalikan ke default kelas';
  },

  async applyRoomEcopediaToAll(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'apply_ecopedia_to_all',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menerapkan EcoPedia ke semua kelas');
    }
    invalidateCache('room:');
    return data.message || 'Materi EcoPedia berhasil diterapkan pada semua kelas';
  },

  async resetRoomMeetingsDefault(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'reset_meetings_default',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal mengembalikan modul LKM ke default kelas');
    }
    invalidateCache(`room:${roomId}:meetings`);
    return data.message || 'Modul LKM berhasil dikembalikan ke default kelas';
  },

  async applyRoomMeetingsToAll(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'apply_meetings_to_all',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menerapkan modul LKM ke semua kelas');
    }
    invalidateCache('room:');
    return data.message || 'Modul LKM berhasil diterapkan pada semua kelas';
  },

  async resetRoomEcochallengeDefault(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'reset_ecochallenge_default',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal mengembalikan EcoChallenge ke default kelas');
    }
    return data.message || 'Modul EcoChallenge berhasil dikembalikan ke default kelas';
  },

  async applyRoomEcochallengeToAll(roomId: number): Promise<string> {
    const response = await fetch(`${API_BASE}/room-content.php`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: JSON.stringify({
        action: 'apply_ecochallenge_to_all',
        room_id: roomId
      })
    });
    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || 'Gagal menerapkan EcoChallenge ke semua kelas');
    }
    return data.message || 'Modul EcoChallenge berhasil diterapkan pada semua kelas';
  }
};
