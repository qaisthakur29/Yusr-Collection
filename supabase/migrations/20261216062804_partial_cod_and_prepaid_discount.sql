-- Support the COD advance payment and notify only after Razorpay verification.
alter table public.orders
  add column if not exists advance_paid numeric not null default 0
    constraint orders_advance_paid_nonnegative check (advance_paid >= 0),
  add column if not exists cod_remaining numeric not null default 0
    constraint orders_cod_remaining_nonnegative check (cod_remaining >= 0),
  add column if not exists advance_payment_id text;

create unique index if not exists orders_advance_payment_id_key
  on public.orders (advance_payment_id)
  where advance_payment_id is not null;

-- Notifications must reflect verified payments, not the pre-payment Pending row.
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
      'type', 'UPDATE',
      'table', 'orders',
      'schema', 'public',
      'record', to_jsonb(NEW),
      'old_record', to_jsonb(OLD)
    ),
    timeout_milliseconds := 5000
  );
  return NEW;
end;
$$;

drop trigger if exists "notify-new-order" on public.orders;

create trigger "notify-new-order"
after update of razorpay_payment_id, advance_payment_id on public.orders
for each row
when (
  (OLD.razorpay_payment_id is null and NEW.razorpay_payment_id is not null)
  or (OLD.advance_payment_id is null and NEW.advance_payment_id is not null)
)
execute function public.notify_new_order_webhook();
