-- Manual display position of a product on the storefront (1 = first, 2 = second, ...).
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;;
