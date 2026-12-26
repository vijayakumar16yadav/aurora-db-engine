-- Run ONE statement at a time in the workbench.
-- 1. Inspect the plan, then run the same SELECT twice, toggling Force scan.
EXPLAIN SELECT * FROM parts WHERE id = 8;
SELECT * FROM parts WHERE id = 8;
SELECT name, stock FROM parts WHERE stock < 10 ORDER BY stock ASC;
SELECT name, order_id, quantity FROM parts JOIN orders USING (id) ORDER BY order_id;

-- 2. Roll back an edit.
BEGIN;
UPDATE parts SET stock = 9 WHERE id = 8;
SELECT * FROM parts WHERE id = 8;
ROLLBACK;

-- 3. Make a new table with your own records.
CREATE TABLE sensors (id INT PRIMARY KEY, name TEXT, reading INT);
INSERT INTO sensors VALUES (1, 'Room A', 23), (2, 'Room B', 28);
SELECT * FROM sensors WHERE reading >= 25;
BEGIN;
DELETE FROM sensors WHERE id = 2;
ROLLBACK;
SELECT COUNT(*) FROM sensors;

-- 4. Turn the committed catalog into a checkpoint.
CHECKPOINT;
