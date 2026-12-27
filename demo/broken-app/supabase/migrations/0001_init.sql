create table public.notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  title text not null,
  body text
);

create table public.profiles (
  id uuid primary key references auth.users (id),
  email text,
  plan text default 'free'
);
alter table public.profiles enable row level security;
create policy "Users can edit profiles" on public.profiles for update using (true);
