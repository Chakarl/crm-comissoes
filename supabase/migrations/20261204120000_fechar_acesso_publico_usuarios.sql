-- Fecha o acesso público a usuários, sessões e funções administrativas.
--
-- Como o CRM acessa o banco hoje:
-- - A tela de login entra pelo Auth do Supabase (signInWithPassword), com a
--   chave anon. Isso não lê a tabela usuarios.
-- - Depois do login, o navegador lê e atualiza public.usuarios com o usuário
--   logado (papel authenticated): perfil, minha conta, lista de promotores e
--   a tela de cadastro de usuários.
-- - O servidor (chave service role) cria usuários, grava a sessão antiga em
--   public.sessoes e ignora o RLS, porque essa chave tem bypass.
--
-- Ligar o RLS não quebra o login. As políticas abaixo existem para o usuário
-- logado continuar vendo o próprio cadastro e, se for master ou supervisor,
-- a equipe que a tela já mostrava. A chave anon fica sem acesso.
--
-- Não altera dados de clientes. A única escrita em auth.users é apagar a
-- chave senha_hash dos metadados do login, quando ela existir. A senha de
-- verdade continua só no Auth.

-- ---------------------------------------------------------------------------
-- Função interna: descobre o papel de quem está logado sem abrir a tabela
-- inteira para a chave anon. O schema private não entra na API REST.
-- ---------------------------------------------------------------------------

create schema if not exists private;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.papel_do_usuario()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when u.is_master or u.role = 'master' then 'master'
    when u.role = 'supervisor' then 'supervisor'
    else 'promotor'
  end
  from public.usuarios as u
  where u.id = (select auth.uid())
     or u.auth_id = (select auth.uid())
  order by case when u.id = (select auth.uid()) then 0 else 1 end
  limit 1;
$$;

revoke all on function private.papel_do_usuario() from public, anon, authenticated;
grant execute on function private.papel_do_usuario() to authenticated;

-- Impede que a pessoa logada se promova, troque o e-mail ou mexa no hash da
-- senha. Master e supervisor continuam editando nome, telefone, endereço,
-- papel e ativo nas regras da tela. A service role (servidor) não é bloqueada.
create or replace function private.proteger_colunas_usuario()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  papel text;
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin') then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.email is distinct from old.email
     or new.senha_hash is distinct from old.senha_hash
     or new.criado_por is distinct from old.criado_por
     or new.criado_em is distinct from old.criado_em
     or new.created_at is distinct from old.created_at
     or new.is_master is distinct from old.is_master
  then
    raise exception 'alteracao nao permitida';
  end if;

  if new.auth_id is distinct from old.auth_id
     and new.auth_id is distinct from (select auth.uid())
  then
    raise exception 'alteracao nao permitida';
  end if;

  papel := private.papel_do_usuario();

  if new.role is distinct from old.role then
    if papel is distinct from 'master'
       or new.role not in ('promotor', 'supervisor', 'corretor')
    then
      raise exception 'alteracao nao permitida';
    end if;
  end if;

  if new.ativo is distinct from old.ativo then
    if papel = 'master' and old.id is distinct from (select auth.uid()) then
      null;
    elsif papel = 'supervisor'
      and old.criado_por = (select auth.uid())
      and old.id is distinct from (select auth.uid())
    then
      null;
    else
      raise exception 'alteracao nao permitida';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.proteger_colunas_usuario() from public, anon;
grant execute on function private.proteger_colunas_usuario() to authenticated, service_role, supabase_auth_admin;

drop trigger if exists proteger_colunas_usuario on public.usuarios;
create trigger proteger_colunas_usuario
  before update on public.usuarios
  for each row
  execute function private.proteger_colunas_usuario();

-- ---------------------------------------------------------------------------
-- usuarios: liga o RLS e troca as políticas que não batiam com as telas.
-- A política antiga de leitura olhava is_master dentro do token. Esse campo
-- não está no token, então o master deixaria de ver a equipe.
-- ---------------------------------------------------------------------------

alter table public.usuarios enable row level security;

drop policy if exists usuario_pode_ler on public.usuarios;
drop policy if exists usuario_pode_atualizar_proprio on public.usuarios;
drop policy if exists usuarios_insert_policy on public.usuarios;
drop policy if exists usuarios_select_escopo on public.usuarios;
drop policy if exists usuarios_update_escopo on public.usuarios;
drop policy if exists usuarios_delete_escopo on public.usuarios;

create policy usuarios_select_escopo
  on public.usuarios
  for select
  to authenticated
  using (
    id = (select auth.uid())
    or auth_id = (select auth.uid())
    or lower(email) = lower((select auth.jwt() ->> 'email'))
    or (select private.papel_do_usuario()) = 'master'
    or (
      (select private.papel_do_usuario()) = 'supervisor'
      and criado_por = (select auth.uid())
    )
  );

create policy usuarios_update_escopo
  on public.usuarios
  for update
  to authenticated
  using (
    id = (select auth.uid())
    or auth_id = (select auth.uid())
    or lower(email) = lower((select auth.jwt() ->> 'email'))
    or (select private.papel_do_usuario()) = 'master'
    or (
      (select private.papel_do_usuario()) = 'supervisor'
      and criado_por = (select auth.uid())
    )
  )
  with check (
    id = (select auth.uid())
    or auth_id = (select auth.uid())
    or lower(email) = lower((select auth.jwt() ->> 'email'))
    or (select private.papel_do_usuario()) = 'master'
    or (
      (select private.papel_do_usuario()) = 'supervisor'
      and criado_por = (select auth.uid())
    )
  );

create policy usuarios_delete_escopo
  on public.usuarios
  for delete
  to authenticated
  using (
    is_master is not true
    and id is distinct from (select auth.uid())
    and (
      (select private.papel_do_usuario()) = 'master'
      or (
        (select private.papel_do_usuario()) = 'supervisor'
        and criado_por = (select auth.uid())
      )
    )
  );

-- A chave anon perde qualquer permissão na tabela. Quem está logado lê e
-- edita só as colunas das telas, nunca o hash da senha nem o flag de master.
revoke all on table public.usuarios from public, anon;
revoke select, insert, update, truncate, references, trigger on table public.usuarios from authenticated;

grant select (
  id,
  email,
  nome,
  is_master,
  ativo,
  criado_em,
  criado_por,
  telefone,
  endereco,
  auth_id,
  created_at,
  role
) on table public.usuarios to authenticated;

grant update (
  nome,
  telefone,
  endereco,
  auth_id,
  role,
  ativo
) on table public.usuarios to authenticated;

grant delete on table public.usuarios to authenticated;

create index if not exists idx_usuarios_auth_id on public.usuarios (auth_id);
create index if not exists idx_usuarios_criado_por on public.usuarios (criado_por);

-- ---------------------------------------------------------------------------
-- sessoes: o RLS já estava ligado e sem política (ninguém lê pela API).
-- As permissões da chave anon continuavam concedidas. Revoga. O servidor
-- grava a sessão com a service role, que não é alterada aqui.
-- ---------------------------------------------------------------------------

alter table public.sessoes enable row level security;
revoke all on table public.sessoes from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Funções que a chave anon (e qualquer usuário logado) conseguia chamar
-- em /rest/v1/rpc. O app deixa de usar listar_todos_usuarios: as telas
-- passam a ler a tabela, já filtrada pela política.
-- handle_new_user continua no gatilho do Auth. Por isso a role do Auth
-- mantém o EXECUTE. As outras duas ficam só com a service role.
-- ---------------------------------------------------------------------------

alter function public.listar_todos_usuarios() security invoker;
alter function public.listar_todos_usuarios() set search_path = public;

create or replace function public.limpar_usuarios_vazios()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.usuarios
  where nome is null
     or senha_hash is null
     or email is null;
end;
$$;

alter function public.handle_new_user() set search_path = '';

revoke all on function public.listar_todos_usuarios() from public, anon, authenticated;
revoke all on function public.limpar_usuarios_vazios() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

grant execute on function public.listar_todos_usuarios() to service_role;
grant execute on function public.limpar_usuarios_vazios() to service_role;
grant execute on function public.handle_new_user() to service_role, supabase_auth_admin;

-- Funções novas no schema public não nascem mais chamáveis pela API.
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- A view de renovação deixa de rodar com o poder de quem a criou e passa
-- a obedecer as permissões de quem consulta.
-- ---------------------------------------------------------------------------

alter view public.vw_alertas_renovacao set (security_invoker = on);

revoke all on table public.vw_alertas_renovacao from public, anon, authenticated;
grant select on table public.vw_alertas_renovacao to authenticated;

-- Tira o hash da senha dos metadados do login, se alguma conta antiga tiver
-- essa chave. Não mexe na senha do Auth nem na coluna senha_hash.
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'senha_hash'
where raw_user_meta_data ? 'senha_hash';

-- ---------------------------------------------------------------------------
-- ROLLBACK
-- Descomente e rode só se precisar voltar atrás. Isso reabre o buraco:
-- a chave anon volta a ler e alterar usuários e a chamar as funções.
-- A remoção da chave senha_hash nos metadados do Auth não tem volta
-- (o valor antigo não fica guardado de propósito).
-- ---------------------------------------------------------------------------
--
-- alter view public.vw_alertas_renovacao set (security_invoker = off);
-- grant select, insert, update, delete, truncate, references, trigger
--   on table public.vw_alertas_renovacao to anon, authenticated;
--
-- grant execute on function public.listar_todos_usuarios() to anon, authenticated;
-- grant execute on function public.limpar_usuarios_vazios() to anon, authenticated;
-- grant execute on function public.handle_new_user() to anon, authenticated;
-- alter function public.listar_todos_usuarios() security definer;
-- alter function public.listar_todos_usuarios() set search_path = public;
-- alter function public.handle_new_user() reset search_path;
--
-- alter default privileges for role postgres in schema public
--   grant execute on functions to anon, authenticated;
--
-- grant select, insert, update, delete, truncate, references, trigger
--   on table public.sessoes to anon, authenticated;
--
-- drop trigger if exists proteger_colunas_usuario on public.usuarios;
-- drop policy if exists usuarios_select_escopo on public.usuarios;
-- drop policy if exists usuarios_update_escopo on public.usuarios;
-- drop policy if exists usuarios_delete_escopo on public.usuarios;
--
-- create policy usuario_pode_ler on public.usuarios
--   for select to public
--   using (
--     (auth.uid() = id)
--     or ((auth.jwt() ->> 'is_master')::boolean = true)
--   );
-- create policy usuario_pode_atualizar_proprio on public.usuarios
--   for update to authenticated
--   using (auth.uid() = id)
--   with check (auth.uid() = id);
-- create policy usuarios_insert_policy on public.usuarios
--   for insert to authenticated
--   with check (true);
--
-- grant select, insert, update, delete, truncate, references, trigger
--   on table public.usuarios to anon, authenticated;
-- alter table public.usuarios disable row level security;
--
-- drop function if exists private.proteger_colunas_usuario();
-- drop function if exists private.papel_do_usuario();
