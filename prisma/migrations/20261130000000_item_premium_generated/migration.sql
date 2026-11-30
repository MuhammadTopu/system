-- AlterTable
ALTER TABLE "Item" ADD COLUMN "premium_generated" BOOLEAN NOT NULL DEFAULT false;

-- Items that already carry premium data (more than the 5 free intervals, or forum
-- suggestions) count as generated, so the app does not offer "Generate" for them.
UPDATE "Item"
SET "premium_generated" = true
WHERE cardinality("service_intervals") > 5
   OR (jsonb_typeof("forum_suggestions"::jsonb) = 'array'
       AND jsonb_array_length("forum_suggestions"::jsonb) > 0);
