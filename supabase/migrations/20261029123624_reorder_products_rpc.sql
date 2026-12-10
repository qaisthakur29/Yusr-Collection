-- Applies a whole drag-and-drop reorder in ONE statement, so it is atomic:
-- either every position lands or none do. Called only by the manage-products Edge
-- Function (service_role), never from a browser.
CREATE OR REPLACE FUNCTION public.reorder_products(items jsonb)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  updated integer;
BEGIN
  IF items IS NULL OR jsonb_typeof(items) <> 'array' THEN
    RAISE EXCEPTION 'items must be a JSON array' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(items) = 0 OR jsonb_array_length(items) > 500 THEN
    RAISE EXCEPTION 'items must contain between 1 and 500 entries' USING ERRCODE = '22023';
  END IF;

  -- Strict parsing: a single malformed entry aborts the whole update rather than
  -- silently leaving some products on their old position.
  WITH parsed AS (
    SELECT elem->>'id' AS id, (elem->>'sort_order')::int AS sort_order
    FROM jsonb_array_elements(items) AS elem
  )
  UPDATE public.products p
  SET sort_order = parsed.sort_order
  FROM parsed
  WHERE p.id = parsed.id;

  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated;
END;
$$;

-- The function runs as the caller. service_role bypasses RLS; anon/authenticated
-- must not be able to reorder the catalog, so strip their EXECUTE rights.
REVOKE ALL ON FUNCTION public.reorder_products(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_products(jsonb) TO service_role;;
