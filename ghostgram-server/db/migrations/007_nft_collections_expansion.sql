-- Expand the original Ghostgram-native NFT catalog with original collection concepts.
INSERT INTO nft_collections (slug, title, description, rarity, image_key, max_supply,
    model_key, backdrop_key, symbol_key, pattern_key, traits)
VALUES
('frost-warden', 'Frost Warden', 'A guardian forged in the first winter.', 'common', 'frost-warden', 4000,
 'ice-sentinel', 'glacier-dawn', 'ice-shard', 'frost-fractals',
 '[{"trait_type":"Finish","value":"Glacier Glass"},{"trait_type":"Effect","value":"Snowburst"},{"trait_type":"Frame","value":"Crystal Edge"}]'::jsonb),
('neon-revenant', 'Neon Revenant', 'A luminous wanderer from the city after dark.', 'rare', 'neon-revenant', 1500,
 'neon-wraith', 'neon-afterglow', 'neon-mask', 'circuit-runes',
 '[{"trait_type":"Finish","value":"Neon Alloy"},{"trait_type":"Effect","value":"Pulse Trail"},{"trait_type":"Frame","value":"Circuit Halo"}]'::jsonb),
('aurora-fox', 'Aurora Fox', 'A spirit that follows the northern lights.', 'rare', 'aurora-fox', 1200,
 'aurora-fox', 'aurora-veil', 'fox-spirit', 'aurora-ribbons',
 '[{"trait_type":"Finish","value":"Aurora Glass"},{"trait_type":"Effect","value":"Polar Glow"},{"trait_type":"Frame","value":"Northern Veil"}]'::jsonb),
('obsidian-dragon', 'Obsidian Dragon', 'An ancient dragon carved from volcanic glass.', 'epic', 'obsidian-dragon', 500,
 'obsidian-dragon', 'obsidian-depths', 'dragon-crest', 'scale-lattice',
 '[{"trait_type":"Finish","value":"Obsidian"},{"trait_type":"Effect","value":"Ember Breath"},{"trait_type":"Frame","value":"Basalt Crown"}]'::jsonb),
('celestial-compass', 'Celestial Compass', 'A navigator for paths between the stars.', 'rare', 'celestial-compass', 1200,
 'astral-compass', 'celestial-blue', 'compass-star', 'orbital-map',
 '[{"trait_type":"Finish","value":"Starsteel"},{"trait_type":"Effect","value":"Astral Trace"},{"trait_type":"Frame","value":"Orbit Ring"}]'::jsonb),
('starfall-engine', 'Starfall Engine', 'A miniature engine powered by falling stars.', 'epic', 'starfall-engine', 400,
 'starfall-engine', 'starfall-forge', 'star-engine', 'gear-constellation',
 '[{"trait_type":"Finish","value":"Meteoric Iron"},{"trait_type":"Effect","value":"Star Sparks"},{"trait_type":"Frame","value":"Forge Halo"}]'::jsonb),
('crimson-phoenix', 'Crimson Phoenix', 'A legendary flame reborn at dawn.', 'legendary', 'crimson-phoenix', 100,
 'crimson-phoenix', 'crimson-sunrise', 'phoenix-flame', 'ember-wings',
 '[{"trait_type":"Finish","value":"Ruby Enamel"},{"trait_type":"Effect","value":"Solar Flame"},{"trait_type":"Frame","value":"Phoenix Crest"}]'::jsonb),
('void-monarch', 'Void Monarch', 'The sovereign mark of the silent void.', 'legendary', 'void-monarch', 50,
 'void-monarch', 'void-throne', 'void-crown', 'dark-mandala',
 '[{"trait_type":"Finish","value":"Voidglass"},{"trait_type":"Effect","value":"Event Horizon"},{"trait_type":"Frame","value":"Eternal Diadem"}]'::jsonb)
ON CONFLICT (slug) DO NOTHING;
