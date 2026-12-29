-- CORE schema for MariaDB 10.11+.

CREATE DATABASE coredb CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin;
USE coredb;

CREATE TABLE storage_locks (
    name VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY
) ENGINE=InnoDB;

INSERT INTO storage_locks (name) VALUES
    ('archive-weekly'), ('archive-monthly'), ('archive-aging'),
    ('published-weekly'), ('published-monthly'), ('published-aging'),
    ('assignments'), ('department-mappings'), ('ir-analytics');

CREATE TABLE archived_reports (
    report_type VARCHAR(7) NOT NULL CHECK (report_type IN ('weekly', 'monthly', 'aging')),
    report_id VARCHAR(300) NOT NULL CHECK (report_id <> ''),
    period LONGTEXT NOT NULL,
    title LONGTEXT NOT NULL,
    saved_at DATETIME(6) NOT NULL,
    source_order INT NOT NULL CHECK (source_order > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT'),
    PRIMARY KEY (report_type, report_id),
    UNIQUE KEY archived_reports_order_idx (report_type, source_order),
    KEY archived_reports_saved_at_idx (report_type, saved_at DESC)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE published_reports (
    report_type VARCHAR(7) NOT NULL CHECK (report_type IN ('weekly', 'monthly', 'aging')),
    report_id VARCHAR(300) NOT NULL CHECK (report_id <> ''),
    period LONGTEXT NOT NULL,
    title LONGTEXT NOT NULL,
    saved_at DATETIME(6) NOT NULL,
    server_saved_at DATETIME(6),
    source_order INT NOT NULL CHECK (source_order > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT'),
    PRIMARY KEY (report_type, report_id),
    UNIQUE KEY published_reports_order_idx (report_type, source_order),
    KEY published_reports_period_idx (report_type, period(191))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

-- Cascade delete published report when archived report is removed
DELIMITER $$
CREATE TRIGGER trg_cascade_delete_published_reports
AFTER DELETE ON archived_reports
FOR EACH ROW
BEGIN
    DELETE FROM published_reports
    WHERE report_type = OLD.report_type AND report_id = OLD.report_id;
END$$
DELIMITER ;

CREATE TABLE incident_assignments (
    request_id VARCHAR(300) PRIMARY KEY CHECK (request_id <> ''),
    department LONGTEXT NOT NULL,
    responsible_or_dependency LONGTEXT NOT NULL,
    recent_update LONGTEXT,
    updated_at DATETIME(6) NOT NULL,
    updated_by LONGTEXT NOT NULL,
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT')
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE department_mappings (
    department VARCHAR(300) PRIMARY KEY,
    allowed_teams JSON NOT NULL CHECK (JSON_TYPE(allowed_teams) = 'ARRAY'),
    is_override BOOLEAN NOT NULL CHECK (is_override IN (0, 1))
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE ir_analytics_state (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton = TRUE),
    server_saved_at DATETIME(6),
    metadata JSON NOT NULL CHECK (JSON_TYPE(metadata) = 'OBJECT')
) ENGINE=InnoDB;

CREATE TABLE ir_import_batches (
    batch_id VARCHAR(300) PRIMARY KEY CHECK (batch_id <> ''),
    imported_at DATETIME(6) NOT NULL,
    source_order INT NOT NULL UNIQUE CHECK (source_order > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT')
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE ir_tickets (
    row_key VARCHAR(512) PRIMARY KEY CHECK (row_key <> ''),
    batch_id VARCHAR(300) NOT NULL,
    ir_id LONGTEXT NOT NULL,
    ticket_id LONGTEXT NOT NULL,
    status_category LONGTEXT NOT NULL,
    source_order INT NOT NULL UNIQUE CHECK (source_order > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT'),
    KEY ir_tickets_batch_idx (batch_id),
    KEY ir_tickets_ir_id_idx (ir_id(191)),
    KEY ir_tickets_ticket_id_idx (ticket_id(191)),
    CONSTRAINT ir_tickets_batch_fk FOREIGN KEY (batch_id) REFERENCES ir_import_batches (batch_id)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE sr_reports (
    report_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    imported_at DATETIME(6) NOT NULL,
    published_at DATETIME(6),
    record_count INT UNSIGNED NOT NULL CHECK (record_count > 0),
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'ARRAY'),
    KEY sr_reports_published_idx (published_at, imported_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;

CREATE TABLE accounts (
    account_id VARCHAR(64) PRIMARY KEY,
    username VARCHAR(64) NOT NULL UNIQUE CHECK (username REGEXP BINARY '^[a-z0-9._-]{3,64}$' AND username NOT REGEXP '[[:cntrl:]]'),
    display_name LONGTEXT NOT NULL,
    role VARCHAR(11) NOT NULL CHECK (role IN ('admin', 'super-admin')),
    super_admin_slot TINYINT AS (CASE WHEN role = 'super-admin' THEN 1 END) PERSISTENT,
    UNIQUE KEY accounts_super_admin_idx (super_admin_slot)
) ENGINE=InnoDB;

CREATE TABLE account_credentials (
    account_id VARCHAR(64) PRIMARY KEY,
    password_salt CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK (password_salt REGEXP BINARY '^[0-9a-f]{32}$'),
    password_hash CHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK (password_hash REGEXP BINARY '^[0-9a-f]{128}$'),
    session_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL CHECK (session_key REGEXP BINARY '^[0-9a-f]{64}$'),
    failed_sign_in_attempts INT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT account_credentials_account_fk FOREIGN KEY (account_id) REFERENCES accounts (account_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_events (
    event_id VARCHAR(300) PRIMARY KEY,
    occurred_at DATETIME(6) NOT NULL,
    action VARCHAR(100) NOT NULL,
    outcome VARCHAR(7) NOT NULL CHECK (outcome IN ('success', 'failure')),
    actor_username VARCHAR(64),
    target_type VARCHAR(100) NOT NULL,
    target_id LONGTEXT,
    source_order BIGINT UNSIGNED NOT NULL AUTO_INCREMENT UNIQUE,
    payload JSON NOT NULL CHECK (JSON_TYPE(payload) = 'OBJECT'),
    KEY audit_events_recent_idx (occurred_at DESC, source_order DESC)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC;
