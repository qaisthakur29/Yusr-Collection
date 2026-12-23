-- Notify the owner when a real order lands, for both payment methods.
--
-- COD takes no gateway payment: the storefront inserts it as a real order, so its
-- notification has to hang off INSERT. Prepaid only becomes real once
-- verify-razorpay-payment sets its payment id, so it stays on the UPDATE trigger.
-- The pre-payment prepaid Pending row must NOT email, which is why the INSERT
-- trigger is filtered to COD.
--
-- This replaces the previous trigger, which fired only on payment ids and
-- therefore never fired for COD.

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
      'type', TG_OP,
      'table', 'orders',
      'schema', 'public',
      'record', to_jsonb(NEW),
      -- OLD is not assigned in an INSERT trigger, so the CASE keeps it unevaluated.
      'old_record', case when TG_OP = 'UPDATE' then to_jsonb(OLD) else null end
    ),
    timeout_milliseconds := 5000
  );
  return NEW;
end;
$$;

drop trigger if exists "notify-new-order" on public.orders;
drop trigger if exists "notify-new-order-cod" on public.orders;

-- Prepaid: fire when Razorpay verification flips the Pending row's payment id.
create trigger "notify-new-order"
after update of razorpay_payment_id on public.orders
for each row
when (OLD.razorpay_payment_id is null and NEW.razorpay_payment_id is not null)
execute function public.notify_new_order_webhook();

-- COD: the order is real the moment it is inserted.
create trigger "notify-new-order-cod"
after insert on public.orders
for each row
when (upper(coalesce(NEW.payment_method, '')) = 'COD')
execute function public.notify_new_order_webhook();
