-- Additive upgrade for an existing CORE MariaDB database.
USE coredb;

ALTER TABLE account_credentials
    ADD COLUMN IF NOT EXISTS failed_sign_in_attempts INT UNSIGNED NOT NULL DEFAULT 0;

INSERT INTO storage_locks (name) VALUES
    ('archive-weekly'), ('archive-monthly'), ('archive-aging'),
    ('published-weekly'), ('published-monthly'), ('published-aging'),
    ('assignments'), ('department-mappings'), ('ir-analytics')
ON DUPLICATE KEY UPDATE name = VALUES(name);

CREATE TABLE IF NOT EXISTS sr_reports (
    report_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    imported_at DATETIME(6) NOT NULL,
    published_at DATETIME(6),
    record_count INT UNSIGNED NOT NULL CHECK (record_count > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'ARRAY'),
    KEY sr_reports_published_idx (published_at, imported_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;
