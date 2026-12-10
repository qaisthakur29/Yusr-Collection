-- Database Webhook: email the owner (via the notify-new-order Edge Function) on
-- every new order.
--
-- This project does not have the platform `supabase_functions` schema, so the
-- webhook is built directly on the `pg_net` extension (enabled below), which is
-- what Supabase's own database webhooks use under the hood.
--
-- Prerequisites (do these first, or the trigger will call a missing function):
--   1. supabase secrets set RESEND_API_KEY=re_...
--   2. supabase functions deploy notify-new-order
--
-- The apikey / Authorization value is the project's PUBLIC publishable key —
-- the same one the storefront ships in its bundle — so it is safe to commit.

create extension if not exists pg_net;

create or replace function public.notify_new_order_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
begin
  perform net.http_post(
    url := 'https://ntbymigkflodousalbdl.supabase.co/functions/v1/notify-new-order',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', 'sb_publishable_LGabEzHtYY9Zg2VFPlZiAQ_oTdOiUvk',
      'Authorization', 'Bearer sb_publishable_LGabEzHtYY9Zg2VFPlZiAQ_oTdOiUvk'
    ),
    body := jsonb_build_object(
      'type', 'INSERT',
      'table', 'orders',
      'schema', 'public',
      'record', to_jsonb(NEW),
      'old_record', null
    ),
    timeout_milliseconds := 5000
  );
  return NEW;
end;
$$;

drop trigger if exists "notify-new-order" on public.orders;

create trigger "notify-new-order"
after insert on public.orders
for each row
execute function public.notify_new_order_webhook();
