CREATE POLICY "Public can insert products"
  ON public.products
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "Public can delete products"
  ON public.products
  FOR DELETE
  TO anon, authenticated
  USING (true);;
