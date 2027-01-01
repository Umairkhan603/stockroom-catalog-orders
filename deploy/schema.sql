-- Apply once as the schema owner after provisioning the order_writer login.
CREATE TABLE public.orders (
  id uuid PRIMARY KEY,
  request_key varchar(80) NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (payload ? 'id' AND payload->>'id' = id::text)
);
REVOKE ALL ON public.orders FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO order_writer;
GRANT SELECT, INSERT ON public.orders TO order_writer;
