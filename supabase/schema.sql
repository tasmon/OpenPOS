create table if not exists public.openpos_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  collection text not null check (collection in ('products', 'customers', 'users', 'sales', 'settings')),
  record_id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, collection, record_id)
);

alter table public.openpos_records enable row level security;

drop policy if exists "Users manage their own OpenPOS data" on public.openpos_records;

create policy "Users manage their own OpenPOS data"
  on public.openpos_records
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
