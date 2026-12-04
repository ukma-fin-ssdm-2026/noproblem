-- Очікувані запрошення незареєстрованих користувачів (FR-007).

CREATE TABLE pending_invitations (
    email          TEXT NOT NULL,
    document_id    BIGINT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('editor', 'guest')),
    created_at     TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (email, document_id)
);

CREATE INDEX pending_invitations_email_idx
    ON pending_invitations (email, created_at);
