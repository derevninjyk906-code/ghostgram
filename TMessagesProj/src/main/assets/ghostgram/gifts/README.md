# Ghostgram collectible gift model assets

This directory is populated during the Android build by
`scripts/sync-telegram-gift-models.mjs`.

The sync script downloads public collectible-gift model animations from the
Gift Changes API:

- API: https://api.changes.tg
- Model catalog: `/models/{gift}`
- Animation: `/document/{documentId}.tgs`

The initial curated collections are Plush Pepe, Durov's Cap, Artisan Brick,
Jelly Bunny, Santa Hat, and Genie Lamp. The script stores each model animation
and a JSON manifest with its Telegram document ID and rarity metadata.

**Format note:** Telegram's collectible model assets are TGS/Lottie vector
animations. They are not standalone GLB/GLTF polygon meshes. Ghostgram's
Android fork already includes the RLottie/TGS rendering stack, so these files
match the renderer used by the app. A separate gallery/viewer still needs to
be wired into the UI before users can browse them in-app.

The API is maintained by Gift Changes and is independent of Telegram. Keep
the source attribution visible in Ghostgram. Availability of the remote API
is required during the asset-sync build step.
