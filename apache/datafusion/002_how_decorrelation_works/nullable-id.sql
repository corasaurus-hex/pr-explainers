-- Separate example for DataFusion draft ae09b2e37, in a fresh session.
-- The FROM clause has no matches. All three SELECT statements should be empty.
-- The final statement reports the Arrow error recorded in nullable-id.txt.

SET datafusion.optimizer.enable_top_down_decorrelation = true;
SET datafusion.execution.target_partitions = 1;

CREATE TABLE roster AS
SELECT 1 AS id, 'Ada' AS name;

CREATE TABLE attempts AS
SELECT CAST(NULL AS BIGINT) AS sid,
       'Art' AS course, 70 AS grade;

-- Enabled. LATERAL returned zero rows.
SELECT s.name, e.course, e.grade
FROM roster s
JOIN attempts e ON e.sid = s.id
CROSS JOIN LATERAL (
  SELECT MIN(e2.grade) AS low
  FROM attempts e2
  WHERE e2.sid = s.id
) m
WHERE e.grade = m.low
ORDER BY s.name, e.course;

-- Disabled. The scalar form returned zero rows.
SET datafusion.optimizer.enable_top_down_decorrelation = false;
SELECT s.name, e.course, e.grade
FROM roster s
JOIN attempts e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM attempts e2
  WHERE e2.sid = s.id
)
ORDER BY s.name, e.course;

-- Enabled again. Compare the filters before and after push_down_filter.
SET datafusion.optimizer.enable_top_down_decorrelation = true;
EXPLAIN VERBOSE
SELECT s.name, e.course, e.grade
FROM roster s
JOIN attempts e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM attempts e2
  WHERE e2.sid = s.id
)
ORDER BY s.name, e.course;

-- Enabled. The scalar form reported an error on this revision.
SELECT s.name, e.course, e.grade
FROM roster s
JOIN attempts e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM attempts e2
  WHERE e2.sid = s.id
)
ORDER BY s.name, e.course;
