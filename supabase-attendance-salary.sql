-- Monthly (salary) pay profiles for Attendance Report.
-- Paste in Supabase → SQL Editor → Run.
-- Juanca is paid a fixed monthly amount, half on the 5th and half on the 20th.

CREATE TABLE IF NOT EXISTS public.attendance_pay_profiles (
  email text PRIMARY KEY,
  pay_type text NOT NULL DEFAULT 'hourly',
  monthly_salary numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);

COMMENT ON TABLE public.attendance_pay_profiles IS
  'pay_type hourly|salary. Salary people get monthly_salary / 2 per quincena (paydays 5 and 20).';

ALTER TABLE public.attendance_pay_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attendance_pay_profiles_select ON public.attendance_pay_profiles;
CREATE POLICY attendance_pay_profiles_select
  ON public.attendance_pay_profiles
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS attendance_pay_profiles_write_admin ON public.attendance_pay_profiles;
CREATE POLICY attendance_pay_profiles_write_admin
  ON public.attendance_pay_profiles
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND lower(trim(coalesce(role, ''))) = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND lower(trim(coalesce(role, ''))) = 'admin'
    )
  );

GRANT SELECT, INSERT, UPDATE ON public.attendance_pay_profiles TO authenticated;
GRANT ALL ON public.attendance_pay_profiles TO service_role;

INSERT INTO public.attendance_pay_profiles (email, pay_type, monthly_salary, updated_by)
VALUES ('juancathalia1@gmail.com', 'salary', 2700, 'seed')
ON CONFLICT (email) DO NOTHING;
