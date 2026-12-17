-- Per-Google-account tenant isolation for the app's data and OAuth credentials.
create table if not exists public.app_users (
  google_sub text primary key,
  email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_sessions (
  token_hash text primary key,
  google_sub text not null references public.app_users(google_sub) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.user_google_tokens (
  google_sub text primary key references public.app_users(google_sub) on delete cascade,
  email text not null,
  encrypted_refresh_token text not null,
  scopes text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.google_oauth_states add column if not exists completed_user_sub text;
alter table public.google_oauth_states add column if not exists encrypted_session_token text;

alter table public.members add column if not exists owner_sub text;
alter table public.watches add column if not exists owner_sub text;
alter table public.mail_log add column if not exists owner_sub text;
create index if not exists members_owner_idx on public.members(owner_sub);
create index if not exists watches_owner_idx on public.watches(owner_sub);
create index if not exists mail_log_owner_idx on public.mail_log(owner_sub);
create index if not exists app_sessions_expiry_idx on public.app_sessions(expires_at);

alter table public.app_users enable row level security;
alter table public.app_sessions enable row level security;
alter table public.user_google_tokens enable row level security;
