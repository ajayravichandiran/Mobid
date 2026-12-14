--
-- PostgreSQL database dump
--

\restrict yXCba7bjQKyWywzHULCYkPj5hflOqE1TV8DjCJfxxXxTlO3yycAZfBERfW0cvZC

-- Dumped from database version 18.6
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: auction_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auction_results (
    auction_id uuid NOT NULL,
    winning_bid_id uuid,
    winner_id uuid,
    winning_amount numeric(12,2),
    closed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT valid_auction_result CHECK ((((winning_bid_id IS NULL) AND (winner_id IS NULL) AND (winning_amount IS NULL)) OR ((winning_bid_id IS NOT NULL) AND (winner_id IS NOT NULL) AND (winning_amount > (0)::numeric))))
);


--
-- Name: auction_watchlist; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auction_watchlist (
    user_id uuid NOT NULL,
    auction_id uuid NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: auctions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auctions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    starting_price numeric(12,2) NOT NULL,
    min_increment numeric(12,2) NOT NULL,
    current_bid numeric(12,2),
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone NOT NULL,
    status character varying(20) DEFAULT 'scheduled'::character varying,
    CONSTRAINT auctions_check CHECK ((end_at > start_at)),
    CONSTRAINT auctions_check1 CHECK (((current_bid IS NULL) OR (current_bid >= starting_price))),
    CONSTRAINT auctions_min_increment_check CHECK ((min_increment > (0)::numeric)),
    CONSTRAINT auctions_starting_price_check CHECK ((starting_price > (0)::numeric)),
    CONSTRAINT auctions_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'live'::character varying, 'ended'::character varying, 'cancelled'::character varying])::text[])))
);


--
-- Name: bid_increment_policy_admins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bid_increment_policy_admins (
    user_id uuid NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bid_increment_policy_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bid_increment_policy_versions (
    version integer NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    tiers jsonb NOT NULL,
    reason text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bid_increment_policy_versions_reason_check CHECK (((length(TRIM(BOTH FROM reason)) >= 10) AND (length(TRIM(BOTH FROM reason)) <= 500))),
    CONSTRAINT bid_increment_policy_versions_tiers_check CHECK ((jsonb_typeof(tiers) = 'array'::text)),
    CONSTRAINT bid_increment_policy_versions_version_check CHECK ((version > 0))
);


--
-- Name: bids; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bids (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auction_id uuid NOT NULL,
    bidder_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    request_id uuid,
    CONSTRAINT bids_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(80) NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    auction_id uuid NOT NULL,
    type character varying(20) NOT NULL,
    title character varying(120) NOT NULL,
    message text NOT NULL,
    event_key text NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    order_id uuid,
    CONSTRAINT notifications_type_check CHECK (((type)::text = ANY ((ARRAY['outbid'::character varying, 'won'::character varying, 'shipped'::character varying, 'delivered'::character varying, 'watch_ending'::character varying])::text[])))
);


--
-- Name: order_fulfillment_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_fulfillment_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    event_type character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_fulfillment_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['shipped'::character varying, 'delivered'::character varying])::text[])))
);


--
-- Name: order_shipments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_shipments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    carrier character varying(60) NOT NULL,
    tracking_number character varying(60) NOT NULL,
    shipped_at timestamp with time zone DEFAULT now() NOT NULL,
    delivered_at timestamp with time zone,
    CONSTRAINT order_shipments_carrier_check CHECK (((char_length(TRIM(BOTH FROM carrier)) >= 2) AND (char_length(TRIM(BOTH FROM carrier)) <= 60))),
    CONSTRAINT order_shipments_check CHECK (((delivered_at IS NULL) OR (delivered_at >= shipped_at))),
    CONSTRAINT order_shipments_tracking_number_check CHECK (((tracking_number)::text ~ '^[A-Z0-9-]{5,60}$'::text))
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auction_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    seller_id uuid NOT NULL,
    winning_amount numeric(12,2) NOT NULL,
    status character varying(30) DEFAULT 'awaiting_payment'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT orders_check CHECK ((buyer_id <> seller_id)),
    CONSTRAINT orders_status_check CHECK (((status)::text = ANY ((ARRAY['awaiting_payment'::character varying, 'paid'::character varying, 'shipped'::character varying, 'delivered'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT orders_winning_amount_check CHECK ((winning_amount > (0)::numeric))
);


--
-- Name: payment_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    request_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    currency character(3) DEFAULT 'INR'::bpchar NOT NULL,
    provider character varying(40),
    provider_order_id text,
    provider_payment_id text,
    status character varying(20) DEFAULT 'created'::character varying NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_attempts_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_attempts_currency_check CHECK ((currency = 'INR'::bpchar)),
    CONSTRAINT payment_attempts_status_check CHECK (((status)::text = ANY ((ARRAY['created'::character varying, 'pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT payment_provider_reference_consistency CHECK ((((provider_order_id IS NULL) AND (provider_payment_id IS NULL)) OR (provider IS NOT NULL))),
    CONSTRAINT payment_success_requires_verification CHECK ((((status)::text <> 'succeeded'::text) OR ((verified_at IS NOT NULL) AND (provider IS NOT NULL) AND (provider_payment_id IS NOT NULL))))
);


--
-- Name: payment_reconciliations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_reconciliations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payment_attempt_id uuid NOT NULL,
    provider_order_id text NOT NULL,
    provider_payment_id text NOT NULL,
    verification_source text DEFAULT 'razorpay_api'::text NOT NULL,
    verified_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payment_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_webhook_events (
    event_id text NOT NULL,
    event_type text NOT NULL,
    payment_attempt_id uuid NOT NULL,
    provider_payment_id text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: product_images; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    image_url text NOT NULL,
    sort_order integer DEFAULT 0
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seller_id uuid NOT NULL,
    category_id uuid NOT NULL,
    title character varying(150) NOT NULL,
    description text NOT NULL,
    condition character varying(30) NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT products_condition_check CHECK (((condition)::text = ANY ((ARRAY['New'::character varying, 'Used - Like New'::character varying, 'Used - Good'::character varying, 'Used - Fair'::character varying])::text[]))),
    CONSTRAINT products_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'published'::character varying, 'archived'::character varying])::text[])))
);


--
-- Name: seller_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.seller_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    seller_id uuid NOT NULL,
    rating smallint NOT NULL,
    comment text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT seller_reviews_check CHECK ((buyer_id <> seller_id)),
    CONSTRAINT seller_reviews_comment_check CHECK ((char_length(comment) <= 1000)),
    CONSTRAINT seller_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    email character varying(255) NOT NULL,
    password_hash text NOT NULL,
    phone character varying(20),
    role character varying(20) DEFAULT 'user'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT users_role_check CHECK (((role)::text = ANY ((ARRAY['user'::character varying, 'admin'::character varying])::text[])))
);


--
-- Name: auction_results auction_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_results
    ADD CONSTRAINT auction_results_pkey PRIMARY KEY (auction_id);


--
-- Name: auction_results auction_results_winning_bid_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_results
    ADD CONSTRAINT auction_results_winning_bid_id_key UNIQUE (winning_bid_id);


--
-- Name: auction_watchlist auction_watchlist_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_watchlist
    ADD CONSTRAINT auction_watchlist_pkey PRIMARY KEY (user_id, auction_id);


--
-- Name: auctions auctions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auctions
    ADD CONSTRAINT auctions_pkey PRIMARY KEY (id);


--
-- Name: bid_increment_policy_admins bid_increment_policy_admins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bid_increment_policy_admins
    ADD CONSTRAINT bid_increment_policy_admins_pkey PRIMARY KEY (user_id);


--
-- Name: bid_increment_policy_versions bid_increment_policy_versions_effective_at_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bid_increment_policy_versions
    ADD CONSTRAINT bid_increment_policy_versions_effective_at_key UNIQUE (effective_at);


--
-- Name: bid_increment_policy_versions bid_increment_policy_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bid_increment_policy_versions
    ADD CONSTRAINT bid_increment_policy_versions_pkey PRIMARY KEY (version);


--
-- Name: bids bids_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_pkey PRIMARY KEY (id);


--
-- Name: categories categories_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_name_key UNIQUE (name);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_event_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_event_key_key UNIQUE (event_key);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: order_fulfillment_events order_fulfillment_events_order_id_event_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_events
    ADD CONSTRAINT order_fulfillment_events_order_id_event_type_key UNIQUE (order_id, event_type);


--
-- Name: order_fulfillment_events order_fulfillment_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_events
    ADD CONSTRAINT order_fulfillment_events_pkey PRIMARY KEY (id);


--
-- Name: order_shipments order_shipments_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_shipments
    ADD CONSTRAINT order_shipments_order_id_key UNIQUE (order_id);


--
-- Name: order_shipments order_shipments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_shipments
    ADD CONSTRAINT order_shipments_pkey PRIMARY KEY (id);


--
-- Name: orders orders_auction_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_auction_id_key UNIQUE (auction_id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: payment_attempts payment_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_pkey PRIMARY KEY (id);


--
-- Name: payment_reconciliations payment_reconciliations_payment_attempt_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_reconciliations
    ADD CONSTRAINT payment_reconciliations_payment_attempt_id_key UNIQUE (payment_attempt_id);


--
-- Name: payment_reconciliations payment_reconciliations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_reconciliations
    ADD CONSTRAINT payment_reconciliations_pkey PRIMARY KEY (id);


--
-- Name: payment_reconciliations payment_reconciliations_provider_payment_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_reconciliations
    ADD CONSTRAINT payment_reconciliations_provider_payment_id_key UNIQUE (provider_payment_id);


--
-- Name: payment_webhook_events payment_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_pkey PRIMARY KEY (event_id);


--
-- Name: product_images product_images_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: seller_reviews seller_reviews_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_reviews
    ADD CONSTRAINT seller_reviews_order_id_key UNIQUE (order_id);


--
-- Name: seller_reviews seller_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_reviews
    ADD CONSTRAINT seller_reviews_pkey PRIMARY KEY (id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: idx_auctions_status_end; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auctions_status_end ON public.auctions USING btree (status, end_at);


--
-- Name: idx_bid_policy_effective; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bid_policy_effective ON public.bid_increment_policy_versions USING btree (effective_at DESC);


--
-- Name: idx_bids_auction_amount; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bids_auction_amount ON public.bids USING btree (auction_id, amount DESC);


--
-- Name: idx_bids_unique_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_bids_unique_request ON public.bids USING btree (bidder_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: idx_fulfillment_events_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fulfillment_events_order ON public.order_fulfillment_events USING btree (order_id, created_at DESC);


--
-- Name: idx_notifications_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_order ON public.notifications USING btree (order_id) WHERE (order_id IS NOT NULL);


--
-- Name: idx_notifications_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_user ON public.notifications USING btree (user_id, created_at DESC);


--
-- Name: idx_orders_buyer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_orders_buyer ON public.orders USING btree (buyer_id, created_at DESC);


--
-- Name: idx_orders_seller; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_orders_seller ON public.orders USING btree (seller_id, created_at DESC);


--
-- Name: idx_payment_buyer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_buyer ON public.payment_attempts USING btree (buyer_id, created_at DESC);


--
-- Name: idx_payment_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_order ON public.payment_attempts USING btree (order_id, created_at DESC);


--
-- Name: idx_payment_webhook_attempt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_webhook_attempt ON public.payment_webhook_events USING btree (payment_attempt_id);


--
-- Name: idx_products_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_products_category ON public.products USING btree (category_id);


--
-- Name: idx_seller_reviews_seller; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_seller_reviews_seller ON public.seller_reviews USING btree (seller_id, created_at DESC);


--
-- Name: idx_watchlist_auction; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_auction ON public.auction_watchlist USING btree (auction_id);


--
-- Name: ux_payment_one_open_attempt; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payment_one_open_attempt ON public.payment_attempts USING btree (order_id) WHERE ((status)::text = ANY ((ARRAY['created'::character varying, 'pending'::character varying])::text[]));


--
-- Name: ux_payment_one_success; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payment_one_success ON public.payment_attempts USING btree (order_id) WHERE ((status)::text = 'succeeded'::text);


--
-- Name: ux_payment_provider_order; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payment_provider_order ON public.payment_attempts USING btree (provider, provider_order_id) WHERE (provider_order_id IS NOT NULL);


--
-- Name: ux_payment_provider_payment; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payment_provider_payment ON public.payment_attempts USING btree (provider, provider_payment_id) WHERE (provider_payment_id IS NOT NULL);


--
-- Name: ux_payment_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payment_request ON public.payment_attempts USING btree (buyer_id, request_id);


--
-- Name: auction_results auction_results_auction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_results
    ADD CONSTRAINT auction_results_auction_id_fkey FOREIGN KEY (auction_id) REFERENCES public.auctions(id);


--
-- Name: auction_results auction_results_winner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_results
    ADD CONSTRAINT auction_results_winner_id_fkey FOREIGN KEY (winner_id) REFERENCES public.users(id);


--
-- Name: auction_results auction_results_winning_bid_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_results
    ADD CONSTRAINT auction_results_winning_bid_id_fkey FOREIGN KEY (winning_bid_id) REFERENCES public.bids(id);


--
-- Name: auction_watchlist auction_watchlist_auction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_watchlist
    ADD CONSTRAINT auction_watchlist_auction_id_fkey FOREIGN KEY (auction_id) REFERENCES public.auctions(id) ON DELETE CASCADE;


--
-- Name: auction_watchlist auction_watchlist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auction_watchlist
    ADD CONSTRAINT auction_watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: auctions auctions_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auctions
    ADD CONSTRAINT auctions_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id);


--
-- Name: bid_increment_policy_admins bid_increment_policy_admins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bid_increment_policy_admins
    ADD CONSTRAINT bid_increment_policy_admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: bid_increment_policy_versions bid_increment_policy_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bid_increment_policy_versions
    ADD CONSTRAINT bid_increment_policy_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: bids bids_auction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_auction_id_fkey FOREIGN KEY (auction_id) REFERENCES public.auctions(id);


--
-- Name: bids bids_bidder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_bidder_id_fkey FOREIGN KEY (bidder_id) REFERENCES public.users(id);


--
-- Name: notifications notifications_auction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_auction_id_fkey FOREIGN KEY (auction_id) REFERENCES public.auctions(id);


--
-- Name: notifications notifications_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: order_fulfillment_events order_fulfillment_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_events
    ADD CONSTRAINT order_fulfillment_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: order_fulfillment_events order_fulfillment_events_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_fulfillment_events
    ADD CONSTRAINT order_fulfillment_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: order_shipments order_shipments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_shipments
    ADD CONSTRAINT order_shipments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: orders orders_auction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_auction_id_fkey FOREIGN KEY (auction_id) REFERENCES public.auctions(id);


--
-- Name: orders orders_buyer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_buyer_id_fkey FOREIGN KEY (buyer_id) REFERENCES public.users(id);


--
-- Name: orders orders_seller_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.users(id);


--
-- Name: payment_attempts payment_attempts_buyer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_buyer_id_fkey FOREIGN KEY (buyer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: payment_attempts payment_attempts_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: payment_reconciliations payment_reconciliations_payment_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_reconciliations
    ADD CONSTRAINT payment_reconciliations_payment_attempt_id_fkey FOREIGN KEY (payment_attempt_id) REFERENCES public.payment_attempts(id);


--
-- Name: payment_webhook_events payment_webhook_events_payment_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_webhook_events
    ADD CONSTRAINT payment_webhook_events_payment_attempt_id_fkey FOREIGN KEY (payment_attempt_id) REFERENCES public.payment_attempts(id);


--
-- Name: product_images product_images_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);


--
-- Name: products products_seller_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.users(id);


--
-- Name: seller_reviews seller_reviews_buyer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_reviews
    ADD CONSTRAINT seller_reviews_buyer_id_fkey FOREIGN KEY (buyer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: seller_reviews seller_reviews_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_reviews
    ADD CONSTRAINT seller_reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;


--
-- Name: seller_reviews seller_reviews_seller_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.seller_reviews
    ADD CONSTRAINT seller_reviews_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--

\unrestrict yXCba7bjQKyWywzHULCYkPj5hflOqE1TV8DjCJfxxXxTlO3yycAZfBERfW0cvZC

