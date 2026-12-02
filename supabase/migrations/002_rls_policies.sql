-- ==============================================================================
-- CampusConnect 2.0 — Migration 002: Row Level Security & Storage Policies
-- Enforces server-verified role separation, teacher ownership, and class access.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_verified_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND status = 'active'
  );
$$;

-- Trigger: Enforce public registration ALWAYS defaults to student (never admin/teacher)
CREATE OR REPLACE FUNCTION public.enforce_safe_profile_creation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND public.current_user_role() IS DISTINCT FROM 'admin' THEN
    NEW.role := 'student';
    NEW.status := 'active';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_safe_profile_insert ON public.profiles;
CREATE TRIGGER trg_safe_profile_insert
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_safe_profile_creation();

-- Enable RLS across sensitive tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingestion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_explanations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- Profiles: users read own + campus directory; only admins change roles/verification
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated USING (true);

CREATE POLICY "profiles_update_self_safe" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
    AND status = (SELECT p.status FROM public.profiles p WHERE p.id = auth.uid())
  );

CREATE POLICY "profiles_admin_all" ON public.profiles
  FOR ALL TO authenticated
  USING (public.current_user_role() = 'admin');

-- Documents: Teachers own their uploads; students read only documents shared with their enrolled classes
CREATE POLICY "documents_select_authorized" ON public.documents
  FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'admin'
    OR owner_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.document_access da
      JOIN public.class_members cm ON cm.class_id = da.class_id
      WHERE da.document_id = documents.id
        AND cm.student_id = auth.uid()
    )
  );

CREATE POLICY "documents_insert_verified_teacher" ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND public.is_verified_active()
    AND public.current_user_role() IN ('teacher', 'admin')
  );

CREATE POLICY "documents_manage_owner" ON public.documents
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.current_user_role() = 'admin');

CREATE POLICY "documents_delete_owner" ON public.documents
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid() OR public.current_user_role() = 'admin');

-- Document Chunks: strictly inherit document authorization
CREATE POLICY "chunks_select_authorized" ON public.document_chunks
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      WHERE d.id = document_chunks.document_id
        AND (
          public.current_user_role() = 'admin'
          OR d.owner_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.document_access da
            JOIN public.class_members cm ON cm.class_id = da.class_id
            WHERE da.document_id = d.id AND cm.student_id = auth.uid()
          )
        )
    )
  );

-- Assignment Submissions: students see/insert own; teachers grade submissions for their assignments
CREATE POLICY "submissions_select_student_or_teacher" ON public.assignment_submissions
  FOR SELECT TO authenticated
  USING (
    student_id = auth.uid()
    OR public.current_user_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM public.assignments a
      WHERE a.id = assignment_submissions.assignment_id
        AND a.teacher_id = auth.uid()
    )
  );

CREATE POLICY "submissions_insert_student" ON public.assignment_submissions
  FOR INSERT TO authenticated
  WITH CHECK (student_id = auth.uid() AND public.current_user_role() = 'student');

CREATE POLICY "submissions_grade_teacher" ON public.assignment_submissions
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM public.assignments a
      WHERE a.id = assignment_submissions.assignment_id
        AND a.teacher_id = auth.uid()
    )
  );

-- Notifications, Flashcards, Saved Explanations: private to owner
CREATE POLICY "notifications_owner" ON public.notifications
  FOR ALL TO authenticated USING (user_id = auth.uid());

CREATE POLICY "flashcards_owner" ON public.flashcards
  FOR ALL TO authenticated USING (student_id = auth.uid());

CREATE POLICY "saved_explanations_owner" ON public.saved_explanations
  FOR ALL TO authenticated USING (user_id = auth.uid());

-- Audit Logs & Platform Settings: Admin read/write only
CREATE POLICY "audit_logs_admin_read" ON public.audit_logs
  FOR SELECT TO authenticated USING (public.current_user_role() = 'admin');

CREATE POLICY "platform_settings_admin" ON public.platform_settings
  FOR ALL TO authenticated USING (public.current_user_role() = 'admin');
