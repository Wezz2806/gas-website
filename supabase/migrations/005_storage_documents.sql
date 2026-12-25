-- ============================================================================
-- GAS Website - Supabase Storage Private Bucket ('documents') & RLS Policies
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'documents',
    'documents',
    FALSE,
    26214400, -- 25 MB (mendukung tugas 25MB dan LKM 10MB)
    ARRAY[
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/zip',
        'application/x-zip-compressed',
        'application/vnd.rar',
        'application/x-rar-compressed',
        'image/jpeg',
        'image/png',
        'image/webp'
    ]
)
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Path conventions inside 'documents' bucket:
--   1) submissions/<student_id>/<filename>
--   2) assignments/<room_id>/<student_id>/<filename>
--   3) assignment_attachments/<room_id>/<filename>

DROP POLICY IF EXISTS docs_admin_all ON storage.objects;
CREATE POLICY docs_admin_all ON storage.objects
    FOR ALL
    USING (bucket_id = 'documents' AND public.is_admin())
    WITH CHECK (bucket_id = 'documents' AND public.is_admin());

DROP POLICY IF EXISTS docs_student_submissions_rw ON storage.objects;
CREATE POLICY docs_student_submissions_rw ON storage.objects
    FOR ALL
    USING (
        bucket_id = 'documents'
        AND split_part(name, '/', 1) = 'submissions'
        AND split_part(name, '/', 2) = public.current_user_id()::TEXT
    )
    WITH CHECK (
        bucket_id = 'documents'
        AND split_part(name, '/', 1) = 'submissions'
        AND split_part(name, '/', 2) = public.current_user_id()::TEXT
    );

DROP POLICY IF EXISTS docs_student_assignments_rw ON storage.objects;
CREATE POLICY docs_student_assignments_rw ON storage.objects
    FOR ALL
    USING (
        bucket_id = 'documents'
        AND split_part(name, '/', 1) = 'assignments'
        AND split_part(name, '/', 2) ~ '^\d+$'
        AND split_part(name, '/', 3) = public.current_user_id()::TEXT
        AND public.is_room_member(split_part(name, '/', 2)::INTEGER)
    )
    WITH CHECK (
        bucket_id = 'documents'
        AND split_part(name, '/', 1) = 'assignments'
        AND split_part(name, '/', 2) ~ '^\d+$'
        AND split_part(name, '/', 3) = public.current_user_id()::TEXT
        AND public.is_room_member(split_part(name, '/', 2)::INTEGER)
    );

DROP POLICY IF EXISTS docs_room_attachments_read ON storage.objects;
CREATE POLICY docs_room_attachments_read ON storage.objects
    FOR SELECT
    USING (
        bucket_id = 'documents'
        AND split_part(name, '/', 1) = 'assignment_attachments'
        AND split_part(name, '/', 2) ~ '^\d+$'
        AND public.is_room_member(split_part(name, '/', 2)::INTEGER)
    );
