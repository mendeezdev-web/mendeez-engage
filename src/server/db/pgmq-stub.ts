// Plain-table stand-in for the pgmq extension (PGlite has no pgmq). Mirrors the parts of the pgmq API that
// supabase/migrations/0010_queues.sql uses: create, send, send_batch, read, delete, archive, set_vt, metrics.
// Tests only. Load it BEFORE the migrations; 0010 skips `create extension pgmq` when the schema already exists.
export const PGMQ_STUB_SQL = /* sql */ `
create schema pgmq;

create table pgmq.meta (queue_name text primary key);
create type pgmq.message_record as (msg_id bigint, read_ct int, enqueued_at timestamptz, vt timestamptz, message jsonb);
create type pgmq.metrics_result as (queue_name text, queue_length bigint, newest_msg_age_sec int, oldest_msg_age_sec int, total_messages bigint);

create function pgmq."create"(queue_name text) returns void language plpgsql as $$
begin
  insert into pgmq.meta values (queue_name) on conflict do nothing;
  execute format('create table if not exists pgmq.%I (msg_id bigserial primary key, read_ct int not null default 0, enqueued_at timestamptz not null default now(), vt timestamptz not null default now(), message jsonb)', 'q_' || queue_name);
  execute format('create table if not exists pgmq.%I (msg_id bigint primary key, read_ct int not null, enqueued_at timestamptz not null, archived_at timestamptz not null default now(), vt timestamptz not null, message jsonb)', 'a_' || queue_name);
end $$;

create function pgmq.send(queue_name text, msg jsonb, delay integer default 0) returns setof bigint language plpgsql as $$
begin
  return query execute format('insert into pgmq.%I (vt, message) values (now() + make_interval(secs => $1), $2) returning msg_id', 'q_' || queue_name) using delay, msg;
end $$;

create function pgmq.send_batch(queue_name text, msgs jsonb[], delay integer default 0) returns setof bigint language plpgsql as $$
begin
  return query execute format('insert into pgmq.%I (vt, message) select now() + make_interval(secs => $1), m from unnest($2) m returning msg_id', 'q_' || queue_name) using delay, msgs;
end $$;

create function pgmq.read(queue_name text, vt integer, qty integer, conditional jsonb default '{}') returns setof pgmq.message_record
language plpgsql as $$
#variable_conflict use_variable
begin
  return query execute format(
    'update pgmq.%1$I q set vt = now() + make_interval(secs => $1), read_ct = q.read_ct + 1
      where q.msg_id in (select s.msg_id from pgmq.%1$I s where s.vt <= now() order by s.msg_id limit $2 for update skip locked)
      returning q.msg_id, q.read_ct, q.enqueued_at, q.vt, q.message', 'q_' || queue_name) using vt, qty;
end $$;

create function pgmq.delete(queue_name text, msg_id bigint) returns boolean language plpgsql as $$
declare n int;
begin
  execute format('delete from pgmq.%I where msg_id = $1', 'q_' || queue_name) using msg_id;
  get diagnostics n = row_count;
  return n > 0;
end $$;

create function pgmq.archive(queue_name text, msg_id bigint) returns boolean language plpgsql as $$
declare n int;
begin
  execute format('with d as (delete from pgmq.%1$I where msg_id = $1 returning msg_id, read_ct, enqueued_at, vt, message)
                  insert into pgmq.%2$I (msg_id, read_ct, enqueued_at, vt, message) select * from d', 'q_' || queue_name, 'a_' || queue_name) using msg_id;
  get diagnostics n = row_count;
  return n > 0;
end $$;

create function pgmq.set_vt(queue_name text, msg_id bigint, vt integer) returns setof pgmq.message_record
language plpgsql as $$
#variable_conflict use_variable
begin
  return query execute format('update pgmq.%I q set vt = now() + make_interval(secs => $1) where q.msg_id = $2 returning q.msg_id, q.read_ct, q.enqueued_at, q.vt, q.message', 'q_' || queue_name) using vt, msg_id;
end $$;

create function pgmq.metrics(queue_name text) returns setof pgmq.metrics_result
language plpgsql as $$
#variable_conflict use_variable
begin
  return query execute format(
    'select $1, count(*), extract(epoch from now() - max(enqueued_at))::int, extract(epoch from now() - min(enqueued_at))::int, coalesce(max(msg_id), 0) from pgmq.%I', 'q_' || queue_name) using queue_name;
end $$;
`
