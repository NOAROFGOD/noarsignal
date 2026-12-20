-- Phase 9: vision analysis audit/cache support.
ALTER TABLE ai_analyses ADD COLUMN prompt_version TEXT;
ALTER TABLE ai_analyses ADD COLUMN status TEXT;          -- AGREES|PARTIAL|DISAGREES|REJECTED|UNAVAILABLE (vision rows)
CREATE UNIQUE INDEX idx_ai_vision_cache ON ai_analyses(kind, symbol, tf, candle_ts, model, prompt_version)
  WHERE kind = 'vision';                                  -- one analysis per chart candle: no duplicate (paid) calls
