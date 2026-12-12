
-- BidMob Step 40.7
-- Central bid increment policy storage

CREATE TABLE IF NOT EXISTS bid_increment_policy_admins (
    user_id UUID PRIMARY KEY
        REFERENCES users(id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bid_increment_policy_versions (
    version INTEGER PRIMARY KEY
        CHECK (version > 0),

    effective_at TIMESTAMPTZ NOT NULL UNIQUE,

    tiers JSONB NOT NULL
        CHECK (jsonb_typeof(tiers) = 'array'),

    reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) BETWEEN 10 AND 500),

    created_by UUID REFERENCES users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bid_policy_effective
ON bid_increment_policy_versions(effective_at DESC);

-- Initial platform policy.
-- This does NOT enable the dynamic bidding feature flag.

INSERT INTO bid_increment_policy_versions (
    version,
    effective_at,
    tiers,
    reason,
    created_by
)
VALUES (
    1,
    NOW(),
    '[
        {"from": "0.00", "increment": "20.00"},
        {"from": "1000.00", "increment": "50.00"},
        {"from": "5000.00", "increment": "100.00"},
        {"from": "10000.00", "increment": "250.00"},
        {"from": "50000.00", "increment": "500.00"},
        {"from": "100000.00", "increment": "1000.00"}
    ]'::jsonb,
    'Initial BidMob platform increment policy',
    NULL
)
ON CONFLICT (version) DO NOTHING;
