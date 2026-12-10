-- Products are public-read only; all writes go through the manage-products Edge Function.
alter table public.products enable row level security;
alter table public.products force row level security;

-- Remove every public write policy (real live names + legacy variants)
drop policy if exists "Public can insert products" on public.products;
drop policy if exists "Public can update products" on public.products;
drop policy if exists "Public can delete products" on public.products;
drop policy if exists "Allow public insert" on public.products;
drop policy if exists "Allow public update" on public.products;
drop policy if exists "Allow public delete" on public.products;
drop policy if exists "Public can read products" on public.products;
drop policy if exists "Public can select products" on public.products;

-- Keep public SELECT so the storefront can still load the catalogue
create policy "public_read_products"
  on public.products for select
  to anon, authenticated
  using (true);;
