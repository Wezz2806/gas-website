-- ============================================================================
-- GAS Website - Supabase Security & Performance Advisor Hardening
-- Fixes:
--   1. function_search_path_mutable (7 trigger functions)
--   2. anon/authenticated EXECUTE revocation on handle_new_user & auth-only RPCs
--   3. auth_rls_initplan on public.users ((select auth.uid()))
--   4. multiple_permissive_policies on 17 tables (split FOR ALL -> INSERT/UPDATE/DELETE)
--   5. rls_enabled_no_policy on public.password_resets
-- ============================================================================

-- 1. Lock search_path on all trigger functions
ALTER FUNCTION public.set_updated_at() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_users_update() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_student_tests_write() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_student_submissions_write() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_assignment_submissions_write() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_videos_write() SET search_path = public, pg_temp;
ALTER FUNCTION public.guard_assignment_comments_insert() SET search_path = public, pg_temp;

-- 2. Revoke direct API execution of auth trigger handle_new_user()
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO postgres, service_role, supabase_auth_admin;

-- 3. Explicitly revoke anon EXECUTE on authenticated-only & admin RPCs
-- (Supabase default privileges grant EXECUTE to anon/authenticated on creation)
REVOKE ALL ON FUNCTION public.get_my_rooms() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_assignment_detail_data(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_room_by_key(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_attendance(INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_create_room(TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_room(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_reset_room_content(INTEGER, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_apply_room_content_to_all(INTEGER, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_test_case(INTEGER, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_mark_unrecorded_alpa(INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_user_role(INTEGER, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_dashboard_stats() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_room_stats(INTEGER) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_my_rooms() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_assignment_detail_data(INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_room_by_key(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_attendance(INTEGER, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_room(TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_room(INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reset_room_content(INTEGER, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_apply_room_content_to_all(INTEGER, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_test_case(INTEGER, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_mark_unrecorded_alpa(INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_user_role(INTEGER, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_stats() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_room_stats(INTEGER) TO authenticated, service_role;

-- 4. Fix auth_rls_initplan on public.users
DROP POLICY IF EXISTS users_select_self_or_admin ON public.users;
CREATE POLICY users_select_self_or_admin ON public.users
    FOR SELECT USING ((SELECT auth.uid()) = auth_user_id OR public.is_admin());

DROP POLICY IF EXISTS users_update_self_or_admin ON public.users;
CREATE POLICY users_update_self_or_admin ON public.users
    FOR UPDATE USING ((SELECT auth.uid()) = auth_user_id OR public.is_admin())
    WITH CHECK ((SELECT auth.uid()) = auth_user_id OR public.is_admin());

-- 5. Fix multiple_permissive_policies on SELECT across 17 tables
-- Replace FOR ALL admin write policies with explicit FOR INSERT / UPDATE / DELETE TO authenticated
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
        'eco_challenge_evaluations',
        'room_ecopedia',
        'room_meetings',
        'room_contacts',
        'room_test_cases',
        'room_survey_questions',
        'room_assignments',
        'room_attendance_sessions'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_write ON public.%I;', tbl, tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_insert ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_admin_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_update ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_admin_update ON public.%I FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());',
            tbl, tbl
        );
        EXECUTE format('DROP POLICY IF EXISTS %I_admin_delete ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE POLICY %I_admin_delete ON public.%I FOR DELETE TO authenticated USING (public.is_admin());',
            tbl, tbl
        );
    END LOOP;
END;
$$;

-- rooms
DROP POLICY IF EXISTS rooms_admin_write ON public.rooms;
DROP POLICY IF EXISTS rooms_admin_insert ON public.rooms;
CREATE POLICY rooms_admin_insert ON public.rooms
    FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS rooms_admin_update ON public.rooms;
CREATE POLICY rooms_admin_update ON public.rooms
    FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS rooms_admin_delete ON public.rooms;
CREATE POLICY rooms_admin_delete ON public.rooms
    FOR DELETE TO authenticated USING (public.is_admin());

-- room_attendance_records
DROP POLICY IF EXISTS att_records_admin_write ON public.room_attendance_records;
DROP POLICY IF EXISTS att_records_admin_insert ON public.room_attendance_records;
CREATE POLICY att_records_admin_insert ON public.room_attendance_records
    FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS att_records_admin_update ON public.room_attendance_records;
CREATE POLICY att_records_admin_update ON public.room_attendance_records
    FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS att_records_admin_delete ON public.room_attendance_records;
CREATE POLICY att_records_admin_delete ON public.room_attendance_records
    FOR DELETE TO authenticated USING (public.is_admin());

-- eco_points_log
DROP POLICY IF EXISTS eco_points_admin_write ON public.eco_points_log;
DROP POLICY IF EXISTS eco_points_admin_insert ON public.eco_points_log;
CREATE POLICY eco_points_admin_insert ON public.eco_points_log
    FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS eco_points_admin_update ON public.eco_points_log;
CREATE POLICY eco_points_admin_update ON public.eco_points_log
    FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS eco_points_admin_delete ON public.eco_points_log;
CREATE POLICY eco_points_admin_delete ON public.eco_points_log
    FOR DELETE TO authenticated USING (public.is_admin());

-- 6. Explicit deny policy on legacy password_resets table (legacy audit only)
DROP POLICY IF EXISTS password_resets_no_access ON public.password_resets;
CREATE POLICY password_resets_no_access ON public.password_resets
    FOR ALL TO anon, authenticated USING (FALSE) WITH CHECK (FALSE);
