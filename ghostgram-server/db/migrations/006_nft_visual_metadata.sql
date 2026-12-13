-- Expand Ghostgram's native NFT collections with visual model and trait metadata.
ALTER TABLE nft_collections ADD COLUMN IF NOT EXISTS model_key VARCHAR(64) NOT NULL DEFAULT 'ghost-emblem';
ALTER TABLE nft_collections ADD COLUMN IF NOT EXISTS backdrop_key VARCHAR(64) NOT NULL DEFAULT 'midnight';
ALTER TABLE nft_collections ADD COLUMN IF NOT EXISTS symbol_key VARCHAR(64) NOT NULL DEFAULT 'ghost-mark';
ALTER TABLE nft_collections ADD COLUMN IF NOT EXISTS pattern_key VARCHAR(64) NOT NULL DEFAULT 'constellation';
ALTER TABLE nft_collections ADD COLUMN IF NOT EXISTS traits JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE nft_collections SET
  model_key = 'spectral-mask', backdrop_key = 'silver-aurora', symbol_key = 'ghost-mark', pattern_key = 'constellation',
  traits = '[{"trait_type":"Finish","value":"Polished Chrome"},{"trait_type":"Effect","value":"Starlight"},{"trait_type":"Frame","value":"Silver Halo"}]'::jsonb
WHERE slug = 'ghost-silver';

UPDATE nft_collections SET
  model_key = 'moon-orchid', backdrop_key = 'violet-midnight', symbol_key = 'orchid-bloom', pattern_key = 'petal-grid',
  traits = '[{"trait_type":"Finish","value":"Iridescent"},{"trait_type":"Effect","value":"Moon Dust"},{"trait_type":"Frame","value":"Petal Glass"}]'::jsonb
WHERE slug = 'midnight-orchid';

UPDATE nft_collections SET
  model_key = 'phantom-crown', backdrop_key = 'royal-void', symbol_key = 'phantom-crown', pattern_key = 'royal-sigil',
  traits = '[{"trait_type":"Finish","value":"Obsidian"},{"trait_type":"Effect","value":"Phantom Glow"},{"trait_type":"Frame","value":"Royal Crest"}]'::jsonb
WHERE slug = 'phantom-crown';

UPDATE nft_collections SET
  model_key = 'eclipse-core', backdrop_key = 'solar-eclipse', symbol_key = 'eclipse', pattern_key = 'orbital-rings',
  traits = '[{"trait_type":"Finish","value":"Prismatic"},{"trait_type":"Effect","value":"Solar Corona"},{"trait_type":"Frame","value":"Eclipse Ring"}]'::jsonb
WHERE slug = 'eclipse-one';
