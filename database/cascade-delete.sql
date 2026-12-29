USE coredb;
-- Step 1: Clean up any existing orphaned records from published_reports
DELETE FROM published_reports
WHERE (report_type, report_id) NOT IN (
        SELECT report_type,
            report_id
        FROM archived_reports
    );
-- Step 2: Create AFTER DELETE trigger on archived_reports
DROP TRIGGER IF EXISTS trg_cascade_delete_published_reports;
DELIMITER $$ CREATE TRIGGER trg_cascade_delete_published_reports
AFTER DELETE ON archived_reports FOR EACH ROW BEGIN
DELETE FROM published_reports
WHERE report_type = OLD.report_type
    AND report_id = OLD.report_id;
END $$ DELIMITER;