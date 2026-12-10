alter table public.orders add column if not exists order_number text;

with numbered as (
  select id, row_number() over (order by created_at) as rn
  from public.orders
  where order_number is null
)
update public.orders o
set order_number = 'YUSR-' || lpad((100000 + numbered.rn)::text, 6, '0')
from numbered
where o.id = numbered.id;

create unique index if not exists orders_order_number_key on public.orders (order_number);;
