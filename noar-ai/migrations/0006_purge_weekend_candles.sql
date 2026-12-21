-- Spot gold is closed Fri 22:00 UTC -> Sun 22:00 UTC. Remove any weekend bars the first backfill stored (indicative quotes, not real trading).
DELETE FROM candles WHERE
  strftime('%w', ts, 'unixepoch') = '6'
  OR (strftime('%w', ts, 'unixepoch') = '5' AND CAST(strftime('%H', ts, 'unixepoch') AS INTEGER) >= 22)
  OR (strftime('%w', ts, 'unixepoch') = '0' AND CAST(strftime('%H', ts, 'unixepoch') AS INTEGER) < 22);
DELETE FROM settings WHERE key = 'feed.next_try';
