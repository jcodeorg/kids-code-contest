-- 管理者によるユーザー切替要求の監査記録。サービスロールからのみアクセスする。
CREATE TABLE IF NOT EXISTS public.impersonation_audit (
    audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_user_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.impersonation_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.impersonation_audit FROM PUBLIC, anon, authenticated;
GRANT INSERT ON TABLE public.impersonation_audit TO service_role;
