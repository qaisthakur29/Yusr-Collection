-- Gallery is already text[]; keep it as the multi-image URL store.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS size_guide_url text;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_category_check;

DROP POLICY IF EXISTS "Public can update products" ON public.products;
CREATE POLICY "Public can update products"
ON public.products
FOR UPDATE
TO anon, authenticated
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS "Public can delete orders" ON public.orders;
CREATE POLICY "Public can delete orders"
ON public.orders
FOR DELETE
TO anon, authenticated
USING (true);;
