-- Velstays schema (Neon Postgres). Safe to run again: every statement is
-- "if not exists". Applied by `pnpm db:setup` and before every `pnpm db:import`.

CREATE TABLE IF NOT EXISTS bookings (
    id                  text PRIMARY KEY, -- "BK-001"
    house               text NOT NULL,
    house_name          text NOT NULL,
    guest_name          text NOT NULL,
    guest_email         text NOT NULL DEFAULT '',
    guest_phone         text NOT NULL DEFAULT '',
    check_in            date NOT NULL,
    check_out           date NOT NULL,
    nights              integer NOT NULL DEFAULT 0,
    -- nights of the stay given for free (by-hand bookings); part of `nights`
    free_nights         integer NOT NULL DEFAULT 0,
    guests              integer NOT NULL DEFAULT 1,
    price_per_night     double precision NOT NULL DEFAULT 0,
    cleaning_fee        double precision NOT NULL DEFAULT 0,
    service_fee         double precision NOT NULL DEFAULT 0,
    total               double precision NOT NULL DEFAULT 0,
    total_rwf           double precision NOT NULL DEFAULT 0,
    momo_transaction_id text NOT NULL DEFAULT '',
    special_requests    text NOT NULL DEFAULT '',
    -- the host's own note on the booking; never shown to or sent to the guest
    note                text NOT NULL DEFAULT '',
    status              text NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled')),
    -- 'manual' = recorded by hand in the admin panel; null on website bookings
    source              text CHECK (source IN ('website', 'manual')),
    created_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS free_nights integer NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';

-- Numbers for booking ids, so two bookings made at once never share one
CREATE SEQUENCE IF NOT EXISTS booking_number_seq;

-- One row per unavailable night: admin blocks and confirmed bookings alike
CREATE TABLE IF NOT EXISTS blocked_dates (
    house text NOT NULL,
    date  date NOT NULL,
    PRIMARY KEY (house, date)
);

CREATE TABLE IF NOT EXISTS guide_access (
    code       text PRIMARY KEY, -- last 4 digits of the guest's phone
    label      text NOT NULL DEFAULT '',
    source     text NOT NULL CHECK (source IN ('manual', 'booking')),
    booking_id text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS expenses (
    id         text PRIMARY KEY,
    house      text NOT NULL, -- house slug or 'all'
    category   text NOT NULL,
    amount_rwf integer NOT NULL,
    date       date NOT NULL,
    note       text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Per-house config documents. key is one of:
-- 'prices', 'photo-order', 'photo-categories', 'calendar-config', 'feed-reads',
-- 'airbnb-links'
CREATE TABLE IF NOT EXISTS house_settings (
    key   text NOT NULL,
    house text NOT NULL,
    value jsonb NOT NULL,
    PRIMARY KEY (key, house)
);

-- Money we took from the business for our own life. Kept apart from
-- `expenses` so business totals, reports and Pennywise never include it.
CREATE TABLE IF NOT EXISTS personal_expenses (
    id         text PRIMARY KEY, -- "PE-..."
    amount_rwf integer NOT NULL CHECK (amount_rwf > 0),
    date       date NOT NULL,
    note       text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The monthly stipend, changed for one month (0 = none taken that month).
-- A month with no row takes the standard amount (MONTHLY_STIPEND_RWF).
CREATE TABLE IF NOT EXISTS stipend_months (
    month      text PRIMARY KEY CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'), -- "yyyy-MM"
    amount_rwf integer NOT NULL CHECK (amount_rwf >= 0)
);

-- The admin's in-app notifications (the bell in the back office header).
-- `key` names what a notification is about, so the same event never makes
-- two: "booking:BK-023", "expense:PW-<id>", "clash:...", "check-in:...".
CREATE TABLE IF NOT EXISTS notifications (
    id         bigserial PRIMARY KEY,
    key        text NOT NULL UNIQUE,
    kind       text NOT NULL CHECK (kind IN ('booking-request', 'airbnb-clash', 'feed-silent', 'check-in', 'check-out', 'expense')),
    title      text NOT NULL,
    body       text NOT NULL DEFAULT '',
    href       text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at    timestamptz
);

CREATE INDEX IF NOT EXISTS notifications_created_at ON notifications (created_at DESC);
-- The day a notification is about; "{day}" in its title or body is said
-- relative to today when shown ("Check-in tomorrow"). Null: no "{day}".
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS day date;

-- Devices that get the admin's notifications as phone/desktop push alerts:
-- one row per browser that said yes, as its push service gave it.
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint   text PRIMARY KEY,
    p256dh     text NOT NULL,
    auth       text NOT NULL,
    user_agent text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- App-wide settings made by the app itself. key 'vapid': the push keys
-- ({ publicKey, privateKey }), made once on first use and never changed, since
-- every subscription is tied to the public key.
CREATE TABLE IF NOT EXISTS app_settings (
    key   text PRIMARY KEY,
    value jsonb NOT NULL
);

-- Money as it moves from the MoMo code to the phone to the bank, and what is
-- typed on the Bank transactions page. Expenses are not copied here: the page
-- reads them from `expenses` and `personal_expenses`. kind:
--   'in' / 'out'  money in or out of the bank, typed by hand
--   'set'         what the bank showed that day (amount_rwf is the balance)
--   'code'        what the MoMo code showed (amount_rwf is the balance)
--   'take'        MoMo code to phone      'back'  phone back to the code
--   'send'        phone to bank; fee_rwf also left the phone
-- `counted`: for 'set', that day's expenses the balance already includes; for
-- 'code', the MoMo bookings it already includes.
CREATE TABLE IF NOT EXISTS money_moves (
    id         text PRIMARY KEY, -- made by the page, so a retry saves it once
    seq        bigserial UNIQUE,
    kind       text NOT NULL CHECK (kind IN ('in', 'out', 'set', 'code', 'take', 'back', 'send')),
    amount_rwf integer NOT NULL CHECK (amount_rwf >= 0),
    fee_rwf    integer NOT NULL DEFAULT 0 CHECK (fee_rwf >= 0),
    date       date NOT NULL,
    name       text NOT NULL DEFAULT '',
    category   text NOT NULL DEFAULT '',
    counted    text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
