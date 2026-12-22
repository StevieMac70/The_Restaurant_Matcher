create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.dinner_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 50),
  invite_code text not null unique,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.dinner_groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.votes (
  group_id uuid not null references public.dinner_groups (id) on delete cascade,
  place_id text not null,
  place_name text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  choice text not null check (choice in ('yes', 'no')),
  updated_at timestamptz not null default now(),
  primary key (group_id, place_id, user_id)
);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

create or replace function public.is_group_member(target_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.group_members
    where group_id = target_group_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.create_dinner_group(group_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_group_id uuid;
  new_invite_code text;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to create a group.';
  end if;

  if exists (
    select 1 from public.group_members where user_id = auth.uid()
  ) then
    raise exception 'You are already in a dinner group.';
  end if;

  loop
    new_invite_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (
      select 1 from public.dinner_groups where invite_code = new_invite_code
    );
  end loop;

  insert into public.dinner_groups (name, invite_code, created_by)
  values (trim(group_name), new_invite_code, auth.uid())
  returning id into new_group_id;

  insert into public.group_members (group_id, user_id)
  values (new_group_id, auth.uid());

  return new_group_id;
end;
$$;

create or replace function public.join_dinner_group(invite_code_input text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  target_group_id uuid;
  member_total integer;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to join a group.';
  end if;

  if exists (
    select 1 from public.group_members where user_id = auth.uid()
  ) then
    raise exception 'You are already in a dinner group.';
  end if;

  select id into target_group_id
  from public.dinner_groups
  where invite_code = upper(trim(invite_code_input))
  for update;

  if target_group_id is null then
    raise exception 'That invite code was not found.';
  end if;

  select count(*) into member_total
  from public.group_members
  where group_id = target_group_id;

  if member_total >= 8 then
    raise exception 'This group already has 8 people.';
  end if;

  insert into public.group_members (group_id, user_id)
  values (target_group_id, auth.uid());

  return target_group_id;
end;
$$;

alter table public.profiles enable row level security;
alter table public.dinner_groups enable row level security;
alter table public.group_members enable row level security;
alter table public.votes enable row level security;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles for select
  using (id = auth.uid());

drop policy if exists "Group members can view their group" on public.dinner_groups;
create policy "Group members can view their group"
  on public.dinner_groups for select
  using (public.is_group_member(id));

drop policy if exists "Group members can view memberships" on public.group_members;
create policy "Group members can view memberships"
  on public.group_members for select
  using (public.is_group_member(group_id));

drop policy if exists "Group members can view votes" on public.votes;
create policy "Group members can view votes"
  on public.votes for select
  using (public.is_group_member(group_id));

drop policy if exists "Members can create their own votes" on public.votes;
create policy "Members can create their own votes"
  on public.votes for insert
  with check (user_id = auth.uid() and public.is_group_member(group_id));

drop policy if exists "Members can change their own votes" on public.votes;
create policy "Members can change their own votes"
  on public.votes for update
  using (user_id = auth.uid() and public.is_group_member(group_id))
  with check (user_id = auth.uid() and public.is_group_member(group_id));

grant execute on function public.create_dinner_group(text) to authenticated;
grant execute on function public.join_dinner_group(text) to authenticated;
revoke all on function public.create_dinner_group(text) from public;
revoke all on function public.join_dinner_group(text) from public;
revoke all on function public.create_dinner_group(text) from anon;
revoke all on function public.join_dinner_group(text) from anon;
revoke all on function public.is_group_member(uuid) from public;
revoke all on function public.is_group_member(uuid) from anon;
grant execute on function public.is_group_member(uuid) to authenticated;

grant usage on schema public to authenticated;
revoke all on public.profiles, public.dinner_groups, public.group_members, public.votes
  from anon, authenticated;
grant select on public.profiles, public.dinner_groups, public.group_members to authenticated;
grant select, insert, update on public.votes to authenticated;
