-- Group the Email log rows written before 0061 into the emails they were. One email's rows were saved in one transaction, so
-- they share the same sent_at, subject, feature, sender and result (and the same kept message, when there is one). A group of
-- two or more gets one shared message_id (its smallest row id); a row alone stays without one and reads as an email of its own.
UPDATE "email_log" AS e SET "message_id" = g."mid"
FROM (
  SELECT min("id") AS "mid", "sent_at", "subject", "kind", "runtime", "result", coalesce("body_id", '') AS "body"
  FROM "email_log"
  WHERE "message_id" IS NULL
  GROUP BY "sent_at", "subject", "kind", "runtime", "result", coalesce("body_id", '')
  HAVING count(*) > 1
) g
WHERE e."message_id" IS NULL AND e."sent_at" = g."sent_at" AND e."subject" = g."subject" AND e."kind" = g."kind"
  AND e."runtime" = g."runtime" AND e."result" = g."result" AND coalesce(e."body_id", '') = g."body";
