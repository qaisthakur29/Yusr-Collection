-- Products catalog (text ids match mock data, e.g. yusr-01)
CREATE TABLE public.products (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  subname text,
  price numeric NOT NULL,
  mrp numeric NOT NULL,
  image text NOT NULL,
  gallery text[],
  sizes text[] NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  fabric text NOT NULL,
  fit text NOT NULL,
  tag text,
  badge text,
  details text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_category_check CHECK (category IN ('Tees', 'Hoodies'))
);

-- Customer orders
CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_name text NOT NULL,
  phone text NOT NULL,
  address text NOT NULL,
  total_amount numeric NOT NULL,
  status text NOT NULL DEFAULT 'Pending',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- RLS: products are publicly readable; writes stay service-role only
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read products"
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- RLS: orders hold PII — no public policies (service role bypasses RLS)
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;;
