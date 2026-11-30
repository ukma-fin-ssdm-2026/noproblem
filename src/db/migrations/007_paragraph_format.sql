-- Міграція 007: тип абзацу для блокового форматування (ADR-004).
-- content лишається plain text і не включає службові символи формату.

ALTER TABLE paragraphs
    ADD COLUMN format_type TEXT NOT NULL DEFAULT 'normal'
    CHECK (format_type IN ('normal', 'h1', 'bullet', 'ordered', 'quote'));
