-- Prova local das regras de acesso. Só roda no banco crm_local, em localhost.
-- Não use no projeto de produção.

\set ON_ERROR_STOP on

do $$
begin
  if current_database() <> 'crm_local' then
    raise exception 'Este teste só roda no banco crm_local.';
  end if;
  if inet_server_addr() is not null
     and host(inet_server_addr()) not in ('127.0.0.1', '::1') then
    raise exception 'Este teste só roda no Postgres local.';
  end if;
end $$;

create schema if not exists auth;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  else
    alter role service_role bypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    create role supabase_auth_admin nologin;
  end if;
end $$;

grant usage on schema auth, public to anon, authenticated, service_role, supabase_auth_admin;
grant execute on all functions in schema auth to anon, authenticated, service_role, supabase_auth_admin;

drop table if exists public.sessoes cascade;
drop table if exists public.propostas cascade;
drop table if exists public.usuarios cascade;
drop view if exists public.vw_alertas_renovacao;
drop function if exists public.listar_todos_usuarios();
drop function if exists public.limpar_usuarios_vazios();
drop function if exists public.handle_new_user();
drop function if exists public.check_usuario_completo();

create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);

grant select, insert, update, delete on auth.users to supabase_auth_admin;
grant select, update on auth.users to postgres;

create table public.usuarios (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nome text not null,
  is_master boolean default false,
  ativo boolean default true,
  criado_em timestamp default now(),
  criado_por uuid,
  telefone text,
  endereco text,
  auth_id uuid,
  created_at timestamptz not null default now(),
  senha_hash text not null default '',
  role text not null default 'corretor'
);

alter table public.usuarios
  add constraint usuarios_criado_por_fkey
  foreign key (criado_por) references public.usuarios (id);

create table public.sessoes (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid references public.usuarios (id),
  token text not null unique,
  expira_em timestamp not null,
  criado_em timestamp default now()
);

create table public.propostas (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid,
  numero_proposta text,
  nome_cliente text,
  data_proposta date,
  prazo_meses integer,
  tipo_proposta_codigo text
);

create view public.vw_alertas_renovacao as
select
  id as proposta_id,
  cliente_id,
  numero_proposta,
  nome_cliente as cliente_nome,
  data_proposta,
  prazo_meses,
  (data_proposta + ((prazo_meses || ' months')::interval))::date as data_vencimento,
  (data_proposta + ((prazo_meses || ' months')::interval))::date - current_date as dias_para_vencimento
from propostas p
where prazo_meses is not null
  and data_proposta is not null
  and tipo_proposta_codigo = any (array['INSS_NOVO'::text, 'INSS_RENOV'::text])
  and ((data_proposta + ((prazo_meses || ' months')::interval))::date - current_date) <= 60
  and ((data_proposta + ((prazo_meses || ' months')::interval))::date - current_date) >= -30;

alter table public.propostas enable row level security;
create policy propostas_authenticated on public.propostas
  for select to authenticated using (true);
create policy propostas_allow_all on public.propostas
  for all to public using (true) with check (true);

create or replace function public.check_usuario_completo()
returns trigger
language plpgsql
as $$
begin
  if new.nome is null or new.senha_hash is null then
    raise exception 'INSERT incompleto detectado';
  end if;
  return new;
end;
$$;

create trigger ensure_usuario_completo
  before insert on public.usuarios
  for each row
  execute function public.check_usuario_completo();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
as $$
begin
  insert into public.usuarios (id, email, nome, telefone, endereco, senha_hash, is_master, ativo, criado_por)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'nome', ''),
    coalesce(new.raw_user_meta_data->>'telefone', ''),
    coalesce(new.raw_user_meta_data->>'endereco', ''),
    coalesce(new.raw_user_meta_data->>'senha_hash', ''),
    false,
    true,
    (new.raw_user_meta_data->>'criado_por')::uuid
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

create or replace function public.limpar_usuarios_vazios()
returns void
language plpgsql
security definer
as $$
begin
  delete from usuarios
  where nome is null
     or senha_hash is null
     or email is null;
end;
$$;

create or replace function public.listar_todos_usuarios()
returns table(id uuid, nome text, email text, is_master boolean)
language sql
security definer
set search_path = public
as $$
  select u.id, u.nome, u.email, u.is_master
  from usuarios u
  order by u.nome;
$$;

grant select, insert, update, delete, truncate, references, trigger
  on public.usuarios, public.sessoes, public.propostas, public.vw_alertas_renovacao
  to anon, authenticated, service_role;

grant execute on function public.listar_todos_usuarios() to anon, authenticated, service_role;
grant execute on function public.limpar_usuarios_vazios() to anon, authenticated, service_role;
grant execute on function public.handle_new_user() to anon, authenticated, service_role;

insert into public.usuarios (id, email, nome, is_master, role, senha_hash, auth_id)
values
  ('00000000-0000-0000-0000-0000000000a1', 'master@example.test', 'Master Teste', true, 'master', 'hash-de-teste', '00000000-0000-0000-0000-0000000000a1');

insert into public.usuarios (id, email, nome, is_master, role, senha_hash, auth_id, criado_por)
values
  ('00000000-0000-0000-0000-0000000000b2', 'supervisor@example.test', 'Supervisor Teste', false, 'supervisor', 'hash-de-teste', '00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000c3', 'promotor@example.test', 'Promotor Teste', false, 'promotor', 'hash-de-teste', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000d4', 'promotor2@example.test', 'Promotor Dois', false, 'promotor', 'hash-de-teste', '00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-0000000000a1');

alter table auth.users disable trigger on_auth_user_created;
insert into auth.users (id, email, raw_user_meta_data)
values (
  '00000000-0000-0000-0000-0000000000a1',
  'master@example.test',
  '{"nome":"Master Teste","senha_hash":"nao-guardar"}'::jsonb
);
alter table auth.users enable trigger on_auth_user_created;

insert into public.propostas (nome_cliente, data_proposta, prazo_meses, tipo_proposta_codigo, numero_proposta)
values ('Cliente Exemplo', current_date - 10, 1, 'INSS_NOVO', 'P-1');

-- Estado de antes: a chave anon lia todo mundo.
set role anon;
select count(*) as usuarios_visiveis_antes from public.usuarios;
reset role;

\ir ../migrations/20261204120000_fechar_acesso_publico_usuarios.sql

create or replace function public._teste_como(role_name text, jwt_sub text, jwt_email text, sql text)
returns text
language plpgsql
as $$
declare
  resultado text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(jwt_sub, ''), true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', jwt_sub, 'email', jwt_email, 'role', role_name)::text,
    true
  );
  execute format('set local role %I', role_name);
  begin
    execute sql into resultado;
    execute 'reset role';
    return coalesce(resultado, '<null>');
  exception when others then
    execute 'reset role';
    return 'ERRO:' || sqlstate || ':' || sqlerrm;
  end;
end;
$$;

do $$
declare
  r text;
  master_id text := '00000000-0000-0000-0000-0000000000a1';
  supervisor_id text := '00000000-0000-0000-0000-0000000000b2';
  promotor_id text := '00000000-0000-0000-0000-0000000000c3';
begin
  if not (select relrowsecurity from pg_class where relname = 'usuarios' and relnamespace = 'public'::regnamespace) then
    raise exception 'RLS de usuarios nao ligou';
  end if;
  if not (select relrowsecurity from pg_class where relname = 'sessoes' and relnamespace = 'public'::regnamespace) then
    raise exception 'RLS de sessoes nao esta ligado';
  end if;

  if exists (
    select 1
    from pg_class
    where relname = 'vw_alertas_renovacao'
      and relnamespace = 'public'::regnamespace
      and not (coalesce(reloptions, array[]::text[]) @> array['security_invoker=true']
               or coalesce(reloptions, array[]::text[]) @> array['security_invoker=on'])
  ) then
    raise exception 'A view de renovacao nao ficou como security_invoker. Opcoes: %',
      (select reloptions from pg_class where relname = 'vw_alertas_renovacao');
  end if;

  if (select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'listar_todos_usuarios') then
    raise exception 'listar_todos_usuarios ainda e security definer';
  end if;
  if not (select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'handle_new_user') then
    raise exception 'handle_new_user precisa continuar security definer para o gatilho do Auth';
  end if;

  if has_table_privilege('anon', 'public.usuarios', 'SELECT')
     or has_table_privilege('anon', 'public.usuarios', 'UPDATE')
     or has_table_privilege('anon', 'public.usuarios', 'DELETE')
     or has_table_privilege('anon', 'public.sessoes', 'SELECT')
     or has_table_privilege('anon', 'public.sessoes', 'INSERT')
     or has_function_privilege('anon', 'public.listar_todos_usuarios()', 'EXECUTE')
     or has_function_privilege('anon', 'public.limpar_usuarios_vazios()', 'EXECUTE')
     or has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.listar_todos_usuarios()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.limpar_usuarios_vazios()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE')
     or has_column_privilege('authenticated', 'public.usuarios', 'senha_hash', 'SELECT')
     or has_column_privilege('authenticated', 'public.usuarios', 'senha_hash', 'UPDATE')
  then
    raise exception 'Ainda existe permissao publica indevida';
  end if;

  if not has_function_privilege('supabase_auth_admin', 'public.handle_new_user()', 'EXECUTE') then
    raise exception 'O gatilho do Auth perdeu o direito de criar o perfil';
  end if;
  if not has_function_privilege('service_role', 'public.limpar_usuarios_vazios()', 'EXECUTE') then
    raise exception 'A service role precisa continuar podendo limpar cadastros vazios';
  end if;
  if not has_column_privilege('service_role', 'public.usuarios', 'senha_hash', 'SELECT') then
    raise exception 'O servidor precisa continuar lendo o hash no login antigo';
  end if;

  if exists (
    select 1 from auth.users
    where raw_user_meta_data ? 'senha_hash'
  ) then
    raise exception 'A chave senha_hash continuou nos metadados do login';
  end if;

  r := public._teste_como('anon', null, null, 'select count(*)::text from public.usuarios');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu ler usuarios';
  end if;

  r := public._teste_como('anon', null, null,
    'with u as (update public.usuarios set nome = ''Invadido'' returning 1) select count(*)::text from u');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu alterar usuarios';
  end if;

  r := public._teste_como('anon', null, null, 'select count(*)::text from public.listar_todos_usuarios()');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu chamar listar_todos_usuarios';
  end if;

  r := public._teste_como('anon', null, null, 'select public.limpar_usuarios_vazios()');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu chamar limpar_usuarios_vazios';
  end if;

  r := public._teste_como('anon', null, null, 'select public.handle_new_user()');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu chamar handle_new_user';
  end if;

  r := public._teste_como('anon', null, null, 'select count(*)::text from public.sessoes');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu ler sessoes';
  end if;

  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'select count(*)::text from public.listar_todos_usuarios()');
  if r not like 'ERRO:%' then
    raise exception 'usuario logado ainda chama listar_todos_usuarios';
  end if;

  -- As mesmas leituras das telas, depois do login.
  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'select count(*)::text from public.usuarios');
  if r <> '4' then
    raise exception 'master nao viu a equipe inteira (veio %)', r;
  end if;

  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'select string_agg(nome, '','' order by nome) from public.usuarios');
  if r <> 'Master Teste,Promotor Dois,Promotor Teste,Supervisor Teste' then
    raise exception 'lista do dashboard do master mudou (veio %)', r;
  end if;

  r := public._teste_como('authenticated', supervisor_id, 'supervisor@example.test',
    'select count(*)::text from public.usuarios');
  if r <> '2' then
    raise exception 'supervisor deveria ver a si e quem criou (veio %)', r;
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'select nome from public.usuarios');
  if r <> 'Promotor Teste' then
    raise exception 'promotor viu cadastro de outra pessoa (veio %)', r;
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'select id::text from public.usuarios where auth_id = ''00000000-0000-0000-0000-0000000000c3''');
  if r <> promotor_id then
    raise exception 'busca do perfil por auth_id falhou (veio %)', r;
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'select nome || ''|'' || coalesce(role, '''') from public.usuarios where id = ''00000000-0000-0000-0000-0000000000c3''');
  if r <> 'Promotor Teste|promotor' then
    raise exception 'leitura do menu (nome e papel) falhou (veio %)', r;
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'select senha_hash from public.usuarios limit 1');
  if r not like 'ERRO:%' then
    raise exception 'promotor conseguiu ler senha_hash';
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'with u as (update public.usuarios set nome = ''Promotor Renomeado'' where id = ''00000000-0000-0000-0000-0000000000c3'' returning nome) select nome from u');
  if r <> 'Promotor Renomeado' then
    raise exception 'minha conta nao salvou o nome (veio %)', r;
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'with u as (update public.usuarios set is_master = true where id = ''00000000-0000-0000-0000-0000000000c3'' returning 1) select count(*)::text from u');
  if r not like 'ERRO:%' then
    raise exception 'promotor conseguiu virar master';
  end if;

  r := public._teste_como('authenticated', promotor_id, 'promotor@example.test',
    'with u as (update public.usuarios set role = ''master'' where id = ''00000000-0000-0000-0000-0000000000c3'' returning 1) select count(*)::text from u');
  if r not like 'ERRO:%' then
    raise exception 'promotor conseguiu trocar o proprio papel';
  end if;

  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'with u as (update public.usuarios set telefone = ''11999990000'', role = ''supervisor'' where id = ''00000000-0000-0000-0000-0000000000d4'' returning role) select role from u');
  if r <> 'supervisor' then
    raise exception 'master nao conseguiu editar outro usuario (veio %)', r;
  end if;

  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'with u as (update public.usuarios set ativo = false where id = ''00000000-0000-0000-0000-0000000000d4'' returning ativo::text) select ativo from u');
  if r <> 'false' then
    raise exception 'master nao conseguiu desativar usuario (veio %)', r;
  end if;

  r := public._teste_como('authenticated', supervisor_id, 'supervisor@example.test',
    'with u as (update public.usuarios set ativo = false where id = ''00000000-0000-0000-0000-0000000000c3'' returning ativo::text) select ativo from u');
  if r <> 'false' then
    raise exception 'supervisor nao conseguiu desativar quem criou (veio %)', r;
  end if;

  r := public._teste_como('service_role', null, null,
    'select case when senha_hash = ''hash-de-teste'' then ''servidor-leu'' else ''nao'' end from public.usuarios where email = ''master@example.test''');
  if r <> 'servidor-leu' then
    raise exception 'service role nao leu o hash do login antigo (veio %)', r;
  end if;

  r := public._teste_como('service_role', null, null,
    'with i as (insert into public.sessoes (usuario_id, token, expira_em) values (''00000000-0000-0000-0000-0000000000a1'', ''token-de-teste'', now() + interval ''1 hour'') returning 1) select count(*)::text from i');
  if r <> '1' then
    raise exception 'service role nao gravou sessao (veio %)', r;
  end if;

  r := public._teste_como('authenticated', master_id, 'master@example.test',
    'select count(*)::text from public.vw_alertas_renovacao');
  if r <> '1' then
    raise exception 'tela de renovacao nao carregou (veio %)', r;
  end if;

  r := public._teste_como('anon', null, null, 'select count(*)::text from public.vw_alertas_renovacao');
  if r not like 'ERRO:%' then
    raise exception 'anon conseguiu ler a view de renovacao';
  end if;
end $$;

-- Gatilho de novo usuário continua criando o perfil.
select public._teste_como(
  'supabase_auth_admin',
  null,
  null,
  $$with i as (
      insert into auth.users (id, email, raw_user_meta_data)
      values (
        '00000000-0000-0000-0000-0000000000e5',
        'novo@example.test',
        '{"nome":"Novo Usuario"}'::jsonb
      )
      returning 1
    )
    select count(*)::text from i$$
);

do $$
declare
  r text;
begin
  if not exists (
    select 1 from public.usuarios
    where id = '00000000-0000-0000-0000-0000000000e5'
      and nome = 'Novo Usuario'
      and email = 'novo@example.test'
  ) then
    raise exception 'o gatilho handle_new_user nao criou o perfil';
  end if;

  r := public._teste_como(
    'authenticated',
    '00000000-0000-0000-0000-0000000000e5',
    'novo@example.test',
    'select nome from public.usuarios where id = ''00000000-0000-0000-0000-0000000000e5'''
  );
  if r <> 'Novo Usuario' then
    raise exception 'usuario novo nao leu o proprio perfil (veio %)', r;
  end if;
end $$;

alter table public.usuarios alter column nome drop not null;
alter table public.usuarios alter column senha_hash drop not null;
alter table public.usuarios disable trigger ensure_usuario_completo;
insert into public.usuarios (id, email, nome, senha_hash, role, is_master)
values ('00000000-0000-0000-0000-0000000000f6', 'vazio@example.test', null, null, 'promotor', false);
alter table public.usuarios enable trigger ensure_usuario_completo;

do $$
declare
  r text;
begin
  r := public._teste_como('anon', null, null, 'select public.limpar_usuarios_vazios()');
  if r not like 'ERRO:%' then
    raise exception 'anon apagou usuarios vazios';
  end if;
  if not exists (select 1 from public.usuarios where id = '00000000-0000-0000-0000-0000000000f6') then
    raise exception 'o cadastro vazio sumiu sem a service role';
  end if;

  execute 'set local role service_role';
  perform public.limpar_usuarios_vazios();
  if exists (select 1 from public.usuarios where id = '00000000-0000-0000-0000-0000000000f6') then
    raise exception 'limpar_usuarios_vazios nao apagou o cadastro vazio';
  end if;
end $$;

-- Confere que a view, agora como invoker, obedece o RLS da tabela.
grant select on public.vw_alertas_renovacao to anon;
do $$
declare
  r text;
begin
  r := public._teste_como('anon', null, null, 'select count(*)::text from public.vw_alertas_renovacao');
  -- propostas tem politica allow_all para public, igual ao banco real.
  -- Com security_invoker a view nao fura mais o RLS: ela ve o que a politica deixa.
  if r <> '1' then
    raise exception 'com a politica atual de propostas, a view deveria refletir essa politica (veio %)', r;
  end if;
end $$;
revoke all on public.vw_alertas_renovacao from anon;

drop function public._teste_como(text, text, text, text);

select 'TESTES_OK' as resultado;
