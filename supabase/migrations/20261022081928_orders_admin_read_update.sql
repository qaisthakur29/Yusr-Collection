grant select, update on table public.orders to anon, authenticated;

create policy "Public can read orders"
on public.orders
for select
to anon, authenticated
using (true);

create policy "Public can update orders"
on public.orders
for update
to anon, authenticated
using (true)
with check (true);;
