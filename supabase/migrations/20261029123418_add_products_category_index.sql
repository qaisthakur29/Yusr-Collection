-- Speeds up the Shop page category filter and the homepage/shop ORDER BY created_at.
CREATE INDEX IF NOT EXISTS products_category_idx ON public.products (category);
CREATE INDEX IF NOT EXISTS products_created_at_idx ON public.products (created_at);;
