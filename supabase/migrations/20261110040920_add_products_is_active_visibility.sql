-- Hide/Show ("draft") support for products.
alter table public.products
  add column if not exists is_active boolean not null default true;

comment on column public.products.is_active is
  'Storefront visibility. false = hidden (draft); the row is kept in the database.';

-- Public read: only visible products. Signed-in admins keep seeing everything so
-- a hidden product can still be found and re-published from the admin panel.
-- service_role bypasses RLS, so manage-products writes are unaffected.
drop policy if exists public_read_products on public.products;

create policy products_read_visible
  on public.products
  for select
  to anon, authenticated
  using (
    is_active = true
    or (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );
;
