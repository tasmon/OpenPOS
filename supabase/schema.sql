create extension if not exists pgcrypto with schema extensions;

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.business_members (
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'admin', 'manager', 'cashier')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  address text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, name)
);

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'manager', 'cashier')),
  token_hash text not null unique,
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists workspace_invites_one_pending
  on public.workspace_invites (business_id, email)
  where accepted_at is null;

create table if not exists public.openpos_records (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  business_id uuid references public.businesses(id) on delete cascade,
  store_id uuid references public.stores(id) on delete cascade,
  collection text not null check (collection in ('products', 'customers', 'users', 'sales', 'settings')),
  record_id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, collection, record_id)
);

alter table public.openpos_records
  add column if not exists business_id uuid references public.businesses(id) on delete cascade;
alter table public.openpos_records
  add column if not exists store_id uuid references public.stores(id) on delete cascade;

-- Move records from the original per-user schema into a personal business and main store.
insert into public.businesses (name, created_by)
select coalesce(nullif(split_part(u.email, '@', 1), ''), 'My business'), r.user_id
from (select distinct user_id from public.openpos_records) r
join auth.users u on u.id = r.user_id
on conflict (created_by) do nothing;

insert into public.business_members (business_id, user_id, email, role)
select b.id, b.created_by, u.email, 'owner'
from public.businesses b
join auth.users u on u.id = b.created_by
on conflict (user_id) do nothing;

insert into public.stores (business_id, name)
select b.id, 'Main store'
from public.businesses b
where not exists (select 1 from public.stores s where s.business_id = b.id)
on conflict (business_id, name) do nothing;

update public.openpos_records r
set business_id = b.id,
    store_id = s.id
from public.businesses b
join public.stores s on s.business_id = b.id and s.name = 'Main store'
where r.user_id = b.created_by
  and (r.business_id is null or r.store_id is null);

alter table public.openpos_records alter column business_id set not null;
alter table public.openpos_records alter column store_id set not null;
drop index if exists public.openpos_records_business_store_key;
alter table public.openpos_records drop constraint if exists openpos_records_pkey;
alter table public.openpos_records
  add constraint openpos_records_pkey primary key (business_id, store_id, collection, record_id);

create or replace function public.current_workspace_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.business_members m
  where m.user_id = auth.uid()
  limit 1
$$;

create or replace function public.current_workspace_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.business_id
  from public.business_members m
  where m.user_id = auth.uid()
  limit 1
$$;

create or replace function public.create_business(p_name text, p_store_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_business_id uuid;
begin
  if v_user_id is null then raise exception 'Sign in to create a business'; end if;
  if exists (select 1 from public.business_members where user_id = v_user_id) then
    raise exception 'This account already belongs to a business';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 or length(trim(coalesce(p_store_name, ''))) = 0 then
    raise exception 'Business and first store names are required';
  end if;

  select email into v_email from auth.users where id = v_user_id;
  insert into public.businesses (name, created_by) values (trim(p_name), v_user_id)
  returning id into v_business_id;
  insert into public.business_members (business_id, user_id, email, role)
  values (v_business_id, v_user_id, lower(v_email), 'owner');
  insert into public.stores (business_id, name)
  values (v_business_id, trim(p_store_name));
  return v_business_id;
end
$$;

create or replace function public.create_store(p_name text, p_address text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_store_id uuid;
begin
  select business_id into v_business_id
  from public.business_members where user_id = auth.uid();
  if v_business_id is null or public.current_workspace_role() not in ('owner', 'admin') then
    raise exception 'Only business owners and admins can add stores';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Store name is required'; end if;
  insert into public.stores (business_id, name, address)
  values (v_business_id, trim(p_name), coalesce(trim(p_address), ''))
  returning id into v_store_id;
  return v_store_id;
end
$$;

create or replace function public.create_workspace_invite(p_email text, p_role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_role text := public.current_workspace_role();
  v_email text := lower(trim(coalesce(p_email, '')));
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  select business_id into v_business_id
  from public.business_members where user_id = auth.uid();
  if v_business_id is null or v_role not in ('owner', 'admin') then raise exception 'Not authorized to invite team members'; end if;
  if v_email = '' or position('@' in v_email) < 2 then raise exception 'Enter a valid email address'; end if;
  if p_role not in ('admin', 'manager', 'cashier') then raise exception 'Invalid team role'; end if;
  if v_role = 'admin' and p_role = 'admin' then raise exception 'Only the owner can invite another admin'; end if;
  if exists (select 1 from public.business_members where business_id = v_business_id and lower(email) = v_email) then
    raise exception 'This email is already a team member';
  end if;

  update public.workspace_invites
  set role = p_role, token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex'),
      invited_by = auth.uid(), expires_at = now() + interval '7 days', created_at = now()
  where business_id = v_business_id and email = v_email and accepted_at is null;
  if not found then
    insert into public.workspace_invites (business_id, email, role, token_hash, invited_by, expires_at)
    values (v_business_id, v_email, p_role, encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid(), now() + interval '7 days');
  end if;
  return v_token;
end
$$;

create or replace function public.accept_workspace_invite(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_invite public.workspace_invites%rowtype;
begin
  if v_user_id is null then raise exception 'Sign in to accept this invitation'; end if;
  select lower(email) into v_email from auth.users where id = v_user_id;
  select * into v_invite
  from public.workspace_invites
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and accepted_at is null and expires_at > now()
  for update;
  if not found then raise exception 'Invitation is invalid or expired'; end if;
  if lower(v_invite.email) <> v_email then raise exception 'Sign in with the email address that received this invitation'; end if;
  if exists (select 1 from public.business_members where user_id = v_user_id) then
    raise exception 'This account already belongs to a business';
  end if;

  insert into public.business_members (business_id, user_id, email, role)
  values (v_invite.business_id, v_user_id, v_email, v_invite.role);
  update public.workspace_invites set accepted_at = now() where id = v_invite.id;
  return v_invite.business_id;
end
$$;

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.stores enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.openpos_records enable row level security;

drop policy if exists "Members read their business" on public.businesses;
create policy "Members read their business" on public.businesses
  for select using (id = public.current_workspace_id());

drop policy if exists "Members and managers read memberships" on public.business_members;
create policy "Members and managers read memberships" on public.business_members
  for select using (
    user_id = auth.uid()
    or (business_id = public.current_workspace_id()
        and public.current_workspace_role() in ('owner', 'admin'))
  );

drop policy if exists "Managers update memberships" on public.business_members;
create policy "Managers update memberships" on public.business_members
  for update using (
    user_id <> auth.uid()
    and business_id = public.current_workspace_id()
    and public.current_workspace_role() in ('owner', 'admin')
    and role <> 'owner'
  )
  with check (
    business_id = public.current_workspace_id()
    and role <> 'owner'
    and (public.current_workspace_role() = 'owner' or role <> 'admin')
  );

drop policy if exists "Managers remove memberships" on public.business_members;
create policy "Managers remove memberships" on public.business_members
  for delete using (
    user_id <> auth.uid()
    and business_id = public.current_workspace_id()
    and public.current_workspace_role() in ('owner', 'admin')
    and role <> 'owner'
  );

drop policy if exists "Members read stores" on public.stores;
create policy "Members read stores" on public.stores
  for select using (business_id = public.current_workspace_id());

drop policy if exists "Members read own invitations" on public.workspace_invites;
create policy "Members read own invitations" on public.workspace_invites
  for select using (false);

drop policy if exists "Members access their business records" on public.openpos_records;
drop policy if exists "Users manage their own OpenPOS data" on public.openpos_records;
create policy "Members access their business records" on public.openpos_records
  for select using (business_id = public.current_workspace_id() and collection <> 'users');

drop policy if exists "Authorized members add business records" on public.openpos_records;
create policy "Authorized members add business records" on public.openpos_records
  for insert with check (
    user_id = auth.uid()
    and business_id = public.current_workspace_id()
    and collection <> 'users'
    and (public.current_workspace_role() in ('owner', 'admin', 'manager') or collection in ('sales', 'customers'))
    and exists (
      select 1 from public.stores s where s.id = openpos_records.store_id
        and s.business_id = openpos_records.business_id and s.is_active
    )
  );

drop policy if exists "Authorized members update business records" on public.openpos_records;
create policy "Authorized members update business records" on public.openpos_records
  for update using (
    business_id = public.current_workspace_id()
    and collection <> 'users'
    and (public.current_workspace_role() in ('owner', 'admin', 'manager') or collection = 'sales')
  )
  with check (
    user_id = auth.uid()
    and business_id = public.current_workspace_id()
    and collection <> 'users'
    and (public.current_workspace_role() in ('owner', 'admin', 'manager') or collection = 'sales')
    and exists (
      select 1 from public.stores s where s.id = openpos_records.store_id
        and s.business_id = openpos_records.business_id and s.is_active
    )
  );

drop policy if exists "Managers delete business records" on public.openpos_records;
create policy "Managers delete business records" on public.openpos_records
  for delete using (
    business_id = public.current_workspace_id()
    and collection <> 'users'
    and public.current_workspace_role() in ('owner', 'admin', 'manager')
  );

revoke all on function public.create_business(text, text) from public, anon;
revoke all on function public.create_store(text, text) from public, anon;
revoke all on function public.create_workspace_invite(text, text) from public, anon;
revoke all on function public.accept_workspace_invite(text) from public, anon;
grant execute on function public.create_business(text, text) to authenticated;
grant execute on function public.create_store(text, text) to authenticated;
grant execute on function public.create_workspace_invite(text, text) to authenticated;
grant execute on function public.accept_workspace_invite(text) to authenticated;
grant execute on function public.current_workspace_role() to authenticated;
grant execute on function public.current_workspace_id() to authenticated;
revoke all on public.businesses, public.business_members, public.stores, public.workspace_invites, public.openpos_records from anon, authenticated;
grant select on public.businesses, public.business_members, public.stores to authenticated;
grant update, delete on public.business_members to authenticated;
grant select, insert, update, delete on public.openpos_records to authenticated;
