-- ============================================================================
-- S$TT — Sanwariya Seth Trust Trade
-- Complete Supabase PostgreSQL Schema & Initial Production Setup
-- Instructions: Copy & paste this entire file into Supabase SQL Editor and Run.
-- ============================================================================

-- 1. Required Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Platform Settings (Singleton Configuration & Working Hours Control)
CREATE TABLE IF NOT EXISTS public.platform_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    working_hours_start TEXT NOT NULL DEFAULT '11:30',
    working_hours_end TEXT NOT NULL DEFAULT '19:00',
    working_days INTEGER[] NOT NULL DEFAULT ARRAY[0, 1, 2, 3, 4, 5], -- 0=Mon .. 5=Sat (Python weekday)
    admin_after_hours_override BOOLEAN NOT NULL DEFAULT FALSE,
    system_offline BOOLEAN NOT NULL DEFAULT FALSE,
    supported_indian_cities JSONB NOT NULL DEFAULT '["Mumbai","Delhi","Jaipur","Ahmedabad","Surat","Indore","Bhopal","Udaipur","Chittorgarh","Jodhpur"]'::jsonb,
    terms_conditions JSONB NOT NULL DEFAULT '[
        {"title": "Operating Hours:", "text": "Our service operates Monday through Saturday from 11:30 AM to 7:00 PM IST. We are closed on Sundays and National Holidays."},
        {"title": "After-Hours Purchases:", "text": "Purchases cannot be made outside of operating hours, including on Sundays and holidays."},
        {"title": "Token Payments:", "text": "An admin-issued Token: submit your purchase request (Pending Purchase), receive the Raja Token from Admin, upload your paid token image to move the order to Unsettled Purchase, and await Admin payment confirmation for final completion (Completed Purchase)."},
        {"title": "Pending Purchases & Refunds:", "text": "If your order moves to a \"pending\" status after payment due to server issues or unforeseen circumstances, refunds will be processed within a maximum of 24 hours, regardless of Sundays or National Holidays."},
        {"title": "Referral-Only Access:", "text": "This platform is 100% secure and operates strictly on a referral basis; outside clients are not accepted."},
        {"title": "Selling Products to Us:", "text": "To sell your products to us at our displayed rates, you must first contact your upline referral. We are fully committed to honoring our listed prices, provided your upline confirms the transaction and guarantees the product''s authenticity. Without upline confirmation, we will not purchase any products."},
        {"title": "Privacy:", "text": "We maintain strict confidentiality and never disclose your personal details or transaction history to third parties."},
        {"title": "Customer Support:", "text": "For purchase issues or inquiries, chat bot is there to help you out. If chat bot is not able to help you, you can go for WhatsApp helpline chat during working hours only. Phone calls are not accepted on the helpline chat; however, for major issues, a senior representative will call you directly to resolve the matter."},
        {"title": "Disputes:", "text": "In the event of any dispute, we reserve all rights, and our decision shall be final."}
    ]'::jsonb,
    wallet_safety JSONB NOT NULL DEFAULT '[
        {"title": "Keep your wallet private:", "text": "Never share or make your wallet details public on any platform."},
        {"title": "Use a dedicated device:", "text": "Store your wallet on a device that is not used for general internet browsing or other online activities."},
        {"title": "Beware of unrealistic offers:", "text": "Stay away from fraudsters who try to lure you in with unusually high returns or rates that seem too good to be true."},
        {"title": "Keep software updated:", "text": "Use trusted, secure wallets and always keep your software up to date to protect against hackers."},
        {"title": "Avoid in-person deals with strangers:", "text": "Do not conduct face-to-face (\"table-to-table\") transactions with unknown individuals."},
        {"title": "Verify wallet address requests:", "text": "Do not share your wallet address—even with a friend—if they suddenly ask for it for the first time to receive a deposit from an unknown source."},
        {"title": "Ignore suspicious prompts:", "text": "Never click \"Yes,\" \"No,\" or approve any prompt if someone asks you to check or verify a small test transfer."},
        {"title": "Stay vigilant:", "text": "Your own awareness and presence of mind are the best defenses for keeping your wallet safe."}
    ]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Admin Accounts
CREATE TABLE IF NOT EXISTS public.admins (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL DEFAULT 'S$TT Master Admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Groups (Group Holders)
CREATE TABLE IF NOT EXISTS public.groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code TEXT UNIQUE NOT NULL,
    name TEXT UNIQUE NOT NULL,
    holder_name TEXT NOT NULL,
    mobile TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Clients (Referral-only onboarding with 4-Digit PIN + First-Login flow)
CREATE TABLE IF NOT EXISTS public.clients (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    first_login_completed BOOLEAN NOT NULL DEFAULT FALSE,
    -- One device at a time. Each client sign-in writes a fresh id here and
    -- into the token it hands back; a token carrying any other id is
    -- refused, so signing in on a second phone turns the first one off.
    -- Empty means no session has been opened since this column was added,
    -- and the client's existing token is left alone until they sign in.
    active_session_id TEXT NOT NULL DEFAULT '',
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    referred_by TEXT NOT NULL DEFAULT 'Admin Direct',
    group_id UUID REFERENCES public.groups(id) ON DELETE SET NULL,
    group_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Locked')),
    two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Products & Live Rates
CREATE TABLE IF NOT EXISTS public.products (
    id TEXT PRIMARY KEY, -- e.g. 'usdt', 'aed', 'london-thumka', 'thai-mango'
    name TEXT NOT NULL,
    short_name TEXT NOT NULL,
    is_live BOOLEAN NOT NULL DEFAULT TRUE,
    buy_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    sell_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    buy_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    sell_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    selling_out_of_stock BOOLEAN NOT NULL DEFAULT FALSE,
    purchasing_out_of_stock BOOLEAN NOT NULL DEFAULT FALSE,
    base_buy_rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
    base_sell_rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
    buy_robot_mode BOOLEAN NOT NULL DEFAULT TRUE,
    sell_robot_mode BOOLEAN NOT NULL DEFAULT FALSE,
    direct_sell_open BOOLEAN NOT NULL DEFAULT FALSE,
    sell_note TEXT NOT NULL DEFAULT '',
    disclaimer TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Product Quantity Slabs (Automated +/- Robot Offsets)
CREATE TABLE IF NOT EXISTS public.product_slabs (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    label TEXT NOT NULL,
    min_qty BIGINT NOT NULL DEFAULT 0,
    max_qty BIGINT NOT NULL DEFAULT 999999999,
    range_text TEXT NOT NULL,
    offset_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
);

-- 8. Client Starred / Pinned Products
CREATE TABLE IF NOT EXISTS public.client_starred_products (
    client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (client_id, product_id)
);

-- 9. Serial Token Pool (7-Field Tokens)
CREATE TABLE IF NOT EXISTS public.tokens (
    id TEXT PRIMARY KEY, -- e.g. 'TOK-901'
    product_id TEXT NOT NULL DEFAULT 'open',
    denomination TEXT NOT NULL,
    serial_number TEXT NOT NULL,
    holder_name TEXT NOT NULL,
    mobile TEXT NOT NULL,
    city TEXT NOT NULL,
    amount TEXT NOT NULL DEFAULT 'Open / Match Order',
    remarks TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Assigned', 'Used')),
    returned_star BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Buy Orders (Client BUY / Admin SALE — USDT & AED)
CREATE TABLE IF NOT EXISTS public.buy_orders (
    id TEXT PRIMARY KEY, -- e.g. 'ORD-5001'
    client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    product_id TEXT NOT NULL REFERENCES public.products(id),
    product_name TEXT NOT NULL,
    slab_label TEXT NOT NULL,
    quantity NUMERIC(16, 2) NOT NULL,
    rate NUMERIC(12, 2) NOT NULL,
    total_amount NUMERIC(18, 2) NOT NULL,
    pickup_city TEXT NOT NULL DEFAULT '',
    india_payment_city TEXT NOT NULL DEFAULT '',
    client_city_note TEXT NOT NULL DEFAULT '',
    token_id TEXT NOT NULL DEFAULT '',
    token_summary TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Unsettled Sale' CHECK (status IN ('Pending Sale', 'Unsettled Sale', 'Completed Sale', 'Cancelled')),
    unread_by_admin BOOLEAN NOT NULL DEFAULT TRUE,
    charges TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    aed_conversation JSONB NOT NULL DEFAULT '[]'::jsonb,
    client_agreed BOOLEAN NOT NULL DEFAULT FALSE,
    origin_token JSONB,
    payment_receipt_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    payment_receipt_file_name TEXT NOT NULL DEFAULT '',
    payment_receipt_url TEXT NOT NULL DEFAULT '',
    payment_confirmed_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
    scanner_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    scanner_file_name TEXT NOT NULL DEFAULT '',
    scanner_url TEXT NOT NULL DEFAULT '',
    scanner_embedded_address TEXT NOT NULL DEFAULT '',
    entered_wallet_address TEXT NOT NULL DEFAULT '',
    destination_token JSONB,
    admin_received_token_photo_name TEXT NOT NULL DEFAULT '',
    admin_received_token_photo_url TEXT NOT NULL DEFAULT '',
    office_intimated BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_file_name TEXT NOT NULL DEFAULT '',
    delivery_screenshot_url TEXT NOT NULL DEFAULT '',
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Sell Orders (Client SELL / Admin PURCHASE — AED & USDT)
CREATE TABLE IF NOT EXISTS public.sell_orders (
    id TEXT PRIMARY KEY, -- e.g. 'SELL-3001'
    client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    product_id TEXT NOT NULL REFERENCES public.products(id),
    type TEXT NOT NULL,
    slab_label TEXT NOT NULL,
    amount_foreign NUMERIC(16, 2) NOT NULL,
    rate NUMERIC(12, 2) NOT NULL,
    total_inr NUMERIC(18, 2) NOT NULL,
    settlement_mode TEXT NOT NULL DEFAULT 'Cash in India',
    city TEXT NOT NULL DEFAULT '',
    inr_token_details TEXT NOT NULL DEFAULT '',
    -- Client payout destination when settlement_mode = 'Bank / UPI Transfer'
    upi_details TEXT NOT NULL DEFAULT '',
    account_holder_name TEXT NOT NULL DEFAULT '',
    bank_account_number TEXT NOT NULL DEFAULT '',
    bank_ifsc TEXT NOT NULL DEFAULT '',
    bank_name TEXT NOT NULL DEFAULT '',
    bank_branch TEXT NOT NULL DEFAULT '',
    city_payout_note TEXT NOT NULL DEFAULT '',
    -- Bank payout handshake: admin sends the details back, client confirms them
    bank_details_sent_to_client BOOLEAN NOT NULL DEFAULT FALSE,
    bank_details_confirmed_by_client BOOLEAN NOT NULL DEFAULT FALSE,
    dxb_token_issued TEXT NOT NULL DEFAULT 'Pending Admin Reply',
    charges TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    aed_conversation JSONB NOT NULL DEFAULT '[]'::jsonb,
    unread_by_admin BOOLEAN NOT NULL DEFAULT TRUE,
    client_agreed BOOLEAN NOT NULL DEFAULT FALSE,
    origin_token JSONB,
    payment_receipt_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    payment_receipt_file_name TEXT NOT NULL DEFAULT '',
    payment_receipt_url TEXT NOT NULL DEFAULT '',
    payment_confirmed_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
    destination_token JSONB,
    admin_received_token_photo_name TEXT NOT NULL DEFAULT '',
    admin_received_token_photo_url TEXT NOT NULL DEFAULT '',
    office_intimated BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_file_name TEXT NOT NULL DEFAULT '',
    delivery_screenshot_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Pending Purchase' CHECK (status IN ('Pending Purchase', 'Completed Purchase', 'Cancelled')),
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Idempotent column additions (safe to re-run on an existing database).
-- CREATE TABLE IF NOT EXISTS above will not add new columns to a table that
-- already exists, so every column added after the first deploy is repeated here.
-- ---------------------------------------------------------------------------
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS upi_details TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS account_holder_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_account_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_ifsc TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_branch TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS city_payout_note TEXT NOT NULL DEFAULT '';
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_details_sent_to_client BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.sell_orders ADD COLUMN IF NOT EXISTS bank_details_confirmed_by_client BOOLEAN NOT NULL DEFAULT FALSE;

-- 12. Domestic Transfers
CREATE TABLE IF NOT EXISTS public.domestic_transfers (
    id TEXT PRIMARY KEY, -- e.g. 'DT-701'
    client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    from_city TEXT NOT NULL,
    to_city TEXT NOT NULL,
    amount_inr NUMERIC(18, 2) NOT NULL DEFAULT 0,
    weight_kg TEXT NOT NULL DEFAULT '',
    charges TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    conversation JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'Requested' CHECK (status IN ('Requested', 'Quoted', 'Agreed', 'Token Issued', 'Completed', 'Cancelled')),
    unread_by_admin BOOLEAN NOT NULL DEFAULT TRUE,
    unread_admin_count INTEGER NOT NULL DEFAULT 0,
    client_agreed BOOLEAN NOT NULL DEFAULT FALSE,
    origin_token JSONB,
    payment_receipt_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    payment_receipt_file_name TEXT NOT NULL DEFAULT '',
    payment_receipt_url TEXT NOT NULL DEFAULT '',
    payment_confirmed_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
    destination_token JSONB,
    delhi_office_intimated BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_uploaded BOOLEAN NOT NULL DEFAULT FALSE,
    delivery_screenshot_file_name TEXT NOT NULL DEFAULT '',
    delivery_screenshot_url TEXT NOT NULL DEFAULT '',
    admin_received_token_photo_name TEXT NOT NULL DEFAULT '',
    admin_received_token_photo_url TEXT NOT NULL DEFAULT '',
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Notice Flyers
CREATE TABLE IF NOT EXISTS public.notice_flyers (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    target_channel TEXT NOT NULL DEFAULT 'Both' CHECK (target_channel IN ('Both', 'Website', 'Mobile App')),
    target_section TEXT NOT NULL DEFAULT 'All Sections',
    placement TEXT NOT NULL DEFAULT 'Top Banner' CHECK (placement IN ('Top Banner', 'Bottom Banner')),
    message TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Chatbot Messages & Support Logs
CREATE TABLE IF NOT EXISTS public.chat_messages (
    id TEXT PRIMARY KEY,
    client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'Website',
    sender TEXT NOT NULL CHECK (sender IN ('user', 'bot', 'admin')),
    text TEXT NOT NULL,
    timestamp_label TEXT NOT NULL DEFAULT '',
    unread_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14b. Client Attendance & Activity Logs
CREATE TABLE IF NOT EXISTS public.attendance_logs (
    id TEXT PRIMARY KEY,
    client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    event TEXT NOT NULL,
    time_label TEXT NOT NULL DEFAULT '',
    unread_by_admin BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14d. FAQ Builder (shown to clients in English and Hindi)
CREATE TABLE IF NOT EXISTS public.faqs (
    id TEXT PRIMARY KEY,
    question_en TEXT NOT NULL DEFAULT '',
    answer_en TEXT NOT NULL DEFAULT '',
    question_hi TEXT NOT NULL DEFAULT '',
    answer_hi TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    sort_order INTEGER NOT NULL DEFAULT 1,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Indexes for Performance
CREATE INDEX IF NOT EXISTS idx_product_slabs_product ON public.product_slabs(product_id, side, sort_order);
CREATE INDEX IF NOT EXISTS idx_buy_orders_client ON public.buy_orders(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sell_orders_client ON public.sell_orders(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_domestic_transfers_client ON public.domestic_transfers(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_client ON public.chat_messages(client_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_attendance_logs_created ON public.attendance_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_faqs_order ON public.faqs(sort_order ASC, created_at ASC);
GRANT ALL PRIVILEGES ON public.faqs TO service_role;

-- 14c. Automatic Rate History (Main Base Rates Only, No Slab Rates)
CREATE TABLE IF NOT EXISTS public.rate_history (
    id TEXT PRIMARY KEY,
    recorded_at_label TEXT NOT NULL DEFAULT '',
    updated_product_id TEXT NOT NULL DEFAULT '',
    usdt_buy NUMERIC(12, 2),
    usdt_sell NUMERIC(12, 2),
    aed_buy NUMERIC(12, 2),
    aed_sell NUMERIC(12, 2),
    gbp_buy NUMERIC(12, 2),
    gbp_sell NUMERIC(12, 2),
    thb_buy NUMERIC(12, 2),
    thb_sell NUMERIC(12, 2),
    extra_rates JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_history_created ON public.rate_history(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tokens_status ON public.tokens(status, created_at ASC);

-- 14d. Client Profile & Security Change Logs
CREATE TABLE IF NOT EXISTS public.client_profile_logs (
    id TEXT PRIMARY KEY,
    client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL,
    changed_by TEXT NOT NULL DEFAULT 'Client',
    field_name TEXT NOT NULL,
    old_value TEXT NOT NULL DEFAULT '',
    new_value TEXT NOT NULL DEFAULT '',
    changed_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_profile_logs_client ON public.client_profile_logs(client_id, created_at DESC);

-- 14e. Activity Notifications (Bi-directional Client & Admin Alerts)
CREATE TABLE IF NOT EXISTS public.activity_notifications (
    id TEXT PRIMARY KEY,
    target_role TEXT NOT NULL CHECK (target_role IN ('client', 'admin')),
    client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
    client_name TEXT NOT NULL DEFAULT '',
    event_type TEXT NOT NULL DEFAULT 'info',
    category TEXT NOT NULL DEFAULT 'order',
    ref_id TEXT NOT NULL DEFAULT '',
    target_view TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    unread BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_label TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_notifications_target ON public.activity_notifications(target_role, client_id, created_at DESC);

-- Granted here as well as in the blanket grant below, because the live
-- database got this table from a migration that ran after that grant, so
-- service_role had no privileges on it and every bell notification fell
-- back to an in-process list that each restart emptied.
GRANT ALL PRIVILEGES ON public.activity_notifications TO service_role;

-- 17. Web Push subscriptions
--
-- One row per browser, on one device. The endpoint is the push service's
-- address for that browser, so it is the identity of a subscription and
-- therefore the primary key: re-subscribing the same browser overwrites its
-- row instead of adding a second, which would notify the device twice.
--
-- client_id cascades, so deleting a client takes their devices with them and
-- no orphaned row can be pushed to afterwards.
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('client', 'admin')),
    client_id UUID REFERENCES public.clients(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_target ON public.push_subscriptions(role, client_id);

-- Granted here as well as in the blanket grant below, for the same reason
-- activity_notifications is: this table arrives by a migration that runs
-- after that grant, so without this line service_role would have no
-- privileges on it and every subscription would fall back to an in-process
-- list that each restart empties.
GRANT ALL PRIVILEGES ON public.push_subscriptions TO service_role;

-- 16. Row Level Security & Service Role Permissions
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO service_role;

-- The three grants above only cover tables that exist when they run, so a
-- table added later by a migration has no privileges and the API answers
-- "permission denied for table ..." (42501). That is what happened to faqs.
-- These defaults cover anything created from here on.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ROUTINES TO service_role;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_slabs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_starred_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buy_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sell_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.domestic_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notice_flyers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_profile_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;

-- 17. Supabase Storage Bucket for Receipts, Scanners, Delivery Proofs & Token Photos
INSERT INTO storage.buckets (id, name, public)
VALUES ('sstw-uploads', 'sstw-uploads', TRUE)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Public Read sstw-uploads'
    ) THEN
        CREATE POLICY "Public Read sstw-uploads"
            ON storage.objects FOR SELECT
            USING (bucket_id = 'sstw-uploads');
    END IF;
END $$;

-- ============================================================================
-- 18. INITIAL SEED DATA
-- ============================================================================

INSERT INTO public.platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Default Admin: username = 'admin', password = 'Admin@123' (change after deploy!)
INSERT INTO public.admins (username, password_hash, full_name)
VALUES ('admin', crypt('Admin@123', gen_salt('bf')), 'S$TT Master Admin')
ON CONFLICT (username) DO NOTHING;

-- Products
INSERT INTO public.products (id, name, short_name, is_live, buy_enabled, sell_enabled, buy_suspended, sell_suspended, base_buy_rate, base_sell_rate, buy_robot_mode, sell_robot_mode, direct_sell_open, sell_note, disclaimer, sort_order) VALUES
    ('usdt', 'USDT', 'USDT', TRUE, TRUE, TRUE, FALSE, FALSE, 100.00, 98.80, TRUE, FALSE, FALSE, 'TO SELL YOUR PRODUCT TO US ON THE ABOVE RATES, PLEASE CONTACT YOUR UPLINE.', '', 1),
    ('aed', 'AED (DHIRAM)', 'AED (DHIRAM)', TRUE, TRUE, TRUE, FALSE, FALSE, 27.10, 26.70, TRUE, TRUE, TRUE, 'CROSS-BORDER DXB TO INDIA SETTLEMENT ACTIVE.', 'IF YOU WANT CASH IN INDIA PLEASE MENTION YOUR CITY AND IF YOUR CITY IS NOT IN OUR LIST THEN SORRY FROM US, PLEASE CONTACT HELPLINE FOR CASH PAYMENT IN YOUR CITY BEFORE MAKING ANY SELLING.', 2),
    ('london-thumka', 'GBP (POUNDS)', 'GBP (POUNDS)', TRUE, FALSE, FALSE, FALSE, FALSE, 126.00, 122.00, FALSE, FALSE, FALSE, '', 'ABOVE RATES OF GBP (POUNDS) ARE OF PHYSCIAL SELLING AND PURCHASE VALID FOR LONDON ONLY. YOU CAN SELL POUNDS TO US IN LONDON (U.K) AND GET CASH IN INDIA OR YOU CAN PAY US INR IN INDIA AND GET POUNDS THERE IN LONDON. FOR LOCATIONS OR ANY OTHER QUERY YOU CAN CONTACT US VIA CHAT', 3),
    ('thai-mango', 'THAI BAHT', 'THAI BAHT', TRUE, FALSE, FALSE, FALSE, FALSE, 3.15, 2.75, FALSE, FALSE, FALSE, '', 'ABOVE RATES OF THAI BAHT ARE OF PHYSCIAL SELLING AND PURCHASE VALID FOR THAILAND ONLY. YOU CAN SELL TO US IN THAILAND AND GET CASH IN INDIA OR YOU CAN PAY US INR IN INDIA AND GET THAI BAHT THERE IN THAILAND', 4)
ON CONFLICT (id) DO NOTHING;

-- Product Slabs
INSERT INTO public.product_slabs (id, product_id, side, label, min_qty, max_qty, range_text, offset_value, sort_order) VALUES
    ('s1', 'usdt', 'buy', 'SLAB 1', 50000, 999999999, '50,000 & ABOVE', 0.00, 1),
    ('s2', 'usdt', 'buy', 'SLAB 2', 25000, 49999, '25,000 – 49,999', 0.05, 2),
    ('s3', 'usdt', 'buy', 'SLAB 3', 15000, 24999, '15,000 – 24,999', 0.10, 3),
    ('s4', 'usdt', 'buy', 'SLAB 4', 10000, 14999, '10,000 – 14,999', 0.15, 4),
    ('s5', 'usdt', 'buy', 'SLAB 5', 5000, 9999, '5,000 – 9,999', 0.25, 5),
    ('s6', 'usdt', 'buy', 'SLAB 6', 2000, 4999, '2,000 – 4,999', 0.40, 6),
    ('s7', 'usdt', 'buy', 'SLAB 7', 1000, 1999, '1,000 – 1,999', 0.60, 7),
    ('s8', 'usdt', 'buy', 'SLAB 8', 500, 999, '500 – 999', 0.70, 8),
    ('ss1', 'usdt', 'sell', 'SLAB 1', 50000, 999999999, '50,000 & ABOVE', 0.00, 1),
    ('ss2', 'usdt', 'sell', 'SLAB 2', 10000, 49999, '10,000 – 49,999', -0.20, 2),
    ('a1', 'aed', 'buy', 'SLAB 1', 50000, 999999999, '50,000 AND ABOVE', 0.00, 1),
    ('a2', 'aed', 'buy', 'SLAB 2', 40000, 49999, '40,000 TO 49,999', 0.05, 2),
    ('a3', 'aed', 'buy', 'SLAB 3', 30000, 39999, '30,000 TO 39,999', 0.10, 3),
    ('a4', 'aed', 'buy', 'SLAB 4', 20000, 29999, '20,000 TO 29,999', 0.15, 4),
    ('a5', 'aed', 'buy', 'SLAB 5', 10000, 19999, '10,000 TO 19,999', 0.20, 5),
    ('a6', 'aed', 'buy', 'SLAB 6', 5000, 9999, '5,000 TO 9,999', 0.25, 6),
    ('a7', 'aed', 'buy', 'SLAB 7', 1, 4999, 'UNDER 5,000', 0.30, 7),
    ('as1', 'aed', 'sell', 'SLAB 1', 50000, 999999999, '50,000 ABOVE', 0.00, 1),
    ('as2', 'aed', 'sell', 'SLAB 2', 25000, 49999, '25,000 – 49,999', -0.02, 2),
    ('as3', 'aed', 'sell', 'SLAB 3', 10000, 25000, '10,000 – 25,000', -0.05, 3),
    ('as4', 'aed', 'sell', 'SLAB 4', 1, 9999, '9,999 AND LESS', -0.15, 4)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Point 23/24: when each transaction moved, not just that it did.
--
-- created_at has always been here; these record the three later moments the
-- admin needs for reconciliation. Nullable on purpose: rows that predate the
-- migration simply have no stamp for a step that happened before it existed,
-- which is honest, where a default would invent a time.
-- ---------------------------------------------------------------------------
ALTER TABLE public.buy_orders          ADD COLUMN IF NOT EXISTS moved_at TIMESTAMPTZ;
ALTER TABLE public.buy_orders          ADD COLUMN IF NOT EXISTS token_uploaded_at TIMESTAMPTZ;
ALTER TABLE public.buy_orders          ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE public.sell_orders         ADD COLUMN IF NOT EXISTS moved_at TIMESTAMPTZ;
ALTER TABLE public.sell_orders         ADD COLUMN IF NOT EXISTS token_uploaded_at TIMESTAMPTZ;
ALTER TABLE public.sell_orders         ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE public.domestic_transfers  ADD COLUMN IF NOT EXISTS moved_at TIMESTAMPTZ;
ALTER TABLE public.domestic_transfers  ADD COLUMN IF NOT EXISTS token_uploaded_at TIMESTAMPTZ;
ALTER TABLE public.domestic_transfers  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
