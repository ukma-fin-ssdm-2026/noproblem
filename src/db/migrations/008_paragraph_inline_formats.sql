-- FR-033: store inline marks separately from the paragraph's plain text.
ALTER TABLE paragraphs
    ADD COLUMN inline_formats JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(inline_formats) = 'array');
