DROP POLICY IF EXISTS "Public can insert orders" ON public.orders;

CREATE POLICY "Public can insert orders"
ON public.orders
FOR INSERT
TO anon, authenticated
WITH CHECK (true);;
