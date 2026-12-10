-- sort_order already existed but was nullable and all-zero, so nothing was ordered by it.
ALTER TABLE public.products ALTER COLUMN sort_order SET DEFAULT 0;
UPDATE public.products SET sort_order = 0 WHERE sort_order IS NULL;
ALTER TABLE public.products ALTER COLUMN sort_order SET NOT NULL;

-- Seed a distinct position per row, preserving the current frontend order (created_at ASC).
WITH ranked AS (
  SELECT id, (row_number() OVER (ORDER BY created_at ASC, id ASC) - 1)::int AS rn
  FROM public.products
)
UPDATE public.products p
SET sort_order = r.rn
FROM ranked r
WHERE p.id = r.id;

CREATE INDEX IF NOT EXISTS products_sort_order_idx ON public.products (sort_order);;
