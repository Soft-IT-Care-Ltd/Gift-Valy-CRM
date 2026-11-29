-- Photo print (29 Nov 2026): photos are optional when the kit has cards — a
-- customer may send no photos, only the wishing card(s), and the cards print
-- (lib/print-kit.ts kitProgress). Kits already waiting with no photos but
-- every card in move to READY now; later changes go through refreshKit.
-- A photos-only kit (no cards) still needs a photo, so it is not touched.
-- Data only, no schema change.
WITH kit_cards AS (
  SELECT k."id",
         (SELECT count(DISTINCT c)
            FROM jsonb_array_elements_text(
              CASE WHEN jsonb_typeof(k."spec_snapshot" -> 'cards') = 'array'
                   THEN k."spec_snapshot" -> 'cards' ELSE '[]'::jsonb END
            ) AS c
           WHERE c IN ('CARD_1', 'CARD_2')) AS cards_needed
    FROM "order_print_kits" k
   WHERE k."status" = 'PENDING' AND k."photo_count" = 0
)
UPDATE "order_print_kits" k
SET "status" = 'READY', "updated_at" = CURRENT_TIMESTAMP
FROM kit_cards kc
WHERE k."id" = kc."id"
  AND kc.cards_needed >= 1
  AND k."card_count" >= kc.cards_needed;
