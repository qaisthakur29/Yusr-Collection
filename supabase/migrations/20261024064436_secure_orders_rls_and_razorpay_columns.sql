-- Add missing Razorpay order id column (payment id already exists)
alter table public.orders add column if not exists razorpay_order_id text;

-- Dedup guard: makes duplicate-payment handling effective
create unique index if not exists orders_razorpay_payment_id_key
  on public.orders (razorpay_payment_id)
  where razorpay_payment_id is not null;

-- Enable RLS
alter table public.orders enable row level security;
alter table public.orders force row level security;

-- Remove legacy permissive policies (incl. the real live names)
drop policy if exists "Allow public insert" on public.orders;
drop policy if exists "Allow public select" on public.orders;
drop policy if exists "Allow public update" on public.orders;
drop policy if exists "Allow public delete" on public.orders;
drop policy if exists "Public can insert orders" on public.orders;
drop policy if exists "Public can select orders" on public.orders;
drop policy if exists "Public can update orders" on public.orders;
drop policy if exists "Public can delete orders" on public.orders;
drop policy if exists "Public can read orders" on public.orders;

-- Anon may ONLY create orders (COD flow)
create policy "anon_insert_orders"
  on public.orders for insert
  to anon
  with check (status = 'Pending');

-- Authenticated users may only insert pending orders too (admins use Edge Functions / service role)
create policy "authenticated_insert_orders"
  on public.orders for insert
  to authenticated
  with check (status = 'Pending');;
