BEGIN;

CREATE TABLE board_heads (
    room text PRIMARY KEY,
    version integer NOT NULL CHECK (version >= 0),
    shapes jsonb NOT NULL CHECK (jsonb_typeof(shapes) = 'array')
);

CREATE TABLE board_versions (
    room text NOT NULL REFERENCES board_heads(room),
    version integer NOT NULL CHECK (version >= 0),
    shapes jsonb NOT NULL CHECK (jsonb_typeof(shapes) = 'array'),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (room, version)
);

COMMIT;
