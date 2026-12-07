
create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  slug text not null,
  created_at timestamptz not null default now(),
  unique (user_id, slug),
  unique (id, user_id)
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  name text not null check (length(name) between 1 and 60),
  normalized_name text not null,
  unique (user_id, normalized_name),
  unique (id, user_id)
);

create table public.articles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  original_url text not null,
  canonical_url text not null,
  platform text not null check (platform in ('web','facebook','instagram','tiktok','x','youtube')),
  platform_content_id text,
  content_type text,
  title text not null,
  author text,
  published_at timestamptz,
  thumbnail_url text,
  description text,
  extracted_canonical_url text,
  saved_at timestamptz not null default now(),
  reading_status text not null default 'unread' check (reading_status in ('unread','summarized','read_later','archived')),
  extraction_status text not null default 'pending' check (extraction_status in ('pending','success_full','success_partial','metadata_only','blocked','needs_input','failed')),
  ai_status text not null default 'pending' check (ai_status in ('pending','processing','retrying','completed','needs_input','failed')),
  category_id uuid,
  user_notes text not null default '',
  user_title_edited boolean not null default false,
  user_category_edited boolean not null default false,
  user_tags_edited boolean not null default false,
  user_reading_edited boolean not null default false,
  suggested_category text,
  source_quality text,
  search_vector tsvector not null default ''::tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, canonical_url),
  foreign key (category_id, user_id) references public.categories (id, user_id)
);
create unique index articles_platform_identity on public.articles (user_id, platform, platform_content_id)
  where platform_content_id is not null;
create index articles_saved on public.articles (user_id, saved_at desc, id);
create index articles_updated on public.articles (user_id, updated_at desc, id);
create index articles_category on public.articles (user_id, category_id);
create index articles_search on public.articles using gin (search_vector);

create table public.article_contents (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles on delete cascade,
  extracted_text text,
  content_origin text not null check (content_origin in ('remote','manual')),
  content_hash text,
  extraction_method text not null,
  source_quality text,
  extracted_at timestamptz not null default now(),
  error_message text,
  unique (article_id, content_origin)
);

create table public.article_summaries (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null unique references public.articles on delete cascade,
  short_summary text not null,
  key_points text[] not null default '{}',
  main_takeaway text not null default '',
  provider text,
  model text,
  generated_at timestamptz not null default now(),
  input_tokens integer,
  output_tokens integer,
  content_hash text,
  source_quality text,
  is_user_edited boolean not null default false
);

create table public.article_tags (
  article_id uuid not null,
  tag_id uuid not null,
  user_id uuid not null,
  primary key (article_id, tag_id),
  foreign key (article_id, user_id) references public.articles (id, user_id) on delete cascade,
  foreign key (tag_id, user_id) references public.tags (id, user_id) on delete cascade
);
create index article_tags_by_tag on public.article_tags (tag_id, article_id);

create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null,
  user_id uuid not null,
  status text not null default 'queued' check (status in ('queued','processing','retrying','completed','needs_input','failed')),
  attempts integer not null default 0,
  last_error text,
  next_retry_at timestamptz not null default now(),
  lease_until timestamptz,
  lease_id uuid,
  force_ai boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (article_id, user_id) references public.articles (id, user_id) on delete cascade
);
create unique index jobs_one_active on public.processing_jobs (article_id)
  where status in ('queued','processing','retrying');
create index jobs_due on public.processing_jobs (next_retry_at) where status in ('queued','retrying');
create index jobs_leases on public.processing_jobs (lease_until) where status = 'processing';
create index jobs_by_article on public.processing_jobs (article_id, created_at desc);

create table public.processing_history (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.processing_jobs on delete cascade,
  attempt integer not null,
  status text not null,
  error_message text,
  created_at timestamptz not null default now()
);
create index processing_history_job on public.processing_history (job_id);

create table public.user_settings (
  user_id uuid primary key references public.profiles on delete cascade,
  default_sort text not null default 'newest' check (default_sort in ('newest','oldest','updated','title'))
);

create table public.usage_buckets (
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null,
  period_start timestamptz not null,
  total integer not null default 0,
  primary key (user_id, kind, period_start)
);

alter table public.profiles enable row level security;
create policy profiles_owner on public.profiles for select to authenticated using (id = (select auth.uid()));

do $$
declare table_name text;
begin
  foreach table_name in array array['categories','tags','articles','article_tags','processing_jobs','user_settings','usage_buckets'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('create policy owner_select on public.%I for select to authenticated using (user_id = (select auth.uid()))', table_name);
  end loop;
  foreach table_name in array array['article_contents','article_summaries'] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('create policy owner_select on public.%I for select to authenticated using (exists (select 1 from public.articles a where a.id = article_id and a.user_id = (select auth.uid())))', table_name);
  end loop;
end $$;

alter table public.processing_history enable row level security;
create policy history_owner on public.processing_history for select to authenticated
  using (exists (select 1 from public.processing_jobs j where j.id = job_id and j.user_id = (select auth.uid())));

revoke all on public.profiles, public.categories, public.tags, public.articles, public.article_tags,
  public.article_contents, public.article_summaries, public.processing_jobs, public.processing_history,
  public.user_settings, public.usage_buckets from public, anon, authenticated;
grant select on public.profiles, public.categories, public.tags, public.articles, public.article_tags,
  public.article_contents, public.article_summaries, public.processing_jobs, public.processing_history,
  public.user_settings, public.usage_buckets to authenticated;
grant all on public.profiles, public.categories, public.tags, public.articles, public.article_tags,
  public.article_contents, public.article_summaries, public.processing_jobs, public.processing_history,
  public.user_settings, public.usage_buckets to service_role;
