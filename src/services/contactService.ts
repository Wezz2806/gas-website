import { RoomContact } from '../types';
import { getCached, setCached, invalidateCache } from './cache';
import { supabase } from '../lib/supabase';

const CONTACTS_CACHE_TTL_MS = 120_000;

export const contactService = {
  async getRoomContacts(roomId: number): Promise<RoomContact[]> {
    const cacheKey = `contacts:${roomId}`;
    const cached = getCached<RoomContact[]>(cacheKey);
    if (cached) return cached;

    const { data, error } = await supabase
      .from('room_contacts')
      .select('id, room_id, name, role, instansi, email, phone, office_hours, avatar_url, sort_order')
      .eq('room_id', roomId)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      throw new Error(error.message || 'Gagal memuat kontak kelas.');
    }

    const contacts = (data || []) as RoomContact[];
    setCached(cacheKey, contacts, CONTACTS_CACHE_TTL_MS);
    return contacts;
  },

  async saveRoomContact(
    roomId: number,
    contact: Partial<RoomContact> & { id?: number }
  ): Promise<number> {
    const name = String(contact.name || '').trim();
    if (!name) {
      throw new Error('Nama kontak wajib diisi.');
    }

    const payload = {
      room_id: roomId,
      name,
      role: String(contact.role || '').trim(),
      instansi: String(contact.instansi || '').trim(),
      email: String(contact.email || '').trim(),
      phone: String(contact.phone || '').trim(),
      office_hours: String(contact.office_hours || '').trim(),
      avatar_url: String(contact.avatar_url || '').trim(),
      sort_order: Number(contact.sort_order) || 0,
    };

    if (contact.id && contact.id > 0) {
      const { error } = await supabase
        .from('room_contacts')
        .update(payload)
        .eq('id', contact.id)
        .eq('room_id', roomId);

      if (error) {
        throw new Error(error.message || 'Gagal menyimpan kontak.');
      }
      invalidateCache(`contacts:${roomId}`);
      return contact.id;
    }

    const { data, error } = await supabase
      .from('room_contacts')
      .insert(payload)
      .select('id')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal menambahkan kontak.');
    }
    invalidateCache(`contacts:${roomId}`);
    return Number(data.id);
  },

  async deleteRoomContact(roomId: number, id: number): Promise<void> {
    const { error } = await supabase
      .from('room_contacts')
      .delete()
      .eq('id', id)
      .eq('room_id', roomId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus kontak.');
    }
    invalidateCache(`contacts:${roomId}`);
  },

  async copyFromRoom(roomId: number, fromRoomId: number): Promise<string> {
    if (!fromRoomId || fromRoomId === roomId) {
      throw new Error('Kelas sumber tidak valid.');
    }

    const { data: sourceContacts, error: srcErr } = await supabase
      .from('room_contacts')
      .select('name, role, instansi, email, phone, office_hours, avatar_url, sort_order')
      .eq('room_id', fromRoomId)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true });

    if (srcErr) {
      throw new Error(srcErr.message || 'Gagal membaca kontak sumber.');
    }

    const srcList = sourceContacts || [];
    if (srcList.length === 0) {
      return '0 kontak disalin.';
    }

    const { data: maxRows } = await supabase
      .from('room_contacts')
      .select('sort_order')
      .eq('room_id', roomId)
      .order('sort_order', { ascending: false })
      .limit(1);

    const maxOrder = maxRows && maxRows.length > 0 ? Number(maxRows[0].sort_order) : -1;
    const offset = maxOrder + 1;

    const toInsert = srcList.map((c) => ({
      room_id: roomId,
      name: c.name,
      role: c.role,
      instansi: c.instansi,
      email: c.email,
      phone: c.phone,
      office_hours: c.office_hours,
      avatar_url: c.avatar_url,
      sort_order: (Number(c.sort_order) || 0) + offset,
    }));

    const { error: insErr } = await supabase.from('room_contacts').insert(toInsert);
    if (insErr) {
      throw new Error(insErr.message || 'Gagal menyalin kontak.');
    }

    invalidateCache(`contacts:${roomId}`);
    return `${toInsert.length} kontak disalin.`;
  },
};
