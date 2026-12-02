-- 036_rich_employee_hr_profiles.sql
-- Expand `employee_profiles` with comprehensive Vietnamese HR metadata while preserving
-- strict 3NF separation between HR identity (`employee_profiles`) and IAM credentials (`employees`).
-- Sensitive PII (`national_id`, `address`, emergency contacts, `hr_notes`) is masked/redacted
-- from separated ADMIN sessions at the application service boundary.

ALTER TABLE employee_profiles
    ADD COLUMN phone VARCHAR(20) NULL AFTER full_name,
    ADD COLUMN email VARCHAR(120) NULL AFTER phone,
    ADD COLUMN national_id VARCHAR(20) NULL AFTER email,
    ADD COLUMN date_of_birth DATE NULL AFTER national_id,
    ADD COLUMN gender VARCHAR(10) NULL AFTER date_of_birth,
    ADD COLUMN job_title VARCHAR(80) NULL AFTER gender,
    ADD COLUMN recommended_role VARCHAR(20) NOT NULL DEFAULT 'STAFF' AFTER job_title,
    ADD COLUMN employment_type VARCHAR(20) NOT NULL DEFAULT 'FULL_TIME' AFTER recommended_role,
    ADD COLUMN primary_shift VARCHAR(20) NOT NULL DEFAULT 'ROTATING' AFTER employment_type,
    ADD COLUMN hire_date DATE NULL AFTER primary_shift,
    ADD COLUMN address VARCHAR(255) NULL AFTER hire_date,
    ADD COLUMN emergency_contact_name VARCHAR(100) NULL AFTER address,
    ADD COLUMN emergency_contact_phone VARCHAR(20) NULL AFTER emergency_contact_name,
    ADD COLUMN hr_notes VARCHAR(500) NULL AFTER emergency_contact_phone,
    ADD CONSTRAINT chk_employee_profiles_gender
        CHECK (gender IS NULL OR gender IN ('MALE', 'FEMALE', 'OTHER')),
    ADD CONSTRAINT chk_employee_profiles_rec_role
        CHECK (recommended_role IN ('STAFF', 'KITCHEN', 'INVENTORY', 'MANAGER', 'DIRECTOR', 'ADMIN')),
    ADD CONSTRAINT chk_employee_profiles_emp_type
        CHECK (employment_type IN ('FULL_TIME', 'PART_TIME', 'PROBATION')),
    ADD CONSTRAINT chk_employee_profiles_shift
        CHECK (primary_shift IN ('MORNING', 'AFTERNOON', 'NIGHT', 'ROTATING'));
