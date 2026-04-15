create extension if not exists "pgcrypto";

create table if not exists products (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  category      text not null,
  price_cents   integer not null,
  currency      text not null default 'USD'
);

create table if not exists orders (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  product_id    uuid not null references products(id),
  quantity      integer not null check (quantity > 0),
  customer_region text not null
);

create index orders_created_at_idx on orders(created_at);
create index orders_product_idx on orders(product_id);

create table if not exists runs (
  id                uuid primary key default gen_random_uuid(),
  report_id         text not null,
  format            text not null,
  status            text not null,
  params            jsonb not null,
  idempotency_key   text not null,
  progress          integer not null default 0,
  started_at        timestamptz,
  finished_at       timestamptz,
  error             text,
  artifact_key      text,
  artifact_size     bigint,
  artifact_mime     text,
  created_at        timestamptz not null default now()
);

create index runs_report_status_idx on runs(report_id, status);
create index runs_idempotency_idx on runs(idempotency_key, created_at desc);

-- Serializes concurrent duplicate inserts: while a run for a given
-- idempotency_key is pending or running, no second row can exist. Once
-- it terminates the row drops out of the partial index, so re-running
-- the same report later (outside the 5-minute reuse window enforced in
-- create-run.ts) is still allowed.
create unique index runs_idempotency_active_unique
  on runs(idempotency_key)
  where status in ('pending', 'running');

-- Seed products
insert into products (name, category, price_cents, currency) values
  ('Alpha Widget',  'widgets', 1999, 'USD'),
  ('Beta Widget',   'widgets', 2999, 'USD'),
  ('Gamma Gadget',  'gadgets', 4999, 'USD'),
  ('Delta Gadget',  'gadgets', 7499, 'USD'),
  ('Epsilon Accessory', 'accessories',  999, 'USD'),
  ('Zeta Accessory',    'accessories', 1499, 'USD');

-- Seed ~1500 orders across the past 180 days.
do $$
declare
  p record;
  d timestamptz;
  regions text[] := array['NA','EU','APAC','LATAM'];
begin
  for i in 1..1500 loop
    select id into p from products order by random() limit 1;
    d := now() - (random() * interval '180 days');
    insert into orders (created_at, product_id, quantity, customer_region)
    values (d, p.id, 1 + floor(random()*5)::int, regions[1 + floor(random()*4)::int]);
  end loop;
end $$;
