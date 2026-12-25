import { AttendanceSession, AttendanceStatus } from '../types';
import { supabase, requireAppUser } from '../lib/supabase';

function computeEffectiveStatus(status: string, closesAt?: string | null): 'open' | 'closed' {
  if (status !== 'open') return 'closed';
  if (closesAt && new Date(closesAt).getTime() <= Date.now()) return 'closed';
  return 'open';
}

function generateAccessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export const attendanceService = {
  async getSessions(roomId: number): Promise<{
    sessions: AttendanceSession[];
    total_members?: number;
    summary?: {
      total: number;
      hadir: number;
      izin: number;
      sakit: number;
      alpa: number;
      counted: number;
      percentage: number;
    };
  }> {
    const appUser = await requireAppUser();
    const isAdmin = appUser.role === 'admin';

    const { data: rawSessions, error: sessErr } = await supabase
      .from('room_attendance_sessions')
      .select('id, room_id, meeting_id, title, session_date, access_code, status, opens_at, closes_at')
      .eq('room_id', roomId)
      .order('session_date', { ascending: false })
      .order('id', { ascending: false });

    if (sessErr) {
      throw new Error(sessErr.message || 'Gagal memuat sesi absensi');
    }

    const sessionList = rawSessions || [];
    const sessionIds = sessionList.map((s) => Number(s.id));

    if (isAdmin) {
      const { count: memberCount } = await supabase
        .from('room_members')
        .select('id', { count: 'exact', head: true })
        .eq('room_id', roomId);

      const totalMembers = Number(memberCount || 0);

      let records: Array<{ session_id: number; status: string }> = [];
      if (sessionIds.length > 0) {
        const { data: recRows } = await supabase
          .from('room_attendance_records')
          .select('session_id, status')
          .in('session_id', sessionIds);
        records = (recRows || []) as Array<{ session_id: number; status: string }>;
      }

      const countsBySession = new Map<number, { hadir: number; izin: number; sakit: number }>();
      for (const r of records) {
        const sid = Number(r.session_id);
        const entry = countsBySession.get(sid) || { hadir: 0, izin: 0, sakit: 0 };
        if (r.status === 'hadir') entry.hadir++;
        else if (r.status === 'izin') entry.izin++;
        else if (r.status === 'sakit') entry.sakit++;
        countsBySession.set(sid, entry);
      }

      const mapped: AttendanceSession[] = sessionList.map((s: any) => {
        const c = countsBySession.get(Number(s.id)) || { hadir: 0, izin: 0, sakit: 0 };
        return {
          id: Number(s.id),
          room_id: Number(s.room_id),
          meeting_id: s.meeting_id,
          title: s.title,
          session_date: s.session_date,
          access_code: s.access_code,
          has_code: Boolean(s.access_code && String(s.access_code).trim() !== ''),
          status: computeEffectiveStatus(s.status, s.closes_at),
          opens_at: s.opens_at,
          closes_at: s.closes_at,
          hadir_count: c.hadir,
          izin_count: c.izin,
          sakit_count: c.sakit,
          total_members: totalMembers,
          alpa_count: Math.max(0, totalMembers - c.hadir - c.izin - c.sakit),
        };
      });

      return { sessions: mapped, total_members: totalMembers };
    }

    // Student view
    const myMap = new Map<number, { status: AttendanceStatus; note: string | null; marked_by: 'self' | 'admin' | null; checked_in_at: string | null }>();
    if (sessionIds.length > 0) {
      const { data: myRows } = await supabase
        .from('room_attendance_records')
        .select('session_id, status, note, marked_by, checked_in_at')
        .eq('student_id', appUser.id)
        .in('session_id', sessionIds);

      for (const r of myRows || []) {
        myMap.set(Number(r.session_id), {
          status: r.status as AttendanceStatus,
          note: r.note ?? null,
          marked_by: (r.marked_by as 'self' | 'admin' | null) ?? null,
          checked_in_at: r.checked_in_at ?? null,
        });
      }
    }

    const summary = {
      total: sessionList.length,
      hadir: 0,
      izin: 0,
      sakit: 0,
      alpa: 0,
      counted: 0,
      percentage: 0,
    };

    const mapped: AttendanceSession[] = sessionList.map((s: any) => {
      const effectiveStatus = computeEffectiveStatus(s.status, s.closes_at);
      const myRec = myMap.get(Number(s.id));
      let myStatus: AttendanceStatus | null = myRec?.status ?? null;
      let myMarkedBy: 'self' | 'admin' | null = myRec?.marked_by ?? null;

      if (myStatus) {
        summary[myStatus]++;
      } else if (effectiveStatus === 'closed') {
        summary.alpa++;
        myStatus = 'alpa';
        myMarkedBy = null;
      }

      return {
        id: Number(s.id),
        room_id: Number(s.room_id),
        meeting_id: s.meeting_id,
        title: s.title,
        session_date: s.session_date,
        has_code: Boolean(s.access_code && String(s.access_code).trim() !== ''),
        status: effectiveStatus,
        opens_at: s.opens_at,
        closes_at: s.closes_at,
        my_status: myStatus,
        my_note: myRec?.note ?? null,
        my_marked_by: myMarkedBy,
        my_checked_in_at: myRec?.checked_in_at ?? null,
      };
    });

    const counted = summary.hadir + summary.izin + summary.sakit + summary.alpa;
    summary.counted = counted;
    summary.percentage = counted > 0 ? Math.round((summary.hadir / counted) * 100) : 0;

    return { sessions: mapped, summary };
  },

  async checkIn(
    sessionId: number,
    accessCode = '',
    status: AttendanceStatus = 'hadir',
    note = ''
  ): Promise<string> {
    const { data, error } = await supabase.rpc('submit_attendance', {
      p_session_id: sessionId,
      p_status: status,
      p_access_code: accessCode,
      p_note: note || null,
    });

    if (error) {
      throw new Error(error.message || 'Gagal mencatat absensi');
    }
    const payload = (data || {}) as { message?: string };
    return payload.message || 'Absensi berhasil!';
  },

  async createSession(payload: {
    room_id: number;
    title: string;
    session_date: string;
    meeting_id?: string;
    access_code?: string;
    duration_minutes?: number;
    generate_code?: boolean;
  }): Promise<number> {
    const appUser = await requireAppUser();
    const title = payload.title.trim();
    if (!payload.room_id || !title) {
      throw new Error('Kelas dan judul sesi wajib diisi.');
    }

    let code = (payload.access_code || '').trim().toUpperCase();
    if (payload.generate_code && !code) {
      code = generateAccessCode();
    }

    const duration = Number(payload.duration_minutes) || 0;
    const closesAt = duration > 0 ? new Date(Date.now() + duration * 60_000).toISOString() : null;

    const { data, error } = await supabase
      .from('room_attendance_sessions')
      .insert({
        room_id: payload.room_id,
        meeting_id: payload.meeting_id || null,
        title,
        session_date: payload.session_date,
        access_code: code || null,
        status: 'open',
        closes_at: closesAt,
        created_by: appUser.id,
      })
      .select('id')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Gagal membuka sesi absensi');
    }
    return Number(data.id);
  },

  async updateSession(payload: {
    session_id: number;
    title: string;
    session_date: string;
    access_code?: string;
    status?: 'open' | 'closed';
  }): Promise<void> {
    const title = payload.title.trim();
    const code = (payload.access_code || '').trim().toUpperCase();

    const updates: Record<string, unknown> = {
      title,
      session_date: payload.session_date,
      access_code: code || null,
    };

    if (payload.status === 'open') {
      updates.status = 'open';
      updates.closes_at = null;
    } else if (payload.status === 'closed') {
      updates.status = 'closed';
      updates.closes_at = new Date().toISOString();
    }

    const { error } = await supabase
      .from('room_attendance_sessions')
      .update(updates)
      .eq('id', payload.session_id);

    if (error) {
      throw new Error(error.message || 'Gagal memperbarui sesi');
    }
  },

  async setStatus(
    sessionId: number,
    status: 'open' | 'closed',
    markUnrecordedAlpa = false
  ): Promise<void> {
    const updates =
      status === 'open'
        ? { status: 'open', closes_at: null }
        : { status: 'closed', closes_at: new Date().toISOString() };

    const { error } = await supabase
      .from('room_attendance_sessions')
      .update(updates)
      .eq('id', sessionId);

    if (error) {
      throw new Error(error.message || 'Gagal mengubah status sesi');
    }

    if (status === 'closed' && markUnrecordedAlpa) {
      const { error: rpcErr } = await supabase.rpc('admin_mark_unrecorded_alpa', {
        p_session_id: sessionId,
      });
      if (rpcErr) {
        throw new Error(rpcErr.message || 'Sesi ditutup, tetapi gagal menandai alpa otomatis.');
      }
    }
  },

  async deleteSession(sessionId: number): Promise<void> {
    await supabase.from('room_attendance_records').delete().eq('session_id', sessionId);
    const { error } = await supabase
      .from('room_attendance_sessions')
      .delete()
      .eq('id', sessionId);

    if (error) {
      throw new Error(error.message || 'Gagal menghapus sesi');
    }
  },

  async getSessionDetail(roomId: number, sessionId: number): Promise<{ session: any; students: any[] }> {
    const { data: sessionRow, error: sessErr } = await supabase
      .from('room_attendance_sessions')
      .select('id, room_id, title, session_date, access_code, status, closes_at')
      .eq('id', sessionId)
      .eq('room_id', roomId)
      .single();

    if (sessErr || !sessionRow) {
      throw new Error('Sesi absensi tidak ditemukan.');
    }

    const { data: memberships } = await supabase
      .from('room_members')
      .select('user_id')
      .eq('room_id', roomId);

    const memberIds = (memberships || []).map((m) => Number(m.user_id));

    let usersList: any[] = [];
    if (memberIds.length > 0) {
      const { data: usersData } = await supabase
        .from('users')
        .select('id, full_name, email, avatar_url')
        .in('id', memberIds)
        .order('full_name', { ascending: true });
      usersList = usersData || [];
    }

    const { data: recRows } = await supabase
      .from('room_attendance_records')
      .select('student_id, status, note, marked_by, checked_in_at')
      .eq('session_id', sessionId);

    const recMap = new Map<number, any>();
    for (const r of recRows || []) {
      recMap.set(Number(r.student_id), r);
    }

    const students = usersList.map((u) => {
      const rec = recMap.get(Number(u.id));
      return {
        id: Number(u.id),
        full_name: u.full_name,
        email: u.email,
        avatar_url: u.avatar_url,
        status: rec?.status || null,
        note: rec?.note || null,
        marked_by: rec?.marked_by || null,
        checked_in_at: rec?.checked_in_at || null,
      };
    });

    return {
      session: {
        id: Number(sessionRow.id),
        title: sessionRow.title,
        session_date: sessionRow.session_date,
        access_code: sessionRow.access_code,
        status: computeEffectiveStatus(sessionRow.status, sessionRow.closes_at),
      },
      students,
    };
  },

  async mark(payload: {
    session_id: number;
    student_id: number;
    status: AttendanceStatus | '';
    note?: string;
  }): Promise<void> {
    if (payload.status === '') {
      const { error } = await supabase
        .from('room_attendance_records')
        .delete()
        .eq('session_id', payload.session_id)
        .eq('student_id', payload.student_id);

      if (error) {
        throw new Error(error.message || 'Gagal menghapus catatan absensi');
      }
      return;
    }

    const { error } = await supabase
      .from('room_attendance_records')
      .upsert(
        {
          session_id: payload.session_id,
          student_id: payload.student_id,
          status: payload.status,
          note: payload.note?.trim().slice(0, 255) || null,
          marked_by: 'admin',
        },
        { onConflict: 'session_id,student_id' }
      );

    if (error) {
      throw new Error(error.message || 'Gagal mengubah status absensi');
    }
  },

  async bulkMark(sessionId: number, status: AttendanceStatus): Promise<string> {
    const { data: sessionRow } = await supabase
      .from('room_attendance_sessions')
      .select('room_id')
      .eq('id', sessionId)
      .single();

    if (!sessionRow) {
      throw new Error('Sesi absensi tidak ditemukan.');
    }

    const { data: memberships } = await supabase
      .from('room_members')
      .select('user_id')
      .eq('room_id', sessionRow.room_id);

    const { data: existing } = await supabase
      .from('room_attendance_records')
      .select('student_id')
      .eq('session_id', sessionId);

    const existingSet = new Set((existing || []).map((e) => Number(e.student_id)));
    const toInsert = (memberships || [])
      .map((m) => Number(m.user_id))
      .filter((uid) => !existingSet.has(uid))
      .map((student_id) => ({
        session_id: sessionId,
        student_id,
        status,
        marked_by: 'admin',
      }));

    if (toInsert.length > 0) {
      const { error } = await supabase
        .from('room_attendance_records')
        .upsert(toInsert, { onConflict: 'session_id,student_id' });
      if (error) {
        throw new Error(error.message || 'Gagal menandai murid sekaligus');
      }
    }

    return `Murid yang belum tercatat ditandai ${status}.`;
  },

  async getRecap(roomId: number): Promise<{ sessions: any[]; members: any[]; records: any[] }> {
    const { data: rawSessions, error: sessErr } = await supabase
      .from('room_attendance_sessions')
      .select('id, title, session_date, status, closes_at')
      .eq('room_id', roomId)
      .order('session_date', { ascending: true })
      .order('id', { ascending: true });

    if (sessErr) {
      throw new Error(sessErr.message || 'Gagal memuat rekap absensi');
    }

    const sessions = (rawSessions || []).map((s: any) => ({
      id: Number(s.id),
      title: s.title,
      session_date: s.session_date,
      status: computeEffectiveStatus(s.status, s.closes_at),
    }));

    const { data: memberships } = await supabase
      .from('room_members')
      .select('user_id')
      .eq('room_id', roomId);

    const memberIds = (memberships || []).map((m) => Number(m.user_id));

    let members: any[] = [];
    if (memberIds.length > 0) {
      const { data: usersData } = await supabase
        .from('users')
        .select('id, full_name, email, avatar_url')
        .in('id', memberIds)
        .order('full_name', { ascending: true });
      members = usersData || [];
    }

    const sessionIds = sessions.map((s) => s.id);
    let records: any[] = [];
    if (sessionIds.length > 0) {
      const { data: recRows } = await supabase
        .from('room_attendance_records')
        .select('session_id, student_id, status, note')
        .in('session_id', sessionIds);
      records = recRows || [];
    }

    return { sessions, members, records };
  },
};
