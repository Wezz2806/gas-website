-- ============================================================================
-- GAS Website - Trigger, Auth Linking, & Guard Functions
-- ============================================================================

-- 1. Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'assignment_comments',
        'eco_challenge_evaluations',
        'room_assignments',
        'room_meetings',
        'room_survey_questions',
        'room_test_cases',
        'rooms',
        'student_surveys',
        'student_tests',
        'survey_questions',
        'sustainability_journals',
        'test_cases',
        'users'
    ]
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();',
            tbl, tbl
        );
    END LOOP;
END;
$$;

-- 2. Auth context helpers (SECURITY DEFINER to avoid RLS recursion)
CREATE OR REPLACE FUNCTION public.current_user_id()
RETURNS INTEGER
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
    SELECT id FROM public.users WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.users
        WHERE auth_user_id = auth.uid()
          AND role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_room_member(p_room_id INTEGER)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.room_members rm
        JOIN public.rooms r ON r.id = rm.room_id
        WHERE rm.room_id = p_room_id
          AND rm.user_id = public.current_user_id()
          AND r.is_active = TRUE
    );
$$;

-- 3. Sync new auth.users signups into public.users (always forced to student)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_full_name TEXT;
    v_avatar TEXT;
    v_provider TEXT;
    v_existing_id INTEGER;
BEGIN
    v_full_name := COALESCE(
        NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
        NULLIF(TRIM(NEW.raw_user_meta_data ->> 'name'), ''),
        SPLIT_PART(COALESCE(NEW.email, 'murid'), '@', 1)
    );
    v_avatar := NULLIF(TRIM(NEW.raw_user_meta_data ->> 'avatar_url'), '');
    v_provider := CASE
        WHEN COALESCE(NEW.raw_app_meta_data ->> 'provider', '') = 'google' THEN 'google'
        ELSE 'local'
    END;

    -- Jika sudah ada user hasil migrasi dengan email yang sama, tautkan auth_user_id saja
    SELECT id INTO v_existing_id
    FROM public.users
    WHERE LOWER(email) = LOWER(NEW.email)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
        UPDATE public.users
        SET auth_user_id = NEW.id,
            last_login = COALESCE(last_login, NOW())
        WHERE id = v_existing_id
          AND auth_user_id IS NULL;
        RETURN NEW;
    END IF;

    INSERT INTO public.users (
        auth_user_id, full_name, email, role, avatar_url, auth_provider, last_login
    ) VALUES (
        NEW.id,
        LEFT(v_full_name, 100),
        LOWER(NEW.email),
        'student',
        v_avatar,
        v_provider,
        NOW()
    );

    RETURN NEW;
END;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
        DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
        CREATE TRIGGER on_auth_user_created
            AFTER INSERT ON auth.users
            FOR EACH ROW
            EXECUTE FUNCTION public.handle_new_user();
    END IF;
END;
$$;

-- 4. Guard triggers: prevent non-admin privilege/grade/moderation tampering via REST API
CREATE OR REPLACE FUNCTION public.guard_users_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.eco_points IS DISTINCT FROM OLD.eco_points
           OR NEW.streak IS DISTINCT FROM OLD.streak
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
           OR NEW.email IS DISTINCT FROM OLD.email THEN
            RAISE EXCEPTION 'Tidak diizinkan mengubah role, poin, atau identitas akun.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_users_update ON public.users;
CREATE TRIGGER trg_guard_users_update
    BEFORE UPDATE ON public.users
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_users_update();

CREATE OR REPLACE FUNCTION public.guard_student_tests_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        IF TG_OP = 'INSERT' THEN
            NEW.grade := NULL;
        ELSIF TG_OP = 'UPDATE' THEN
            IF COALESCE(OLD.submitted, FALSE) = TRUE THEN
                RAISE EXCEPTION 'Test Anda sudah dikirimkan dan tidak dapat diubah lagi.';
            END IF;
            IF NEW.grade IS DISTINCT FROM OLD.grade THEN
                RAISE EXCEPTION 'Hanya guru/admin yang dapat menilai test.';
            END IF;
            IF NEW.student_id IS DISTINCT FROM OLD.student_id THEN
                RAISE EXCEPTION 'Tidak dapat mengubah pemilik test.';
            END IF;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_student_tests_write ON public.student_tests;
CREATE TRIGGER trg_guard_student_tests_write
    BEFORE INSERT OR UPDATE ON public.student_tests
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_student_tests_write();

CREATE OR REPLACE FUNCTION public.guard_student_submissions_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        NEW.grade := NULL;
        NEW.teacher_comment := NULL;
        NEW.status := 'pending';
        NEW.graded_at := NULL;
        IF TG_OP = 'UPDATE' THEN
            NEW.submitted_at := NOW();
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_student_submissions_write ON public.student_submissions;
CREATE TRIGGER trg_guard_student_submissions_write
    BEFORE INSERT OR UPDATE ON public.student_submissions
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_student_submissions_write();

CREATE OR REPLACE FUNCTION public.guard_assignment_submissions_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        NEW.grade := NULL;
        NEW.feedback := NULL;
        NEW.status := 'submitted';
        NEW.graded_at := NULL;
        IF TG_OP = 'UPDATE' THEN
            NEW.submitted_at := NOW();
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_assignment_submissions_write ON public.assignment_submissions;
CREATE TRIGGER trg_guard_assignment_submissions_write
    BEFORE INSERT OR UPDATE ON public.assignment_submissions
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_assignment_submissions_write();

CREATE OR REPLACE FUNCTION public.guard_videos_write()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        IF TG_OP = 'INSERT' THEN
            NEW.status := 'pending';
            NEW.reject_reason := NULL;
            NEW.approved_at := NULL;
            NEW.views := 0;
            NEW.likes := 0;
        ELSIF TG_OP = 'UPDATE' THEN
            NEW.student_id := OLD.student_id;
            NEW.views := OLD.views;
            NEW.likes := OLD.likes;
            NEW.status := 'pending';
            NEW.reject_reason := NULL;
            NEW.approved_at := NULL;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_videos_write ON public.eco_creation_videos;
CREATE TRIGGER trg_guard_videos_write
    BEFORE INSERT OR UPDATE ON public.eco_creation_videos
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_videos_write();

CREATE OR REPLACE FUNCTION public.guard_assignment_comments_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF CURRENT_USER IN ('authenticated', 'anon') AND NOT public.is_admin() THEN
        NEW.user_id := public.current_user_id();
        IF NEW.comment_type = 'private' THEN
            NEW.target_student_id := NEW.user_id;
        ELSE
            NEW.comment_type := 'class';
            NEW.target_student_id := NULL;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_assignment_comments_insert ON public.assignment_comments;
CREATE TRIGGER trg_guard_assignment_comments_insert
    BEFORE INSERT ON public.assignment_comments
    FOR EACH ROW
    EXECUTE FUNCTION public.guard_assignment_comments_insert();
