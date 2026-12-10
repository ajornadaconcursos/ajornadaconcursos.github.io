-- A Jornada — Mentoria do Premium (camada humana)
--   1) Mentoria em grupo ao vivo, uma por mês.
--   2) Revisão do plano de estudos feita por alguém aprovado (um pedido por mês por aluno).
-- Rodar uma vez: Supabase → SQL Editor → colar → Run. Pode rodar de novo sem problema. Não apaga nada.
--
-- Quem pode o quê (a proteção fica aqui no banco; esconder botão na tela é só conforto):
--   • Aluno Premium ativo (mensal, semestral, anual, trimestral antigo) ou cortesia: se inscreve e pede revisão.
--   • Básico, teste grátis e vencido: só veem a agenda (sem o link da sala) e não conseguem se inscrever.
--   • Equipe da mentoria (contas de administrador, plano 'dono', e os e-mails cadastrados em mentoria_equipe):
--     marca os encontros, vê os inscritos e responde as revisões.

-- ---------- quem é Premium e quem é da equipe ----------
create or replace function public.e_premium() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.perfis p
    where p.user_id = auth.uid()
      and (p.plano = 'dono'
           or (p.plano in ('mensal','trimestral','semestral','anual','cortesia') and (p.plano_ate is null or p.plano_ate > now())))
  );
$$;
revoke execute on function public.e_premium() from public, anon;
grant execute on function public.e_premium() to authenticated;

-- Pessoas de fora da equipe do grupo que ajudam na mentoria (o mentor aprovado, por exemplo). Precisam ter conta na A Jornada com este e-mail.
create table if not exists public.mentoria_equipe (
  email     text primary key,
  nome      text not null,
  papel     text not null default 'mentor',      -- mentor, revisor
  criado_em timestamptz not null default now()
);
alter table public.mentoria_equipe enable row level security;
revoke all on public.mentoria_equipe from anon, authenticated;

create or replace function public.e_mentoria_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where user_id = auth.uid() and plano = 'dono')
      or exists (select 1 from public.mentoria_equipe where lower(email) = lower(coalesce(auth.jwt()->>'email','')));
$$;
revoke execute on function public.e_mentoria_equipe() from public, anon;
grant execute on function public.e_mentoria_equipe() to authenticated;

-- ---------- encontros (mentoria em grupo) ----------
create table if not exists public.mentoria_encontros (
  id          bigserial primary key,
  tema        text not null,
  quando      timestamptz not null,
  duracao_min integer not null default 60,
  mentor      text,                 -- nome de quem conduz
  mentor_bio  text,                 -- uma linha: cargo e concurso em que passou
  link        text,                 -- sala (Google Meet, Zoom...). Só inscritos Premium recebem.
  vagas       integer,              -- vazio = sem limite
  gravacao    text,                 -- link da gravação, depois do encontro (só Premium)
  area        text,                 -- Todas as áreas, Fiscal, Policial, Tribunais... (vazio = todas)
  criado_em   timestamptz not null default now()
);
alter table public.mentoria_encontros add column if not exists area text;
alter table public.mentoria_encontros enable row level security;
revoke all on public.mentoria_encontros from anon, authenticated;

create table if not exists public.mentoria_inscricoes (
  encontro_id bigint not null references public.mentoria_encontros(id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  pergunta    text,
  criado_em   timestamptz not null default now(),
  primary key (encontro_id, user_id)
);
alter table public.mentoria_inscricoes enable row level security;
revoke all on public.mentoria_inscricoes from anon, authenticated;

-- ---------- revisão do plano ----------
create table if not exists public.revisao_plano (
  id           bigserial primary key,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  concurso     text,
  dificuldade  text,                 -- o que o aluno quer que o revisor olhe
  horas_reais  numeric(4,1),         -- horas por dia que ele de fato consegue
  foco         text[],               -- pontos marcados (ritmo, matérias, revisão, questões, reta final)
  plano        jsonb,                -- foto do plano no dia do pedido (matérias, acerto, horas, dias até a prova)
  status       text not null default 'pedido' check (status in ('pedido','em_revisao','devolvida')),
  revisor      text,
  parecer      text,
  criado_em    timestamptz not null default now(),
  devolvida_em timestamptz,
  lida_em      timestamptz
);
create index if not exists revisao_plano_user on public.revisao_plano (user_id, criado_em desc);
alter table public.revisao_plano enable row level security;
revoke all on public.revisao_plano from anon, authenticated;

-- ---------- funções do aluno ----------
-- Tudo o que a aba Mentoria precisa numa chamada só.
create or replace function public.mentoria_painel() returns json
language plpgsql stable security definer set search_path = public as $$
declare prem boolean := public.e_premium(); r json;
begin
  if auth.uid() is null then raise exception 'permission denied'; end if;
  select json_build_object(
    'premium', prem,
    'equipe', public.e_mentoria_equipe(),
    'encontros', (select coalesce(json_agg(x order by x.quando), '[]'::json) from (
        select e.id, e.tema, e.quando, e.duracao_min, e.mentor, e.mentor_bio, e.vagas, e.area,
          (select count(*) from public.mentoria_inscricoes i where i.encontro_id = e.id) inscritos,
          exists (select 1 from public.mentoria_inscricoes i where i.encontro_id = e.id and i.user_id = auth.uid()) inscrito,
          case when prem and exists (select 1 from public.mentoria_inscricoes i where i.encontro_id = e.id and i.user_id = auth.uid()) then e.link end link,
          (e.link is not null and e.link <> '') tem_link
        from public.mentoria_encontros e
        where e.quando + make_interval(mins => e.duracao_min) > now() - interval '2 hours') x),
    'gravacoes', (select coalesce(json_agg(x order by x.quando desc), '[]'::json) from (
        select e.id, e.tema, e.quando, e.mentor, case when prem then e.gravacao end gravacao
        from public.mentoria_encontros e
        where e.gravacao is not null and e.gravacao <> '' and e.quando < now()
        order by e.quando desc limit 12) x),
    'revisoes', (select coalesce(json_agg(x order by x.criado_em desc), '[]'::json) from (
        select id, concurso, dificuldade, horas_reais, foco, status, revisor, parecer, criado_em, devolvida_em, lida_em
        from public.revisao_plano where user_id = auth.uid() order by criado_em desc limit 12) x)
  ) into r;
  return r;
end $$;
revoke execute on function public.mentoria_painel() from public, anon;
grant execute on function public.mentoria_painel() to authenticated;

create or replace function public.mentoria_inscrever(p_encontro bigint, p_pergunta text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e public.mentoria_encontros;
begin
  if not public.e_premium() then raise exception 'so_premium'; end if;
  select * into e from public.mentoria_encontros where id = p_encontro;
  if not found then raise exception 'encontro_nao_existe'; end if;
  if e.quando < now() then raise exception 'encontro_passou'; end if;
  if e.vagas is not null and (select count(*) from public.mentoria_inscricoes where encontro_id = p_encontro and user_id <> auth.uid()) >= e.vagas then
    raise exception 'sem_vagas';
  end if;
  insert into public.mentoria_inscricoes (encontro_id, user_id, pergunta)
  values (p_encontro, auth.uid(), left(nullif(trim(p_pergunta), ''), 600))
  on conflict (encontro_id, user_id) do update set pergunta = excluded.pergunta;
end $$;
revoke execute on function public.mentoria_inscrever(bigint, text) from public, anon;
grant execute on function public.mentoria_inscrever(bigint, text) to authenticated;

create or replace function public.mentoria_cancelar(p_encontro bigint) returns void
language sql security definer set search_path = public as $$
  delete from public.mentoria_inscricoes where encontro_id = p_encontro and user_id = auth.uid();
$$;
revoke execute on function public.mentoria_cancelar(bigint) from public, anon;
grant execute on function public.mentoria_cancelar(bigint) to authenticated;

-- Um pedido de revisão a cada 30 dias, e só um aberto por vez.
create or replace function public.revisao_pedir(dados jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare novo bigint;
begin
  if not public.e_premium() then raise exception 'so_premium'; end if;
  if exists (select 1 from public.revisao_plano where user_id = auth.uid() and status <> 'devolvida') then
    raise exception 'ja_tem_pedido';
  end if;
  if exists (select 1 from public.revisao_plano where user_id = auth.uid() and criado_em > now() - interval '30 days') then
    raise exception 'uma_por_mes';
  end if;
  insert into public.revisao_plano (user_id, concurso, dificuldade, horas_reais, foco, plano)
  values (auth.uid(),
    left(dados->>'concurso', 200),
    left(dados->>'dificuldade', 1500),
    nullif(dados->>'horas_reais','')::numeric,
    coalesce((select array_agg(left(v, 60)) from jsonb_array_elements_text(coalesce(dados->'foco','[]'::jsonb)) v), '{}'),
    dados->'plano')
  returning id into novo;
  return novo;
end $$;
revoke execute on function public.revisao_pedir(jsonb) from public, anon;
grant execute on function public.revisao_pedir(jsonb) to authenticated;

create or replace function public.revisao_lida(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update public.revisao_plano set lida_em = now() where id = p_id and user_id = auth.uid() and status = 'devolvida' and lida_em is null;
$$;
revoke execute on function public.revisao_lida(bigint) from public, anon;
grant execute on function public.revisao_lida(bigint) to authenticated;

-- ---------- funções da equipe ----------
create or replace function public.mentoria_adm() returns json
language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not public.e_mentoria_equipe() then raise exception 'permission denied'; end if;
  select json_build_object(
    'dono', exists (select 1 from public.perfis where user_id = auth.uid() and plano = 'dono'),
    'encontros', (select coalesce(json_agg(x order by x.quando desc), '[]'::json) from (
        select e.*, (select coalesce(json_agg(json_build_object('nome', coalesce(p.nome, ''), 'email', coalesce(p.email, ''), 'pergunta', i.pergunta, 'em', i.criado_em) order by i.criado_em), '[]'::json)
                     from public.mentoria_inscricoes i left join public.perfis p on p.user_id = i.user_id where i.encontro_id = e.id) inscritos
        from public.mentoria_encontros e where e.quando > now() - interval '120 days') x),
    'revisoes', (select coalesce(json_agg(x order by x.ordem, x.criado_em), '[]'::json) from (
        select r.id, r.concurso, r.dificuldade, r.horas_reais, r.foco, r.plano, r.status, r.revisor, r.parecer, r.criado_em, r.devolvida_em, r.lida_em,
          coalesce(p.nome, '') nome, coalesce(p.email, '') email,
          case r.status when 'pedido' then 0 when 'em_revisao' then 1 else 2 end ordem
        from public.revisao_plano r left join public.perfis p on p.user_id = r.user_id
        where r.status <> 'devolvida' or r.devolvida_em > now() - interval '60 days') x),
    'equipe', (select coalesce(json_agg(x order by x.nome), '[]'::json) from (select email, nome, papel from public.mentoria_equipe) x)
  ) into r;
  return r;
end $$;
revoke execute on function public.mentoria_adm() from public, anon;
grant execute on function public.mentoria_adm() to authenticated;

create or replace function public.mentoria_salvar_encontro(o jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint := nullif(o->>'id','')::bigint;
begin
  if not public.e_mentoria_equipe() then raise exception 'permission denied'; end if;
  if v is null then
    insert into public.mentoria_encontros (tema, quando, duracao_min, mentor, mentor_bio, link, vagas, gravacao, area)
    values (o->>'tema', (o->>'quando')::timestamptz, coalesce(nullif(o->>'duracao_min','')::int, 60), o->>'mentor', o->>'mentor_bio',
            nullif(o->>'link',''), nullif(o->>'vagas','')::int, nullif(o->>'gravacao',''), nullif(o->>'area',''))
    returning id into v;
  else
    update public.mentoria_encontros set tema = o->>'tema', quando = (o->>'quando')::timestamptz,
      duracao_min = coalesce(nullif(o->>'duracao_min','')::int, 60), mentor = o->>'mentor', mentor_bio = o->>'mentor_bio',
      link = nullif(o->>'link',''), vagas = nullif(o->>'vagas','')::int, gravacao = nullif(o->>'gravacao',''), area = nullif(o->>'area','')
    where id = v;
  end if;
  return v;
end $$;
revoke execute on function public.mentoria_salvar_encontro(jsonb) from public, anon;
grant execute on function public.mentoria_salvar_encontro(jsonb) to authenticated;

create or replace function public.mentoria_apagar_encontro(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.e_mentoria_equipe() then raise exception 'permission denied'; end if;
  delete from public.mentoria_encontros where id = p_id;
end $$;
revoke execute on function public.mentoria_apagar_encontro(bigint) from public, anon;
grant execute on function public.mentoria_apagar_encontro(bigint) to authenticated;

create or replace function public.revisao_responder(p_id bigint, p_status text, p_parecer text, p_revisor text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.e_mentoria_equipe() then raise exception 'permission denied'; end if;
  if p_status not in ('pedido','em_revisao','devolvida') then raise exception 'status_invalido'; end if;
  if p_status = 'devolvida' and coalesce(trim(p_parecer), '') = '' then raise exception 'parecer_vazio'; end if;
  update public.revisao_plano set status = p_status, parecer = left(p_parecer, 8000), revisor = left(p_revisor, 120),
    devolvida_em = case when p_status = 'devolvida' then coalesce(devolvida_em, now()) else null end
  where id = p_id;
end $$;
revoke execute on function public.revisao_responder(bigint, text, text, text) from public, anon;
grant execute on function public.revisao_responder(bigint, text, text, text) to authenticated;

-- Só administrador (plano 'dono') põe ou tira gente da equipe da mentoria.
create or replace function public.mentoria_equipe_salvar(p_email text, p_nome text, p_papel text, p_tirar boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.perfis where user_id = auth.uid() and plano = 'dono') then raise exception 'permission denied'; end if;
  if p_tirar then delete from public.mentoria_equipe where lower(email) = lower(p_email); return; end if;
  insert into public.mentoria_equipe (email, nome, papel) values (lower(trim(p_email)), trim(p_nome), coalesce(nullif(p_papel,''), 'mentor'))
  on conflict (email) do update set nome = excluded.nome, papel = excluded.papel;
end $$;
revoke execute on function public.mentoria_equipe_salvar(text, text, text, boolean) from public, anon;
grant execute on function public.mentoria_equipe_salvar(text, text, text, boolean) to authenticated;
