-- DataFusion draft ae09b2e37 · How a subquery becomes a join
-- Run once in a fresh session. The last query intentionally raises an error.

SET datafusion.optimizer.enable_top_down_decorrelation = true;
SET datafusion.execution.target_partitions = 1;

CREATE TABLE students AS
SELECT * FROM (VALUES
  (1, 'Ada'), (2, 'Ben'), (3, 'Cy')
) AS t(id, name);

CREATE TABLE exams AS
SELECT * FROM (VALUES
  (1, 'Art', 70), (1, 'Bio', 70),
  (1, 'CS', 90),  (2, 'Art', 80)
) AS t(sid, course, grade);

-- 1. Who took an exam?
SELECT s.name
FROM students s
WHERE EXISTS (
  SELECT 1 FROM exams e
  WHERE e.sid = s.id
)
ORDER BY s.name;

-- 2. Does anyone have an exam?
SELECT s.name
FROM students s
WHERE EXISTS (SELECT 1 FROM exams e)
ORDER BY s.name;

-- 3. Keep each student with a match
SELECT s.name FROM students s
LEFT SEMI JOIN exams e ON e.sid = s.id
ORDER BY s.name;

-- 4. Return all student and exam pairs
SELECT s.name, e.course
FROM students s
JOIN exams e ON e.sid = s.id
ORDER BY s.name, e.course;

-- 5. Report a flag for each student
SELECT s.name, EXISTS (
  SELECT 1 FROM exams e
  WHERE e.sid = s.id
) AS sat
FROM students s
ORDER BY s.name;

-- 6. Keep students with no match
SELECT s.name
FROM students s
WHERE NOT EXISTS (
  SELECT 1 FROM exams e
  WHERE e.sid = s.id
)
ORDER BY s.name;

-- 7. Ask for courses using LATERAL
SELECT s.name, x.course
FROM students s
CROSS JOIN LATERAL (
  SELECT e.course FROM exams e
  WHERE e.sid = s.id
) x
ORDER BY s.name, x.course;

-- 8. Pair students and exams, then apply the original test
SELECT s.name, e.course
FROM students s CROSS JOIN exams e
WHERE e.sid = s.id
ORDER BY s.name, e.course;

-- 9. Keep a student’s own exams above 70
SELECT s.name, x.sid, x.course, x.grade
FROM students s
CROSS JOIN LATERAL (
  SELECT e.sid, e.course, e.grade
  FROM exams e
  WHERE e.sid = s.id AND e.grade > 70
) x
ORDER BY s.name, x.sid, x.course;

-- 10. Filter exams by grade before matching IDs
SELECT s.name, x.sid, x.course, x.grade
FROM students s
JOIN (
  SELECT sid, course, grade FROM exams
  WHERE grade > 70
) x ON x.sid = s.id
ORDER BY s.name, x.sid, x.course;

-- 11. Keep a student’s own exams or any exam above 70
SELECT s.name, x.sid, x.course, x.grade
FROM students s
CROSS JOIN LATERAL (
  SELECT e.sid, e.course, e.grade
  FROM exams e
  WHERE e.sid = s.id OR e.grade > 70
) x
ORDER BY s.name, x.sid, x.course;

-- 12. Apply the whole OR when the two rows meet
SELECT s.name, e.sid, e.course, e.grade
FROM students s
JOIN exams e
  ON e.sid = s.id OR e.grade > 70
ORDER BY s.name, e.sid, e.course;

-- 13. Counterexample. An early grade filter loses two matches
SELECT s.name, x.sid, x.course, x.grade
FROM students s
JOIN (
  SELECT sid, course, grade FROM exams
  WHERE grade > 70
) x ON x.sid = s.id OR x.grade > 70
ORDER BY s.name, x.sid, x.course;

-- 14. Find tied minima with a scalar in WHERE
SELECT s.name, e.course, e.grade
FROM students s
JOIN exams e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM exams e2
  WHERE e2.sid = s.id
)
ORDER BY s.name, e.course;

-- 15. Show every candidate and its own minimum
SELECT s.name, e.course, e.grade,
       (SELECT MIN(e2.grade) FROM exams e2
        WHERE e2.sid = s.id) AS low
FROM students s JOIN exams e ON e.sid = s.id
ORDER BY s.name, e.course;

-- 16. Counterexample. A global minimum loses Ben
SELECT s.name, e.course, e.grade
FROM students s JOIN exams e ON e.sid = s.id
WHERE e.grade = (SELECT MIN(grade) FROM exams)
ORDER BY s.name, e.course;

-- 17. Filter grades before computing the minimum
SELECT s.name, e.course, e.grade
FROM students s
JOIN exams e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM exams e2
  WHERE e2.sid = s.id AND e2.grade > 70
)
ORDER BY s.name, e.course;

-- 18. Changed question. Test the grade after taking the minimum
SELECT s.name, e.course, e.grade
FROM students s
JOIN exams e ON e.sid = s.id
WHERE e.grade = (
  SELECT MIN(e2.grade)
  FROM exams e2
  WHERE e2.sid = s.id
) AND e.grade > 70
ORDER BY s.name, e.course;

-- 19. Step 1. Find tied minima with a LATERAL input
SELECT s.name, e.course, e.grade
FROM students s
JOIN exams e ON e.sid = s.id
CROSS JOIN LATERAL (
  SELECT MIN(e2.grade) AS low
  FROM exams e2
  WHERE e2.sid = s.id
) m
WHERE e.grade = m.low
ORDER BY s.name, e.course;

-- 20. Step 2. Restrict the dependent calculation to distinct IDs
WITH l AS (
  SELECT s.id, s.name, e.course, e.grade
  FROM students s
  JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id FROM l
), answers AS (
  SELECT d.id, m.low
  FROM d
  CROSS JOIN LATERAL (
    SELECT MIN(e2.grade) AS low
    FROM exams e2
    WHERE e2.sid = d.id
  ) m
)
SELECT l.name, l.course, l.grade
FROM l JOIN answers a ON a.id = l.id
WHERE l.grade = a.low
ORDER BY l.name, l.course;

-- 21. Step 3. Move the grouping above the smaller dependent join
WITH l AS (
  SELECT s.id, s.name, e.course, e.grade
  FROM students s
  JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id FROM l
), answers AS (
  SELECT d.id, MIN(x.grade) AS low
  FROM d
  CROSS JOIN LATERAL (
    SELECT e2.grade FROM exams e2
    WHERE e2.sid = d.id
  ) x
  GROUP BY d.id
)
SELECT l.name, l.course, l.grade
FROM l JOIN answers a ON a.id = l.id
WHERE l.grade = a.low
ORDER BY l.name, l.course;

-- 22. Step 4. Pair the IDs with exams before the filter
WITH l AS (
  SELECT s.id, s.name, e.course, e.grade
  FROM students s
  JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id FROM l
), answers AS (
  SELECT d.id, MIN(e2.grade) AS low
  FROM d CROSS JOIN exams e2
  WHERE e2.sid = d.id
  GROUP BY d.id
)
SELECT l.name, l.course, l.grade
FROM l JOIN answers a ON a.id = l.id
WHERE l.grade = a.low
ORDER BY l.name, l.course;

-- 23. Step 5. Use two ordinary joins
WITH l AS (
  SELECT s.id, s.name, e.course, e.grade
  FROM students s
  JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id FROM l
), answers AS (
  SELECT d.id, MIN(e2.grade) AS low
  FROM d JOIN exams e2 ON e2.sid = d.id
  GROUP BY d.id
)
SELECT l.name, l.course, l.grade
FROM l JOIN answers a ON a.id = l.id
WHERE l.grade = a.low
ORDER BY l.name, l.course;

-- 24. Step 6. Group exams directly
WITH lows AS (
  SELECT sid, MIN(grade) AS low
  FROM exams
  GROUP BY sid
)
SELECT s.name, e.course, e.grade
FROM students s
JOIN exams e ON e.sid = s.id
JOIN lows m ON m.sid = s.id
WHERE e.grade = m.low
ORDER BY s.name, e.course;

-- 25. Return all six pairs of exams and courses graded 70
SELECT e.course, x.course AS tied_course
FROM students s
JOIN exams e ON e.sid = s.id
CROSS JOIN LATERAL (
  SELECT e2.course FROM exams e2
  WHERE e2.sid = s.id AND e2.grade = 70
) x
ORDER BY e.course, x.course;

-- 26. Keep distinct student IDs in the inner join
WITH l AS (
  SELECT s.id, e.course
  FROM students s JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id FROM l
), answers AS (
  SELECT d.id, e2.course
  FROM d JOIN exams e2 ON e2.sid = d.id
  WHERE e2.grade = 70
)
SELECT l.course, a.course AS tied_course
FROM l JOIN answers a ON l.id = a.id
ORDER BY l.course, a.course;

-- 27. Counterexample. Repeating IDs produces eighteen pairs
WITH l AS (
  SELECT s.id, e.course
  FROM students s JOIN exams e ON e.sid = s.id
), d AS (
  SELECT id FROM l
), answers AS (
  SELECT d.id, e2.course
  FROM d JOIN exams e2 ON e2.sid = d.id
  WHERE e2.grade = 70
)
SELECT l.course, a.course AS tied_course
FROM l JOIN answers a ON l.id = a.id
ORDER BY l.course, a.course;

-- 28. Count exams even for a student with none
SELECT s.name,
       (SELECT COUNT(*) FROM exams e
        WHERE e.sid = s.id) AS n
FROM students s
ORDER BY s.name;

-- 29. Attach counts and fill only the missing groups with zero
WITH counts AS (
  SELECT sid, COUNT(*) AS n
  FROM exams GROUP BY sid
)
SELECT s.name, COALESCE(c.n, 0) AS n
FROM students s
LEFT JOIN counts c ON c.sid = s.id
ORDER BY s.name;

-- 30. Compare three counts after adding an ungraded exam
WITH marks AS (
  SELECT sid, grade, 1 AS present FROM exams
  UNION ALL SELECT 2, NULL, 1
)
SELECT s.name, COUNT(*) AS rows_after_join,
       COUNT(m.grade) AS scored,
       COUNT(m.present) AS attempts
FROM students s
LEFT JOIN marks m ON m.sid = s.id
GROUP BY s.id, s.name
ORDER BY s.name;

-- 31. Remove the zero count with HAVING
SELECT s.name, (SELECT COUNT(*) FROM exams e
                WHERE e.sid = s.id
                HAVING COUNT(*) > 0) AS n
FROM students s
ORDER BY s.name;

-- 32. Test grades inside the left join
SELECT s.name, e.course
FROM students s
LEFT JOIN exams e
  ON e.sid = s.id AND e.grade > 70
ORDER BY s.name, e.course;

-- 33. Changed question. Test grades after the left join
SELECT s.name, e.course
FROM students s
LEFT JOIN exams e ON e.sid = s.id
WHERE e.grade > 70
ORDER BY s.name, e.course;

-- 34. Count exams for a request with a null ID
WITH d AS (
  SELECT * FROM (VALUES (1), (NULL)) AS r(id)
), more_exams AS (
  SELECT sid FROM exams UNION ALL SELECT NULL
)
SELECT d.id, (SELECT COUNT(*) FROM more_exams m
              WHERE m.sid = d.id) AS n
FROM d ORDER BY d.id NULLS LAST;

-- 35. Match stored request IDs using null-safe identity
WITH requests AS (
  SELECT * FROM (VALUES (1), (NULL)) AS r(id)
), more_exams AS (
  SELECT sid, 1 AS present FROM exams
  UNION ALL SELECT NULL, 1
), d AS (
  SELECT DISTINCT id FROM requests
), answers AS (
  SELECT d.id, COUNT(e.present) AS n
  FROM d LEFT JOIN more_exams e ON e.sid = d.id
  GROUP BY d.id
)
SELECT r.id, a.n
FROM requests r JOIN answers a
  ON r.id IS NOT DISTINCT FROM a.id
ORDER BY r.id NULLS LAST;

-- 36. Counterexample. Ordinary equality loses the null request
WITH requests AS (
  SELECT * FROM (VALUES (1), (NULL)) AS r(id)
), more_exams AS (
  SELECT sid, 1 AS present FROM exams
  UNION ALL SELECT NULL, 1
), d AS (
  SELECT DISTINCT id FROM requests
), answers AS (
  SELECT d.id, COUNT(e.present) AS n
  FROM d LEFT JOIN more_exams e ON e.sid = d.id
  GROUP BY d.id
)
SELECT r.id, a.n
FROM requests r JOIN answers a
  ON r.id = a.id
ORDER BY r.id NULLS LAST;

-- 37. Changed question. Treat null exam IDs as matches
WITH d AS (
  SELECT * FROM (VALUES (1), (NULL)) AS r(id)
), more_exams AS (
  SELECT sid FROM exams UNION ALL SELECT NULL
)
SELECT d.id, (SELECT COUNT(*) FROM more_exams m
              WHERE m.sid IS NOT DISTINCT FROM d.id) AS n
FROM d ORDER BY d.id NULLS LAST;

-- 38. Check for the absence of 70
SELECT s.name, 70 NOT IN (
  SELECT e.grade FROM exams e
  WHERE e.sid = s.id
) AS no_70
FROM students s
ORDER BY s.name;

-- 39. Check again with an unknown grade
WITH scored AS (
  SELECT sid, grade FROM exams
  UNION ALL SELECT 2, NULL
)
SELECT s.name, 70 NOT IN (
  SELECT e.grade FROM scored e
  WHERE e.sid = s.id
) AS no_70
FROM students s
ORDER BY s.name;

-- 40. Choose the first course by grade and name
SELECT s.name,
       (SELECT e.course FROM exams e
        WHERE e.sid = s.id
        ORDER BY e.grade, e.course
        LIMIT 1) AS chosen
FROM students s
ORDER BY s.name;

-- 41. Restart numbering for each student
WITH ranked AS (
  SELECT sid, course, ROW_NUMBER() OVER (
    PARTITION BY sid ORDER BY grade, course
  ) AS pos
  FROM exams
)
SELECT s.name, r.course AS chosen
FROM students s LEFT JOIN ranked r
  ON r.sid = s.id AND r.pos = 1
ORDER BY s.name;

-- 42. Count grades below each candidate for that student
SELECT s.name, e.course,
       (SELECT COUNT(*) FROM exams e2
        WHERE e2.sid = s.id
          AND e2.grade < e.grade) AS lower_count
FROM students s JOIN exams e ON e.sid = s.id
ORDER BY s.name, e.course;

-- 43. Use both the student and the cutoff in D
WITH l AS (
  SELECT s.id, s.name, e.course, e.grade
  FROM students s JOIN exams e ON e.sid = s.id
), d AS (
  SELECT DISTINCT id, grade FROM l
), answers AS (
  SELECT d.id, d.grade, COUNT(x.sid) AS n
  FROM d LEFT JOIN exams x
    ON x.sid = d.id AND x.grade < d.grade
  GROUP BY d.id, d.grade
)
SELECT l.name, l.course, a.n AS lower_count
FROM l JOIN answers a
  ON a.id = l.id
 AND a.grade IS NOT DISTINCT FROM l.grade
ORDER BY l.name, l.course;

-- 44. Require an appeal for the same exam
WITH appeals AS (
  SELECT * FROM (VALUES
    (1, 'Art'), (2, 'Bio')
  ) AS a(sid, course)
)
SELECT s.name FROM students s
WHERE EXISTS (
  SELECT 1 FROM exams e
  WHERE e.sid = s.id AND EXISTS (
    SELECT 1 FROM appeals a
    WHERE a.sid = s.id
      AND a.course = e.course
  )
)
ORDER BY s.name;

-- 45. Return the same student with two semi joins
WITH appeals AS (
  SELECT * FROM (VALUES
    (1, 'Art'), (2, 'Bio')
  ) AS a(sid, course)
)
SELECT s.name FROM students s
LEFT SEMI JOIN (
  SELECT e.sid FROM exams e
  LEFT SEMI JOIN appeals a
    ON a.sid = e.sid AND a.course = e.course
) eligible ON eligible.sid = s.id
ORDER BY s.name;

-- 46. Ask only Ben and Cy for one course
SELECT s.name,
       CASE WHEN s.id = 1 THEN 'skip'
            ELSE (SELECT e.course FROM exams e
                  WHERE e.sid = s.id)
       END AS course
FROM students s
ORDER BY s.name;

-- 47. Expected error. A scalar for Ada finds a second course
SELECT s.name,
       (SELECT e.course FROM exams e
        WHERE e.sid = s.id) AS course
FROM students s
ORDER BY s.name;
