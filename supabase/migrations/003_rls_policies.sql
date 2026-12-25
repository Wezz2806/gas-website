-- ============================================================================
-- GAS Website - Row Level Security (RLS) Policies & Column Protections
-- ============================================================================

-- Protect sensitive columns on public.users from client PostgREST SELECT
GRANT USAGE ON SCHEMA public TO anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

-- Safe explicit column grants on users (never expose password_hash or google_id)
GRANT SELECT (
    id, auth_user_id, full_name, email, role, avatar_url, avatar_public_id,
    eco_points, streak, auth_provider, last_login, last_checkin, created_at, updated_at
) ON public.users TO authenticated;
GRANT INSERT (
    auth_user_id, full_name, email, role, avatar_url, avatar_public_id,
    eco_points, streak, auth_provider, last_login, last_checkin
) ON public.users TO authenticated;
GRANT UPDATE (
    full_name, avatar_url, avatar_public_id, last_login, last_checkin
) ON public.users TO authenticated;
GRANT DELETE ON public.users TO authenticated;

-- Guest-readable landing content tables
GRANT SELECT ON
    public.ecopedia_books,
    public.ecolab_meetings,
    public.ecocontact_members,
    public.ecoupdate_news,
    public.test_cases,
    public.survey_questions,
    public.eco_challenge_evaluations,
    public.eco_creation_videos,
    public.eco_creation_video_comments,
    public.eco_challenge_comments
TO anon;

-- Authenticated table grants (all row/column authorization enforced by RLS & guard triggers)
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.rooms,
    public.room_members,
    public.ecopedia_books,
    public.ecolab_meetings,
    public.ecocontact_members,
    public.ecoupdate_news,
    public.test_cases,
    public.survey_questions,
    public.room_ecopedia,
    public.room_meetings,
    public.room_contacts,
    public.room_test_cases,
    public.room_survey_questions,
    public.student_submissions,
    public.student_surveys,
    public.student_tests,
    public.sustainability_journals,
    public.eco_challenge_evaluations,
    public.eco_challenge_comments,
    public.eco_creation_videos,
    public.eco_creation_video_comments,
    public.eco_contact_messages,
    public.eco_points_log,
    public.room_attendance_sessions,
    public.room_attendance_records,
    public.room_assignments,
    public.assignment_submissions,
    public.assignment_comments
TO authenticated;
GRANT SELECT ON public.admin_audit_logs TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Enable RLS across all 31 tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'users',
        'password_resets',
        'rooms',
        'room_members',
        'ecopedia_books',
        'ecolab_meetings',
        'ecocontact_members',
        'ecoupdate_news',
        'test_cases',
        'survey_questions',
        'room_ecopedia',
        'room_meetings',
        'room_contacts',
        'room_test_cases',
        'room_survey_questions',
        'student_submissions',
        'student_surveys',
        'student_tests',
        'sustainability_journals',
        'eco_challenge_evaluations',
        'eco_challenge_comments',
        'eco_creation_videos',
        'eco_creation_video_comments',
        'eco_contact_messages',
        'eco_points_log',
        'room_attendance_sessions',
        'room_attendance_records',
        'room_assignments',
        'assignment_submissions',
        'assignment_comments',
        'admin_audit_logs'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    END LOOP;
END;
$$;

-- 1. USERS
DROP POLICY IF EXISTS users_select_self_or_admin ON public.users;
CREATE POLICY users_select_self_or_admin ON public.users
    FOR SELECT USING (auth.uid() = auth_user_id OR public.is_admin());

DROP POLICY IF EXISTS users_update_self_or_admin ON public.users;
CREATE POLICY users_update_self_or_admin ON public.users
    FOR UPDATE USING (auth.uid() = auth_user_id OR public.is_admin())
    WITH CHECK (auth.uid() = auth_user_id OR public.is_admin());

DROP POLICY IF EXISTS users_admin_insert ON public.users;
CREATE POLICY users_admin_insert ON public.users
    FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS users_admin_delete ON public.users;
CREATE POLICY users_admin_delete ON public.users
    FOR DELETE USING (public.is_admin());

-- 2. ADMIN AUDIT LOGS (admin read-only; inserts via service_role or SECURITY DEFINER RPC)
DROP POLICY IF EXISTS audit_admin_select ON public.admin_audit_logs;
CREATE POLICY audit_admin_select ON public.admin_audit_logs
    FOR SELECT USING (public.is_admin());

-- 3. GLOBAL DEFAULT / LANDING CONTENT (public read, admin write)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'ecopedia_books',
        'ecolab_meetings',
        'ecocontact_members',
        'ecoupdate_news',
        'test_cases',
        'survey_questions',
        'eco_challenge_evaluations'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_public_select ON public.%I;', tbl, tbl);
        EXECUTE format('CREATE POLICY %I_public_select ON public.%I FOR SELECT USING (TRUE);', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_write ON public.%I;', tbl, tbl);
        EXECUTE format('CREATE POLICY %I_admin_write ON public.%I FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());', tbl, tbl);
    END LOOP;
END;
$$;

-- 4. ROOMS & MEMBERSHIP
DROP POLICY IF EXISTS rooms_select_member_or_admin ON public.rooms;
CREATE POLICY rooms_select_member_or_admin ON public.rooms
    FOR SELECT USING (
        (is_active = TRUE AND public.is_room_member(id))
        OR public.is_admin()
    );

DROP POLICY IF EXISTS rooms_admin_write ON public.rooms;
CREATE POLICY rooms_admin_write ON public.rooms
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS room_members_select_own_or_admin ON public.room_members;
CREATE POLICY room_members_select_own_or_admin ON public.room_members
    FOR SELECT USING (user_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS room_members_delete_own_or_admin ON public.room_members;
CREATE POLICY room_members_delete_own_or_admin ON public.room_members
    FOR DELETE USING (user_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS room_members_admin_insert ON public.room_members;
CREATE POLICY room_members_admin_insert ON public.room_members
    FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS room_members_admin_update ON public.room_members;
CREATE POLICY room_members_admin_update ON public.room_members
    FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 5. PER-ROOM CONTENT (member read, admin write)
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'room_ecopedia',
        'room_meetings',
        'room_contacts',
        'room_test_cases',
        'room_survey_questions',
        'room_assignments',
        'room_attendance_sessions'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_member_select ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_member_select ON public.%I FOR SELECT USING (public.is_room_member(room_id) OR public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_write ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_admin_write ON public.%I FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());',
            tbl, tbl
        );
    END LOOP;
END;
$$;

-- 6. ATTENDANCE RECORDS (student read own; check-in goes via submit_attendance RPC; admin full)
DROP POLICY IF EXISTS att_records_select ON public.room_attendance_records;
CREATE POLICY att_records_select ON public.room_attendance_records
    FOR SELECT USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS att_records_admin_write ON public.room_attendance_records;
CREATE POLICY att_records_admin_write ON public.room_attendance_records
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 7. STUDENT WORK & PROGRESS
DROP POLICY IF EXISTS student_sub_select ON public.student_submissions;
CREATE POLICY student_sub_select ON public.student_submissions
    FOR SELECT USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS student_sub_insert ON public.student_submissions;
CREATE POLICY student_sub_insert ON public.student_submissions
    FOR INSERT WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS student_sub_update ON public.student_submissions;
CREATE POLICY student_sub_update ON public.student_submissions
    FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS student_sub_delete ON public.student_submissions;
CREATE POLICY student_sub_delete ON public.student_submissions
    FOR DELETE USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS assign_sub_select ON public.assignment_submissions;
CREATE POLICY assign_sub_select ON public.assignment_submissions
    FOR SELECT USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS assign_sub_insert ON public.assignment_submissions;
CREATE POLICY assign_sub_insert ON public.assignment_submissions
    FOR INSERT WITH CHECK (
        (student_id = public.current_user_id() AND public.is_room_member(room_id))
        OR public.is_admin()
    );

DROP POLICY IF EXISTS assign_sub_update ON public.assignment_submissions;
CREATE POLICY assign_sub_update ON public.assignment_submissions
    FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS assign_sub_delete ON public.assignment_submissions;
CREATE POLICY assign_sub_delete ON public.assignment_submissions
    FOR DELETE USING (student_id = public.current_user_id() OR public.is_admin());

-- Assignment comments (class vs private isolation)
DROP POLICY IF EXISTS assign_comm_select ON public.assignment_comments;
CREATE POLICY assign_comm_select ON public.assignment_comments
    FOR SELECT USING (
        public.is_admin()
        OR (
            EXISTS (
                SELECT 1 FROM public.room_assignments a
                WHERE a.id = assignment_id AND public.is_room_member(a.room_id)
            )
            AND (
                comment_type = 'class'
                OR user_id = public.current_user_id()
                OR target_student_id = public.current_user_id()
            )
        )
    );

DROP POLICY IF EXISTS assign_comm_insert ON public.assignment_comments;
CREATE POLICY assign_comm_insert ON public.assignment_comments
    FOR INSERT WITH CHECK (
        public.is_admin()
        OR EXISTS (
            SELECT 1 FROM public.room_assignments a
            WHERE a.id = assignment_id AND public.is_room_member(a.room_id)
        )
    );

DROP POLICY IF EXISTS assign_comm_update ON public.assignment_comments;
CREATE POLICY assign_comm_update ON public.assignment_comments
    FOR UPDATE USING (user_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (user_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS assign_comm_delete ON public.assignment_comments;
CREATE POLICY assign_comm_delete ON public.assignment_comments
    FOR DELETE USING (user_id = public.current_user_id() OR public.is_admin());

-- Student tests, surveys, journals, contact messages
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'student_tests',
        'student_surveys',
        'sustainability_journals',
        'eco_contact_messages'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_own_select ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_own_select ON public.%I FOR SELECT USING (student_id = public.current_user_id() OR public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_own_insert ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_own_insert ON public.%I FOR INSERT WITH CHECK (student_id = public.current_user_id() OR public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_own_update ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_own_update ON public.%I FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin()) WITH CHECK (student_id = public.current_user_id() OR public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_delete ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_admin_delete ON public.%I FOR DELETE USING (public.is_admin());',
            tbl, tbl
        );
    END LOOP;
END;
$$;

-- Eco points log
DROP POLICY IF EXISTS eco_points_select ON public.eco_points_log;
CREATE POLICY eco_points_select ON public.eco_points_log
    FOR SELECT USING (user_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS eco_points_admin_write ON public.eco_points_log;
CREATE POLICY eco_points_admin_write ON public.eco_points_log
    FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 8. VIDEOS, VIDEO COMMENTS, CHALLENGE COMMENTS
DROP POLICY IF EXISTS videos_select ON public.eco_creation_videos;
CREATE POLICY videos_select ON public.eco_creation_videos
    FOR SELECT USING (
        room_id IS NULL
        OR public.is_room_member(room_id)
        OR student_id = public.current_user_id()
        OR public.is_admin()
    );

DROP POLICY IF EXISTS videos_insert ON public.eco_creation_videos;
CREATE POLICY videos_insert ON public.eco_creation_videos
    FOR INSERT WITH CHECK (
        public.is_admin()
        OR (
            student_id = public.current_user_id()
            AND (room_id IS NULL OR public.is_room_member(room_id))
        )
    );

DROP POLICY IF EXISTS videos_update ON public.eco_creation_videos;
CREATE POLICY videos_update ON public.eco_creation_videos
    FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS videos_delete ON public.eco_creation_videos;
CREATE POLICY videos_delete ON public.eco_creation_videos
    FOR DELETE USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS vcomm_select ON public.eco_creation_video_comments;
CREATE POLICY vcomm_select ON public.eco_creation_video_comments
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.eco_creation_videos v
            WHERE v.id = video_id
              AND (v.room_id IS NULL OR public.is_room_member(v.room_id) OR v.student_id = public.current_user_id() OR public.is_admin())
        )
    );

DROP POLICY IF EXISTS vcomm_insert ON public.eco_creation_video_comments;
CREATE POLICY vcomm_insert ON public.eco_creation_video_comments
    FOR INSERT WITH CHECK (
        public.is_admin()
        OR (
            student_id = public.current_user_id()
            AND EXISTS (
                SELECT 1 FROM public.eco_creation_videos v
                WHERE v.id = video_id AND (v.room_id IS NULL OR public.is_room_member(v.room_id))
            )
        )
    );

DROP POLICY IF EXISTS vcomm_update ON public.eco_creation_video_comments;
CREATE POLICY vcomm_update ON public.eco_creation_video_comments
    FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS vcomm_delete ON public.eco_creation_video_comments;
CREATE POLICY vcomm_delete ON public.eco_creation_video_comments
    FOR DELETE USING (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS ecc_select ON public.eco_challenge_comments;
CREATE POLICY ecc_select ON public.eco_challenge_comments
    FOR SELECT USING (
        room_id IS NULL
        OR public.is_room_member(room_id)
        OR student_id = public.current_user_id()
        OR public.is_admin()
    );

DROP POLICY IF EXISTS ecc_insert ON public.eco_challenge_comments;
CREATE POLICY ecc_insert ON public.eco_challenge_comments
    FOR INSERT WITH CHECK (
        public.is_admin()
        OR (
            student_id = public.current_user_id()
            AND (room_id IS NULL OR public.is_room_member(room_id))
        )
    );

DROP POLICY IF EXISTS ecc_update ON public.eco_challenge_comments;
CREATE POLICY ecc_update ON public.eco_challenge_comments
    FOR UPDATE USING (student_id = public.current_user_id() OR public.is_admin())
    WITH CHECK (student_id = public.current_user_id() OR public.is_admin());

DROP POLICY IF EXISTS ecc_delete ON public.eco_challenge_comments;
CREATE POLICY ecc_delete ON public.eco_challenge_comments
    FOR DELETE USING (student_id = public.current_user_id() OR public.is_admin());
