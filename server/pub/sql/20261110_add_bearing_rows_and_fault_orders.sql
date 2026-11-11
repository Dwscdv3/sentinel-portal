DELIMITER $$

DROP PROCEDURE IF EXISTS sp_20261110_add_bearing_rows_and_fault_orders $$

CREATE PROCEDURE sp_20261110_add_bearing_rows_and_fault_orders()
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bearing_model'
          AND COLUMN_NAME = 'rows'
    ) THEN
        ALTER TABLE bearing_model
            ADD COLUMN `rows` INT NOT NULL DEFAULT 1 COMMENT '列数'
            AFTER bearing_type;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bearing_model'
          AND COLUMN_NAME = 'bpfo'
    ) THEN
        ALTER TABLE bearing_model
            ADD COLUMN bpfo DOUBLE NOT NULL DEFAULT 0 COMMENT '外圈故障特征阶次(BPFO)'
            AFTER contact_angle_deg;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bearing_model'
          AND COLUMN_NAME = 'bpfi'
    ) THEN
        ALTER TABLE bearing_model
            ADD COLUMN bpfi DOUBLE NOT NULL DEFAULT 0 COMMENT '内圈故障特征阶次(BPFI)'
            AFTER bpfo;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bearing_model'
          AND COLUMN_NAME = 'bsf'
    ) THEN
        ALTER TABLE bearing_model
            ADD COLUMN bsf DOUBLE NOT NULL DEFAULT 0 COMMENT '滚动体故障特征阶次(BSF)'
            AFTER bpfi;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'bearing_model'
          AND COLUMN_NAME = 'ftf'
    ) THEN
        ALTER TABLE bearing_model
            ADD COLUMN ftf DOUBLE NOT NULL DEFAULT 0 COMMENT '保持架故障特征阶次(FTF)'
            AFTER bsf;
    END IF;

    UPDATE bearing_model
    SET `rows` = 2
    WHERE bearing_type IN ('SELF_ALIGNING_BALL', 'SPHERICAL_ROLLER')
       OR model = '52206';

    UPDATE bearing_model
    SET
        bpfo = ROUND(
            (rolling_element_count / (2.0 * GREATEST(`rows`, 1)))
            * (1.0 - (rolling_element_diameter_mm / pitch_diameter_mm) * COS(RADIANS(contact_angle_deg))),
            4
        ),
        bpfi = ROUND(
            (rolling_element_count / (2.0 * GREATEST(`rows`, 1)))
            * (1.0 + (rolling_element_diameter_mm / pitch_diameter_mm) * COS(RADIANS(contact_angle_deg))),
            4
        ),
        bsf = ROUND(
            (pitch_diameter_mm / (2.0 * rolling_element_diameter_mm))
            * (1.0 - POW((rolling_element_diameter_mm / pitch_diameter_mm) * COS(RADIANS(contact_angle_deg)), 2)),
            4
        ),
        ftf = ROUND(
            0.5 * (1.0 - (rolling_element_diameter_mm / pitch_diameter_mm) * COS(RADIANS(contact_angle_deg))),
            4
        );
END $$

CALL sp_20261110_add_bearing_rows_and_fault_orders() $$
DROP PROCEDURE sp_20261110_add_bearing_rows_and_fault_orders $$

DELIMITER ;
