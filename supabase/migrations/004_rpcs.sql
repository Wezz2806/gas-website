-- ============================================================================
-- GAS Website - PostgreSQL RPCs (Atomic, Admin, & Safe Joined Reads)
-- ============================================================================

-- 1. SAFE JOINED READS (never expose users.email or password_hash to non-admins)

CREATE OR REPLACE FUNCTION public.get_my_rooms()
RETURNS TABLE (
    id INTEGER,
    name VARCHAR,
    description TEXT,
    room_key VARCHAR,
    cover_image VARCHAR,
    created_by INTEGER,
    gamification_enabled BOOLEAN,
    is_active BOOLEAN,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ,
    creator_name VARCHAR,
    members_count BIGINT,
    is_member INTEGER,
    joined_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid INTEGER := public.current_user_id();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    IF public.is_admin() THEN
        RETURN QUERY
        SELECT r.id, r.name, r.description, r.room_key, r.cover_image,
               r.created_by, r.gamification_enabled, r.is_active,
               r.created_at, r.updated_at,
               u.full_name AS creator_name,
               (SELECT COUNT(*) FROM public.room_members rm WHERE rm.room_id = r.id) AS members_count,
               1 AS is_member,
               r.created_at AS joined_at
        FROM public.rooms r
        LEFT JOIN public.users u ON r.created_by = u.id
        ORDER BY r.created_at DESC;
    ELSE
        RETURN QUERY
        SELECT r.id, r.name, r.description, r.room_key, r.cover_image,
               r.created_by, r.gamification_enabled, r.is_active,
               r.created_at, r.updated_at,
               u.full_name AS creator_name,
               (SELECT COUNT(*) FROM public.room_members rm2 WHERE rm2.room_id = r.id) AS members_count,
               1 AS is_member,
               rm.joined_at
        FROM public.rooms r
        JOIN public.room_members rm ON r.id = rm.room_id AND rm.user_id = v_uid
        LEFT JOIN public.users u ON r.created_by = u.id
        WHERE r.is_active = TRUE
        ORDER BY rm.joined_at DESC;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_videos_with_authors(p_room_id INTEGER DEFAULT NULL)
RETURNS TABLE (
    id INTEGER,
    student_id INTEGER,
    room_id INTEGER,
    title VARCHAR,
    category VARCHAR,
    duration VARCHAR,
    filename VARCHAR,
    original_name VARCHAR,
    storage_url TEXT,
    storage_public_id TEXT,
    status TEXT,
    reject_reason VARCHAR,
    views INTEGER,
    likes INTEGER,
    submitted_at TIMESTAMPTZ,
    approved_at TIMESTAMPTZ,
    student_name VARCHAR,
    comments_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid INTEGER := public.current_user_id();
    v_admin BOOLEAN := public.is_admin();
BEGIN
    IF p_room_id IS NOT NULL AND p_room_id > 0 AND NOT v_admin AND NOT public.is_room_member(p_room_id) THEN
        RAISE EXCEPTION 'Akses kelas ditolak.';
    END IF;

    RETURN QUERY
    SELECT v.id, v.student_id, v.room_id, v.title, v.category, v.duration,
           v.filename, v.original_name, v.storage_url, v.storage_public_id,
           v.status, v.reject_reason, v.views, v.likes, v.submitted_at, v.approved_at,
           u.full_name AS student_name,
           (SELECT COUNT(*) FROM public.eco_creation_video_comments c WHERE c.video_id = v.id) AS comments_count
    FROM public.eco_creation_videos v
    JOIN public.users u ON v.student_id = u.id
    WHERE (
        (p_room_id IS NOT NULL AND p_room_id > 0 AND (v.room_id = p_room_id OR v.room_id IS NULL))
        OR ((p_room_id IS NULL OR p_room_id <= 0) AND (v.room_id IS NULL OR v_admin OR v.student_id = v_uid OR public.is_room_member(v.room_id)))
    )
    ORDER BY v.submitted_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_video_comments_with_authors(p_video_id INTEGER)
RETURNS TABLE (
    id INTEGER,
    video_id INTEGER,
    student_id INTEGER,
    author VARCHAR,
    avatar_url VARCHAR,
    content TEXT,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_room_id INTEGER;
    v_owner INTEGER;
BEGIN
    SELECT v.room_id, v.student_id INTO v_room_id, v_owner
    FROM public.eco_creation_videos v WHERE v.id = p_video_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_room_id IS NOT NULL AND NOT public.is_admin() AND v_owner IS DISTINCT FROM public.current_user_id() AND NOT public.is_room_member(v_room_id) THEN
        RAISE EXCEPTION 'Akses ditolak.';
    END IF;

    RETURN QUERY
    SELECT c.id, c.video_id, c.student_id, u.full_name AS author, u.avatar_url, c.content, c.created_at
    FROM public.eco_creation_video_comments c
    JOIN public.users u ON u.id = c.student_id
    WHERE c.video_id = p_video_id
    ORDER BY c.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_challenge_comments_with_authors(p_room_id INTEGER DEFAULT NULL)
RETURNS TABLE (
    id INTEGER,
    student_id INTEGER,
    room_id INTEGER,
    content TEXT,
    created_at TIMESTAMPTZ,
    author VARCHAR
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
    IF p_room_id IS NOT NULL AND p_room_id > 0 AND NOT public.is_admin() AND NOT public.is_room_member(p_room_id) THEN
        RAISE EXCEPTION 'Akses ditolak.';
    END IF;

    RETURN QUERY
    SELECT c.id, c.student_id, c.room_id, c.content, c.created_at, u.full_name AS author
    FROM public.eco_challenge_comments c
    JOIN public.users u ON u.id = c.student_id
    WHERE (
        (p_room_id IS NOT NULL AND p_room_id > 0 AND (c.room_id = p_room_id OR c.room_id IS NULL))
        OR ((p_room_id IS NULL OR p_room_id <= 0) AND (c.room_id IS NULL OR public.is_admin() OR public.is_room_member(c.room_id)))
    )
    ORDER BY c.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_assignment_detail_data(p_assignment_id INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid INTEGER := public.current_user_id();
    v_admin BOOLEAN := public.is_admin();
    v_assign JSONB;
    v_room_id INTEGER;
    v_comments JSONB;
    v_private_comments JSONB;
    v_my_sub JSONB;
    v_all_subs JSONB := '[]'::jsonb;
    v_members JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;

    SELECT a.room_id,
           to_jsonb(a) || jsonb_build_object('creator_name', u.full_name, 'creator_avatar', u.avatar_url)
    INTO v_room_id, v_assign
    FROM public.room_assignments a
    JOIN public.users u ON u.id = a.created_by
    WHERE a.id = p_assignment_id;

    IF v_assign IS NULL THEN
        RAISE EXCEPTION 'Tugas tidak ditemukan.';
    END IF;

    IF NOT v_admin AND NOT public.is_room_member(v_room_id) THEN
        RAISE EXCEPTION 'Akses ditolak.';
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', c.id,
            'assignment_id', c.assignment_id,
            'user_id', c.user_id,
            'content', c.content,
            'comment_type', c.comment_type,
            'target_student_id', c.target_student_id,
            'created_at', c.created_at,
            'author_name', u.full_name,
            'author_role', u.role,
            'author_avatar', u.avatar_url
        ) ORDER BY c.created_at ASC
    ), '[]'::jsonb)
    INTO v_comments
    FROM public.assignment_comments c
    JOIN public.users u ON u.id = c.user_id
    WHERE c.assignment_id = p_assignment_id AND c.comment_type = 'class';

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', c.id,
            'assignment_id', c.assignment_id,
            'user_id', c.user_id,
            'content', c.content,
            'comment_type', c.comment_type,
            'target_student_id', c.target_student_id,
            'created_at', c.created_at,
            'author_name', u.full_name,
            'author_role', u.role,
            'author_avatar', u.avatar_url
        ) ORDER BY c.created_at ASC
    ), '[]'::jsonb)
    INTO v_private_comments
    FROM public.assignment_comments c
    JOIN public.users u ON u.id = c.user_id
    WHERE c.assignment_id = p_assignment_id
      AND c.comment_type = 'private'
      AND (v_admin OR c.user_id = v_uid OR c.target_student_id = v_uid);

    SELECT to_jsonb(s) INTO v_my_sub
    FROM public.assignment_submissions s
    WHERE s.assignment_id = p_assignment_id AND s.student_id = v_uid
    LIMIT 1;

    IF v_admin THEN
        SELECT COALESCE(jsonb_agg(
            to_jsonb(s) || jsonb_build_object(
                'student_name', u.full_name,
                'student_email', u.email,
                'student_avatar', u.avatar_url
            ) ORDER BY s.submitted_at DESC
        ), '[]'::jsonb)
        INTO v_all_subs
        FROM public.assignment_submissions s
        JOIN public.users u ON u.id = s.student_id
        WHERE s.assignment_id = p_assignment_id;

        SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
                'id', u.id,
                'full_name', u.full_name,
                'email', u.email,
                'avatar_url', u.avatar_url
            ) ORDER BY u.full_name ASC
        ), '[]'::jsonb)
        INTO v_members
        FROM public.room_members rm
        JOIN public.users u ON u.id = rm.user_id
        WHERE rm.room_id = v_room_id AND u.role = 'student';
    END IF;

    RETURN jsonb_build_object(
        'assignment', v_assign,
        'comments', v_comments,
        'private_comments', v_private_comments,
        'my_submission', v_my_sub,
        'all_submissions', v_all_subs,
        'members', v_members
    );
END;
$$;

-- 2. STUDENT ATOMIC ACTIONS

CREATE OR REPLACE FUNCTION public.join_room_by_key(p_room_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid INTEGER := public.current_user_id();
    v_room public.rooms%ROWTYPE;
    v_already BOOLEAN;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;
    IF NULLIF(TRIM(p_room_key), '') IS NULL THEN
        RAISE EXCEPTION 'Kunci kelas wajib diisi.';
    END IF;

    SELECT * INTO v_room
    FROM public.rooms
    WHERE UPPER(room_key) = UPPER(TRIM(p_room_key))
      AND is_active = TRUE
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Kunci kelas tidak valid atau kelas tidak aktif.';
    END IF;

    SELECT EXISTS(
        SELECT 1 FROM public.room_members WHERE room_id = v_room.id AND user_id = v_uid
    ) INTO v_already;

    IF v_already THEN
        RETURN jsonb_build_object(
            'already_member', TRUE,
            'message', 'Anda sudah terdaftar di kelas ini.',
            'room', to_jsonb(v_room)
        );
    END IF;

    INSERT INTO public.room_members (room_id, user_id)
    VALUES (v_room.id, v_uid);

    RETURN jsonb_build_object(
        'already_member', FALSE,
        'message', 'Berhasil bergabung dengan kelas ' || v_room.name || '!',
        'room', to_jsonb(v_room)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_attendance(
    p_session_id INTEGER,
    p_status TEXT DEFAULT 'hadir',
    p_access_code TEXT DEFAULT '',
    p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid INTEGER := public.current_user_id();
    v_sess public.room_attendance_sessions%ROWTYPE;
    v_existing public.room_attendance_records%ROWTYPE;
    v_status TEXT := LOWER(TRIM(COALESCE(p_status, 'hadir')));
    v_note TEXT := NULLIF(TRIM(COALESCE(p_note, '')), '');
    v_code TEXT := UPPER(TRIM(COALESCE(p_access_code, '')));
    v_label TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Autentikasi diperlukan.';
    END IF;
    IF v_status NOT IN ('hadir', 'izin', 'sakit') THEN
        v_status := 'hadir';
    END IF;

    SELECT * INTO v_sess FROM public.room_attendance_sessions WHERE id = p_session_id LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sesi absensi tidak ditemukan.';
    END IF;
    IF NOT public.is_room_member(v_sess.room_id) AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Anda bukan anggota kelas ini.';
    END IF;
    IF v_sess.status <> 'open' OR (v_sess.closes_at IS NOT NULL AND v_sess.closes_at <= NOW()) THEN
        RAISE EXCEPTION 'Sesi absensi sudah ditutup.';
    END IF;

    IF v_status = 'hadir' AND COALESCE(v_sess.access_code, '') <> '' AND UPPER(v_sess.access_code) <> v_code THEN
        RAISE EXCEPTION 'Kode absensi salah atau belum diisi.';
    END IF;

    IF v_status IN ('izin', 'sakit') AND v_note IS NULL THEN
        v_label := CASE WHEN v_status = 'izin' THEN 'Izin' ELSE 'Sakit' END;
        RAISE EXCEPTION 'Mohon sertakan alasan/keterangan % Anda.', v_label;
    END IF;

    SELECT * INTO v_existing
    FROM public.room_attendance_records
    WHERE session_id = p_session_id AND student_id = v_uid
    LIMIT 1;

    IF FOUND THEN
        IF v_existing.marked_by = 'admin' THEN
            RAISE EXCEPTION 'Kehadiran Anda sudah dicatat oleh guru (%).', INITCAP(v_existing.status);
        END IF;
        RAISE EXCEPTION 'Anda sudah melakukan absensi pada sesi ini (%).', INITCAP(v_existing.status);
    END IF;

    INSERT INTO public.room_attendance_records (session_id, student_id, status, note, marked_by)
    VALUES (p_session_id, v_uid, v_status, v_note, 'self');

    v_label := CASE v_status WHEN 'hadir' THEN 'Hadir' WHEN 'izin' THEN 'Izin' ELSE 'Sakit' END;
    RETURN jsonb_build_object('success', TRUE, 'message', 'Absensi berhasil. Anda tercatat ' || v_label || '.');
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_video_view(p_video_id INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_views INTEGER;
BEGIN
    UPDATE public.eco_creation_videos
    SET views = views + 1
    WHERE id = p_video_id
    RETURNING views INTO v_views;
    RETURN COALESCE(v_views, 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.like_video(p_video_id INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_likes INTEGER;
BEGIN
    UPDATE public.eco_creation_videos
    SET likes = likes + 1
    WHERE id = p_video_id
    RETURNING likes INTO v_likes;
    RETURN COALESCE(v_likes, 0);
END;
$$;

-- 3. ADMIN ATOMIC RPCS

CREATE OR REPLACE FUNCTION public.admin_create_room(
    p_name TEXT,
    p_room_key TEXT,
    p_description TEXT DEFAULT '',
    p_cover_image TEXT DEFAULT '',
    p_copy_contacts_from INTEGER DEFAULT 0
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_admin_id INTEGER := public.current_user_id();
    v_new_id INTEGER;
    v_cover TEXT;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;
    IF NULLIF(TRIM(p_name), '') IS NULL OR NULLIF(TRIM(p_room_key), '') IS NULL THEN
        RAISE EXCEPTION 'Nama kelas dan kunci kelas wajib diisi.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.rooms WHERE UPPER(room_key) = UPPER(TRIM(p_room_key))) THEN
        RAISE EXCEPTION 'Kunci kelas tersebut sudah digunakan. Silakan gunakan kunci lain.';
    END IF;

    v_cover := COALESCE(NULLIF(TRIM(p_cover_image), ''), 'https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?auto=format&fit=crop&w=800&q=80');

    INSERT INTO public.rooms (name, description, room_key, cover_image, created_by, is_active)
    VALUES (TRIM(p_name), COALESCE(TRIM(p_description), ''), TRIM(p_room_key), v_cover, v_admin_id, TRUE)
    RETURNING id INTO v_new_id;

    IF p_copy_contacts_from > 0 THEN
        INSERT INTO public.room_contacts (room_id, name, role, instansi, email, phone, office_hours, avatar_url, sort_order)
        SELECT v_new_id, name, role, instansi, email, phone, office_hours, avatar_url, sort_order
        FROM public.room_contacts WHERE room_id = p_copy_contacts_from;
    END IF;

    INSERT INTO public.room_meetings (room_id, meeting_code, number, title, description, icon, status, embed_url, download_url)
    SELECT v_new_id, id, number, title, description, icon, status, embed_url, download_url
    FROM public.ecolab_meetings;

    INSERT INTO public.room_ecopedia (room_id, title, category, cover_url, description, content, pdf_url, flip_url, sort_order)
    SELECT v_new_id, title, category, cover_url, description, content, pdf_url, flip_url, 0
    FROM public.ecopedia_books;

    INSERT INTO public.room_test_cases (room_id, case_number, title, content_json, questions_json)
    SELECT v_new_id, id, title, content_json, questions_json
    FROM public.test_cases;

    INSERT INTO public.room_survey_questions (room_id, question_order, text, is_active)
    SELECT v_new_id, question_order, text, is_active
    FROM public.survey_questions;

    INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, room_id, details_json)
    VALUES (v_admin_id, 'create_room', 'room', v_new_id::TEXT, v_new_id, jsonb_build_object('name', TRIM(p_name), 'room_key', TRIM(p_room_key))::TEXT);

    RETURN v_new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_room(p_room_id INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_admin_id INTEGER := public.current_user_id();
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    DELETE FROM public.room_attendance_records
    WHERE session_id IN (SELECT id FROM public.room_attendance_sessions WHERE room_id = p_room_id);

    DELETE FROM public.room_attendance_sessions WHERE room_id = p_room_id;
    DELETE FROM public.room_contacts WHERE room_id = p_room_id;
    DELETE FROM public.room_members WHERE room_id = p_room_id;
    DELETE FROM public.room_meetings WHERE room_id = p_room_id;
    DELETE FROM public.room_ecopedia WHERE room_id = p_room_id;
    DELETE FROM public.room_test_cases WHERE room_id = p_room_id;
    DELETE FROM public.room_survey_questions WHERE room_id = p_room_id;
    DELETE FROM public.rooms WHERE id = p_room_id;

    INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, room_id)
    VALUES (v_admin_id, 'delete_room', 'room', p_room_id::TEXT, p_room_id);

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_room_content(p_room_id INTEGER, p_section TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_admin_id INTEGER := public.current_user_id();
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    IF p_section = 'ecopedia' THEN
        DELETE FROM public.room_ecopedia WHERE room_id = p_room_id;
        INSERT INTO public.room_ecopedia (room_id, title, category, cover_url, description, content, pdf_url, flip_url, sort_order)
        SELECT p_room_id, title, category, cover_url, description, content, pdf_url, flip_url, 0
        FROM public.ecopedia_books ORDER BY id ASC;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id) VALUES (v_admin_id, 'reset_ecopedia_default', 'ecopedia', p_room_id);
        RETURN 'Materi EcoPedia berhasil dikembalikan ke default kelas.';
    ELSIF p_section = 'meetings' THEN
        DELETE FROM public.room_meetings WHERE room_id = p_room_id;
        INSERT INTO public.room_meetings (room_id, meeting_code, number, title, description, icon, status, embed_url, download_url)
        SELECT p_room_id, id, number, title, description, icon, status, embed_url, download_url
        FROM public.ecolab_meetings ORDER BY number ASC;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id) VALUES (v_admin_id, 'reset_meetings_default', 'meeting', p_room_id);
        RETURN 'Modul pertemuan LKM berhasil dikembalikan ke default kelas.';
    ELSIF p_section = 'ecochallenge' THEN
        IF p_room_id > 0 THEN
            DELETE FROM public.room_test_cases WHERE room_id = p_room_id;
            DELETE FROM public.room_survey_questions WHERE room_id = p_room_id;
            INSERT INTO public.room_test_cases (room_id, case_number, title, content_json, questions_json)
            SELECT p_room_id, id, title, content_json, questions_json FROM public.test_cases ORDER BY id ASC;
            INSERT INTO public.room_survey_questions (room_id, question_order, text, is_active)
            SELECT p_room_id, question_order, text, is_active FROM public.survey_questions WHERE is_active = TRUE ORDER BY question_order ASC;
        ELSE
            DELETE FROM public.room_test_cases;
            DELETE FROM public.room_survey_questions;
        END IF;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id)
        VALUES (v_admin_id, 'reset_ecochallenge_default', 'ecochallenge', NULLIF(p_room_id, 0));
        RETURN 'Modul EcoChallenge berhasil dikembalikan ke default kelas.';
    ELSE
        RAISE EXCEPTION 'Section tidak valid: %', p_section;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_apply_room_content_to_all(p_source_room_id INTEGER, p_section TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_admin_id INTEGER := public.current_user_id();
    v_target_count INTEGER := 0;
    v_has_source BOOLEAN := FALSE;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    SELECT COUNT(*) INTO v_target_count FROM public.rooms WHERE id <> COALESCE(p_source_room_id, 0);

    IF p_section = 'ecopedia' THEN
        IF v_target_count > 0 THEN
            SELECT EXISTS(SELECT 1 FROM public.room_ecopedia WHERE room_id = p_source_room_id) INTO v_has_source;
            DELETE FROM public.room_ecopedia WHERE room_id <> p_source_room_id;
            IF v_has_source THEN
                INSERT INTO public.room_ecopedia (room_id, title, category, cover_url, description, content, pdf_url, flip_url, sort_order)
                SELECT r.id, src.title, src.category, src.cover_url, src.description, src.content, src.pdf_url, src.flip_url, src.sort_order
                FROM public.rooms r
                CROSS JOIN (SELECT title, category, cover_url, description, content, pdf_url, flip_url, sort_order FROM public.room_ecopedia WHERE room_id = p_source_room_id ORDER BY sort_order ASC, id ASC) src
                WHERE r.id <> p_source_room_id;
            ELSE
                INSERT INTO public.room_ecopedia (room_id, title, category, cover_url, description, content, pdf_url, flip_url, sort_order)
                SELECT r.id, def.title, def.category, def.cover_url, def.description, def.content, def.pdf_url, def.flip_url, 0
                FROM public.rooms r
                CROSS JOIN (SELECT title, category, cover_url, description, content, pdf_url, flip_url FROM public.ecopedia_books ORDER BY id ASC) def
                WHERE r.id <> p_source_room_id;
            END IF;
        END IF;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id, details_json)
        VALUES (v_admin_id, 'apply_ecopedia_to_all', 'ecopedia', p_source_room_id, jsonb_build_object('target_rooms_count', v_target_count)::TEXT);
        RETURN 'Materi EcoPedia berhasil diterapkan pada semua kelas.';
    ELSIF p_section = 'meetings' THEN
        IF v_target_count > 0 THEN
            SELECT EXISTS(SELECT 1 FROM public.room_meetings WHERE room_id = p_source_room_id) INTO v_has_source;
            DELETE FROM public.room_meetings WHERE room_id <> p_source_room_id;
            IF v_has_source THEN
                INSERT INTO public.room_meetings (room_id, meeting_code, number, title, description, icon, status, embed_url, download_url)
                SELECT r.id, src.meeting_code, src.number, src.title, src.description, src.icon, src.status, src.embed_url, src.download_url
                FROM public.rooms r
                CROSS JOIN (SELECT meeting_code, number, title, description, icon, status, embed_url, download_url FROM public.room_meetings WHERE room_id = p_source_room_id ORDER BY number ASC, id ASC) src
                WHERE r.id <> p_source_room_id;
            ELSE
                INSERT INTO public.room_meetings (room_id, meeting_code, number, title, description, icon, status, embed_url, download_url)
                SELECT r.id, def.id, def.number, def.title, def.description, def.icon, def.status, def.embed_url, def.download_url
                FROM public.rooms r
                CROSS JOIN (SELECT id, number, title, description, icon, status, embed_url, download_url FROM public.ecolab_meetings ORDER BY number ASC) def
                WHERE r.id <> p_source_room_id;
            END IF;
        END IF;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id, details_json)
        VALUES (v_admin_id, 'apply_meetings_to_all', 'meeting', p_source_room_id, jsonb_build_object('target_rooms_count', v_target_count)::TEXT);
        RETURN 'Modul pertemuan LKM berhasil diterapkan pada semua kelas.';
    ELSIF p_section = 'ecochallenge' THEN
        IF v_target_count > 0 THEN
            SELECT EXISTS(SELECT 1 FROM public.room_test_cases WHERE room_id = COALESCE(p_source_room_id, 0)) INTO v_has_source;
            DELETE FROM public.room_test_cases WHERE room_id <> COALESCE(p_source_room_id, 0);
            IF p_source_room_id > 0 AND v_has_source THEN
                INSERT INTO public.room_test_cases (room_id, case_number, title, content_json, questions_json)
                SELECT r.id, src.case_number, src.title, src.content_json, src.questions_json
                FROM public.rooms r
                CROSS JOIN (SELECT case_number, title, content_json, questions_json FROM public.room_test_cases WHERE room_id = p_source_room_id ORDER BY case_number ASC) src
                WHERE r.id <> p_source_room_id;
            ELSE
                INSERT INTO public.room_test_cases (room_id, case_number, title, content_json, questions_json)
                SELECT r.id, def.id, def.title, def.content_json, def.questions_json
                FROM public.rooms r
                CROSS JOIN (SELECT id, title, content_json, questions_json FROM public.test_cases ORDER BY id ASC) def
                WHERE r.id <> COALESCE(p_source_room_id, 0);
            END IF;

            SELECT EXISTS(SELECT 1 FROM public.room_survey_questions WHERE room_id = COALESCE(p_source_room_id, 0) AND is_active = TRUE) INTO v_has_source;
            DELETE FROM public.room_survey_questions WHERE room_id <> COALESCE(p_source_room_id, 0);
            IF p_source_room_id > 0 AND v_has_source THEN
                INSERT INTO public.room_survey_questions (room_id, question_order, text, is_active)
                SELECT r.id, src.question_order, src.text, src.is_active
                FROM public.rooms r
                CROSS JOIN (SELECT question_order, text, is_active FROM public.room_survey_questions WHERE room_id = p_source_room_id AND is_active = TRUE ORDER BY question_order ASC) src
                WHERE r.id <> p_source_room_id;
            ELSE
                INSERT INTO public.room_survey_questions (room_id, question_order, text, is_active)
                SELECT r.id, def.question_order, def.text, def.is_active
                FROM public.rooms r
                CROSS JOIN (SELECT question_order, text, is_active FROM public.survey_questions WHERE is_active = TRUE ORDER BY question_order ASC) def
                WHERE r.id <> COALESCE(p_source_room_id, 0);
            END IF;
        END IF;
        INSERT INTO public.admin_audit_logs (admin_id, action, target_type, room_id, details_json)
        VALUES (v_admin_id, 'apply_ecochallenge_to_all', 'ecochallenge', NULLIF(p_source_room_id, 0), jsonb_build_object('target_rooms_count', v_target_count)::TEXT);
        RETURN 'Modul EcoChallenge berhasil diterapkan pada semua kelas.';
    ELSE
        RAISE EXCEPTION 'Section tidak valid: %', p_section;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_test_case(p_case_id INTEGER, p_room_id INTEGER DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_rec RECORD;
    v_idx INTEGER := 1;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    IF p_room_id IS NOT NULL AND p_room_id > 0 THEN
        DELETE FROM public.room_test_cases WHERE room_id = p_room_id AND case_number = p_case_id;
        FOR v_rec IN SELECT id FROM public.room_test_cases WHERE room_id = p_room_id ORDER BY case_number ASC LOOP
            UPDATE public.room_test_cases SET case_number = v_idx WHERE id = v_rec.id;
            v_idx := v_idx + 1;
        END LOOP;
    ELSE
        DELETE FROM public.test_cases WHERE id = p_case_id;
        UPDATE public.test_cases SET id = id + 10000;
        FOR v_rec IN SELECT id FROM public.test_cases ORDER BY id ASC LOOP
            UPDATE public.test_cases SET id = v_idx WHERE id = v_rec.id;
            v_idx := v_idx + 1;
        END LOOP;
    END IF;

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_mark_unrecorded_alpa(p_session_id INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_room_id INTEGER;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    SELECT room_id INTO v_room_id FROM public.room_attendance_sessions WHERE id = p_session_id;
    IF v_room_id IS NULL THEN
        RETURN 0;
    END IF;

    INSERT INTO public.room_attendance_records (session_id, student_id, status, marked_by)
    SELECT p_session_id, rm.user_id, 'alpa', 'admin'
    FROM public.room_members rm
    JOIN public.users u ON u.id = rm.user_id
    WHERE rm.room_id = v_room_id
      AND u.role = 'student'
      AND NOT EXISTS (
          SELECT 1 FROM public.room_attendance_records ar
          WHERE ar.session_id = p_session_id AND ar.student_id = rm.user_id
      )
    ON CONFLICT (session_id, student_id)
    DO UPDATE SET status = 'alpa', marked_by = 'admin';

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_user_role(p_user_id INTEGER, p_role TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_admin_id INTEGER := public.current_user_id();
    v_old_role TEXT;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;
    IF p_role NOT IN ('student', 'admin') THEN
        RAISE EXCEPTION 'Role tidak valid.';
    END IF;
    IF p_user_id = v_admin_id AND p_role <> 'admin' THEN
        RAISE EXCEPTION 'Tidak dapat menurunkan role akun admin yang sedang login.';
    END IF;

    SELECT role INTO v_old_role FROM public.users WHERE id = p_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pengguna tidak ditemukan.';
    END IF;

    UPDATE public.users SET role = p_role WHERE id = p_user_id;

    INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, details_json)
    VALUES (v_admin_id, 'update_user_role', 'user', p_user_id::TEXT, jsonb_build_object('old_role', v_old_role, 'new_role', p_role)::TEXT);

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_dashboard_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_stats JSONB;
    v_rooms JSONB;
    v_activity JSONB;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    SELECT jsonb_build_object(
        'total_users', (SELECT COUNT(*) FROM public.users),
        'total_students', (SELECT COUNT(*) FROM public.users WHERE role = 'student'),
        'total_admins', (SELECT COUNT(*) FROM public.users WHERE role = 'admin'),
        'total_rooms', (SELECT COUNT(*) FROM public.rooms),
        'active_rooms', (SELECT COUNT(*) FROM public.rooms WHERE is_active = TRUE),
        'total_submissions', (SELECT COUNT(*) FROM public.student_submissions),
        'pending_submissions', (SELECT COUNT(*) FROM public.student_submissions WHERE status = 'pending'),
        'total_videos', (SELECT COUNT(*) FROM public.eco_creation_videos),
        'pending_videos', (SELECT COUNT(*) FROM public.eco_creation_videos WHERE status = 'pending'),
        'total_journals', (SELECT COUNT(DISTINCT student_id) FROM public.sustainability_journals),
        'total_surveys', (SELECT COUNT(*) FROM public.student_surveys),
        'total_tests', (SELECT COUNT(*) FROM public.student_tests WHERE submitted = TRUE),
        'open_attendance', (SELECT COUNT(*) FROM public.room_attendance_sessions WHERE status = 'open')
    ) INTO v_stats;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', r.id,
            'name', r.name,
            'room_key', r.room_key,
            'cover_image', r.cover_image,
            'is_active', r.is_active,
            'members_count', (SELECT COUNT(*) FROM public.room_members rm WHERE rm.room_id = r.id),
            'pending_lkm', (SELECT COUNT(*) FROM public.student_submissions ss WHERE ss.room_id = r.id AND ss.status = 'pending'),
            'pending_videos', (SELECT COUNT(*) FROM public.eco_creation_videos ev WHERE ev.room_id = r.id AND ev.status = 'pending'),
            'open_sessions', (SELECT COUNT(*) FROM public.room_attendance_sessions s WHERE s.room_id = r.id AND s.status = 'open')
        ) ORDER BY r.is_active DESC, r.created_at DESC
    ), '[]'::jsonb)
    INTO v_rooms
    FROM public.rooms r;

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'at' DESC), '[]'::jsonb)
    INTO v_activity
    FROM (
        (
            SELECT jsonb_build_object(
                'type', 'lkm',
                'text', u.full_name || ' mengumpulkan LKM (' || ss.meeting_id || ')',
                'room_id', r.id,
                'room_name', r.name,
                'at', ss.submitted_at
            ) AS item
            FROM public.student_submissions ss
            JOIN public.users u ON u.id = ss.student_id
            LEFT JOIN public.rooms r ON r.id = ss.room_id
            ORDER BY ss.submitted_at DESC LIMIT 8
        )
        UNION ALL
        (
            SELECT jsonb_build_object(
                'type', 'video',
                'text', u.full_name || ' mengunggah video "' || ev.title || '"',
                'room_id', r.id,
                'room_name', r.name,
                'at', ev.submitted_at
            ) AS item
            FROM public.eco_creation_videos ev
            JOIN public.users u ON u.id = ev.student_id
            LEFT JOIN public.rooms r ON r.id = ev.room_id
            ORDER BY ev.submitted_at DESC LIMIT 8
        )
        UNION ALL
        (
            SELECT jsonb_build_object(
                'type', 'join',
                'text', u.full_name || ' bergabung ke kelas',
                'room_id', r.id,
                'room_name', r.name,
                'at', rm.joined_at
            ) AS item
            FROM public.room_members rm
            JOIN public.users u ON u.id = rm.user_id
            JOIN public.rooms r ON r.id = rm.room_id
            ORDER BY rm.joined_at DESC LIMIT 8
        )
    ) sub
    LIMIT 10;

    RETURN jsonb_build_object('stats', v_stats, 'rooms', v_rooms, 'activity', v_activity);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_room_stats(p_room_id INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_room JSONB;
    v_stats JSONB;
    v_lkm_per_meeting JSONB;
    v_recent JSONB;
    v_members_count BIGINT;
    v_sessions_total BIGINT;
    v_hadir_total BIGINT;
    v_slots BIGINT;
    v_att_rate INTEGER;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses admin diperlukan.';
    END IF;

    SELECT jsonb_build_object(
        'id', id, 'name', name, 'description', description, 'room_key', room_key,
        'cover_image', cover_image, 'is_active', is_active, 'created_at', created_at
    ) INTO v_room
    FROM public.rooms WHERE id = p_room_id;

    IF v_room IS NULL THEN
        RAISE EXCEPTION 'Kelas tidak ditemukan.';
    END IF;

    SELECT COUNT(*) INTO v_members_count FROM public.room_members WHERE room_id = p_room_id;
    SELECT COUNT(*) INTO v_sessions_total FROM public.room_attendance_sessions WHERE room_id = p_room_id;
    SELECT COUNT(*) INTO v_hadir_total
    FROM public.room_attendance_records r
    JOIN public.room_attendance_sessions s ON s.id = r.session_id
    WHERE s.room_id = p_room_id AND r.status = 'hadir';

    v_slots := v_sessions_total * v_members_count;
    v_att_rate := CASE WHEN v_slots > 0 THEN ROUND((v_hadir_total::NUMERIC / v_slots::NUMERIC) * 100)::INTEGER ELSE 0 END;

    SELECT jsonb_build_object(
        'members_count', v_members_count,
        'meetings_count', (SELECT COUNT(*) FROM public.room_meetings WHERE room_id = p_room_id),
        'books_count', (SELECT COUNT(*) FROM public.room_ecopedia WHERE room_id = p_room_id),
        'contacts_count', (SELECT COUNT(*) FROM public.room_contacts WHERE room_id = p_room_id),
        'lkm_total', (SELECT COUNT(*) FROM public.student_submissions WHERE room_id = p_room_id),
        'lkm_pending', (SELECT COUNT(*) FROM public.student_submissions WHERE room_id = p_room_id AND status = 'pending'),
        'videos_total', (SELECT COUNT(*) FROM public.eco_creation_videos WHERE room_id = p_room_id),
        'videos_pending', (SELECT COUNT(*) FROM public.eco_creation_videos WHERE room_id = p_room_id AND status = 'pending'),
        'sessions_total', v_sessions_total,
        'sessions_open', (SELECT COUNT(*) FROM public.room_attendance_sessions WHERE room_id = p_room_id AND status = 'open' AND (closes_at IS NULL OR closes_at > NOW())),
        'attendance_rate', v_att_rate
    ) INTO v_stats;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'meeting_code', rm.meeting_code,
            'number', rm.number,
            'title', rm.title,
            'submitted', COALESCE(agg.submitted, 0),
            'graded', COALESCE(agg.graded, 0)
        ) ORDER BY rm.number ASC
    ), '[]'::jsonb)
    INTO v_lkm_per_meeting
    FROM public.room_meetings rm
    LEFT JOIN (
        SELECT meeting_id, COUNT(*) AS submitted, COUNT(*) FILTER (WHERE status = 'graded') AS graded
        FROM public.student_submissions
        WHERE room_id = p_room_id
        GROUP BY meeting_id
    ) agg ON agg.meeting_id = rm.meeting_code
    WHERE rm.room_id = p_room_id;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'who', u.full_name,
            'meeting_id', ss.meeting_id,
            'status', ss.status,
            'submitted_at', ss.submitted_at
        ) ORDER BY ss.submitted_at DESC
    ), '[]'::jsonb)
    INTO v_recent
    FROM (
        SELECT student_id, meeting_id, status, submitted_at
        FROM public.student_submissions
        WHERE room_id = p_room_id
        ORDER BY submitted_at DESC
        LIMIT 6
    ) ss
    JOIN public.users u ON u.id = ss.student_id;

    RETURN jsonb_build_object(
        'room', v_room,
        'stats', v_stats,
        'lkm_per_meeting', v_lkm_per_meeting,
        'recent_submissions', v_recent
    );
END;
$$;

-- Explicit RPC execute privileges (revoke PUBLIC default grant on authenticated/admin RPCs)
REVOKE ALL ON FUNCTION public.get_videos_with_authors(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_video_comments_with_authors(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_challenge_comments_with_authors(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_video_view(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.like_video(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_videos_with_authors(INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_video_comments_with_authors(INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_challenge_comments_with_authors(INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_video_view(INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.like_video(INTEGER) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_my_rooms() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_assignment_detail_data(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.join_room_by_key(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_attendance(INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_create_room(TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_delete_room(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_reset_room_content(INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_apply_room_content_to_all(INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_delete_test_case(INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_mark_unrecorded_alpa(INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_update_user_role(INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_dashboard_stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_room_stats(INTEGER) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.get_my_rooms() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_assignment_detail_data(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_room_by_key(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_attendance(INTEGER, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_room(TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_room(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_room_content(INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_room_content_to_all(INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_test_case(INTEGER, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mark_unrecorded_alpa(INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_role(INTEGER, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_room_stats(INTEGER) TO authenticated;
