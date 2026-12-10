package org.telegram.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.telegram.messenger.AndroidUtilities;
import org.telegram.messenger.ApplicationLoader;
import org.telegram.ui.ActionBar.AlertDialog;
import org.telegram.ui.Components.UItem;
import org.telegram.ui.Components.UniversalAdapter;
import org.telegram.ui.Components.UniversalFragment;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Displays server-owned Ghostgram gift and NFT inventories for the signed-in account. */
public class GhostgramCollectiblesActivity extends UniversalFragment {
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramCollectibles");
        thread.setDaemon(true);
        return thread;
    });
    private final ArrayList<String> gifts = new ArrayList<>();
    private final ArrayList<JSONObject> nfts = new ArrayList<>();
    private final ArrayList<JSONObject> collections = new ArrayList<>();
    private boolean loading;
    private boolean catalogLoading;

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "My collectibles"; }

    @Override public void onResume() {
        super.onResume();
        refresh();
    }

    @Override protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asButton(1, loading ? "Refreshing…" : "Refresh inventory"));
        items.add(UItem.asButton(5, "Craft 3 gifts into 1 higher rarity"));
        items.add(UItem.asButton(6, catalogLoading ? "Loading NFT collections…" : "Explore NFT collections"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Gift inventory"));
        if (gifts.isEmpty()) items.add(UItem.asButton(2, loading ? "Loading gifts…" : "No collectible gifts"));
        else for (int i = 0; i < gifts.size(); i++) items.add(UItem.asButton(100 + i, gifts.get(i)));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("NFT collection"));
        if (nfts.isEmpty()) items.add(UItem.asButton(3, loading ? "Loading NFTs…" : "No NFTs"));
        else for (int i = 0; i < nfts.size(); i++) {
            JSONObject nft = nfts.get(i);
            items.add(UItem.asButton(1000 + i, nft.optString("collectionTitle", "Ghostgram NFT")
                    + " · #" + nft.optString("tokenNumber", "?") + " · " + nft.optString("rarity", "")));
        }
        items.add(UItem.asShadow(null));
        items.add(UItem.asButton(4, "Collectibles are app-native items, not blockchain assets"));
    }

    @Override protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) refresh();
        else if (item.id == 5) showCraftDialog();
        else if (item.id == 6) loadNftCatalog();
        else if (item.id >= 2000 && item.id < 2000 + collections.size()) showNftPreview(collections.get(item.id - 2000));
        else if (item.id >= 1000 && item.id < 1000 + nfts.size()) showNftPreview(nfts.get(item.id - 1000));
    }
    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) { return false; }

    private void refresh() {
        if (loading) return;
        String base = ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_server", Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
        String token = ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_account", Context.MODE_PRIVATE)
                .getString("access_token", "");
        if (base.isEmpty() || token.isEmpty()) {
            showError("Configure the Ghostgram server and sign in first.");
            return;
        }
        loading = true;
        if (listView != null) listView.adapter.update(true);
        NETWORK.execute(() -> {
            String error = null;
            ArrayList<String> giftRows = new ArrayList<>();
            ArrayList<JSONObject> nftRows = new ArrayList<>();
            try {
                JSONObject giftResponse = get(base + "/v1/me/gifts", token);
                JSONArray giftArray = giftResponse.optJSONArray("gifts");
                if (giftArray != null) for (int i = 0; i < giftArray.length(); i++) {
                    JSONObject row = giftArray.optJSONObject(i);
                    if (row == null) continue;
                    String title = row.optString("title", "Gift");
                    String rarity = row.optString("rarity", "");
                    String serial = row.optString("serialNumber", "");
                    giftRows.add(title + (rarity.isEmpty() ? "" : " · " + rarity)
                            + (serial.isEmpty() ? "" : " · #" + serial));
                }
                JSONObject nftResponse = get(base + "/v1/me/nfts", token);
                JSONArray nftArray = nftResponse.optJSONArray("nfts");
                if (nftArray != null) for (int i = 0; i < nftArray.length(); i++) {
                    JSONObject row = nftArray.optJSONObject(i);
                    if (row == null) continue;
                    nftRows.add(row);
                }
            } catch (Exception e) {
                error = "Could not load collectibles. Check your connection or sign in again.";
            }
            final String failure = error;
            AndroidUtilities.runOnUIThread(() -> {
                loading = false;
                if (failure == null) {
                    gifts.clear(); gifts.addAll(giftRows);
                    nfts.clear(); nfts.addAll(nftRows);
                }
                if (listView != null) listView.adapter.update(true);
                if (failure != null) showError(failure);
            });
        });
    }




    private void loadNftCatalog() {
        if (catalogLoading) return;
        if (!collections.isEmpty()) { showNftCatalogDialog(); return; }
        String base = ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_server", Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
        if (base.isEmpty()) {
            showError("Configure the Ghostgram server first.");
            return;
        }
        catalogLoading = true;
        if (listView != null) listView.adapter.update(true);
        NETWORK.execute(() -> {
            String error = null;
            ArrayList<JSONObject> rows = new ArrayList<>();
            try {
                JSONObject response = get(base + "/v1/nfts/collections", "");
                JSONArray array = response.optJSONArray("collections");
                if (array != null) for (int i = 0; i < array.length(); i++) {
                    JSONObject row = array.optJSONObject(i);
                    if (row != null) rows.add(row);
                }
            } catch (Exception e) {
                error = "Could not load the NFT catalog.";
            }
            final String failure = error;
            AndroidUtilities.runOnUIThread(() -> {
                catalogLoading = false;
                if (failure == null) {
                    collections.clear();
                    collections.addAll(rows);
                }
                if (listView != null) listView.adapter.update(true);
                if (failure != null) showError(failure);
                else showNftCatalogDialog();
            });
        });
    }

    private void showNftCatalogDialog() {
        Context context = getParentActivity();
        if (context == null) return;
        if (collections.isEmpty()) {
            showError("No NFT collections are available yet.");
            return;
        }
        CharSequence[] names = new CharSequence[collections.size()];
        for (int i = 0; i < collections.size(); i++) {
            JSONObject collection = collections.get(i);
            names[i] = collection.optString("title", collection.optString("slug", "NFT"))
                    + " · " + collection.optString("rarity", "");
        }
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("NFT collections");
        builder.setItems(names, (dialog, which) -> {
            if (which >= 0 && which < collections.size()) showNftPreview(collections.get(which));
        });
        builder.setNegativeButton("Close", null);
        showDialog(builder.create());
    }

    private void showNftPreview(JSONObject nft) {
        Context context = getParentActivity();
        if (context == null || nft == null) return;
        JSONObject metadata = nft.optJSONObject("metadata");
        if (metadata == null) metadata = new JSONObject();
        String collectionTitle = nft.optString("collectionTitle", nft.optString("title", "Ghostgram NFT"));
        String title = collectionTitle + (nft.has("tokenNumber") ? " #" + nft.optString("tokenNumber", "?") : " · collection");
        String model = metadata.optString("modelKey", nft.optString("modelKey", "ghost-emblem"));
        String backdrop = metadata.optString("backdropKey", nft.optString("backdropKey", "midnight"));
        String symbol = metadata.optString("symbolKey", nft.optString("symbolKey", "ghost-mark"));
        String pattern = metadata.optString("patternKey", nft.optString("patternKey", "constellation"));
        String rarity = nft.optString("rarity", "common");
        LinearLayout content = new LinearLayout(context);
        content.setOrientation(LinearLayout.VERTICAL);
        NftArtworkView artwork = new NftArtworkView(context, model, backdrop, symbol, pattern, title, rarity);
        content.addView(artwork, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, AndroidUtilities.dp(330)));
        StringBuilder traits = new StringBuilder("Model: ").append(model)
                .append("\\nBackdrop: ").append(backdrop)
                .append("\\nSymbol: ").append(symbol)
                .append("\\nPattern: ").append(pattern);
        JSONArray attributes = metadata.optJSONArray("attributes");
        if (attributes == null) attributes = nft.optJSONArray("collectionAttributes");
        if (attributes == null) attributes = nft.optJSONArray("attributes");
        if (attributes != null) {
            for (int i = 0; i < attributes.length(); i++) {
                JSONObject attribute = attributes.optJSONObject(i);
                if (attribute != null) traits.append("\\n")
                        .append(attribute.optString("trait_type", "Trait"))
                        .append(": ").append(attribute.optString("value", "—"));
            }
        }
        TextView details = new TextView(context);
        details.setText(traits.toString());
        details.setTextColor(org.telegram.ui.ActionBar.Theme.getColor(org.telegram.ui.ActionBar.Theme.key_dialogTextBlack));
        details.setTextSize(13);
        details.setPadding(AndroidUtilities.dp(20), AndroidUtilities.dp(12), AndroidUtilities.dp(20), AndroidUtilities.dp(16));
        content.addView(details);
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle(title);
        builder.setView(content);
        builder.setPositiveButton("Close", null);
        showDialog(builder.create());
    }

    /** Original layered collectible artwork; this preview is 2D, not a polygonal 3D mesh. */
    private static final class NftArtworkView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final String model, backdrop, symbol, pattern, title, rarity;
        private final RectF card = new RectF();
        private final int[][] palettes = {
                { Color.rgb(12, 24, 45), Color.rgb(54, 91, 126), Color.rgb(190, 218, 230) },
                { Color.rgb(34, 15, 58), Color.rgb(99, 49, 135), Color.rgb(225, 160, 235) },
                { Color.rgb(20, 17, 35), Color.rgb(76, 51, 108), Color.rgb(204, 174, 245) },
                { Color.rgb(48, 16, 20), Color.rgb(139, 54, 43), Color.rgb(255, 197, 108) },
                { Color.rgb(8, 42, 62), Color.rgb(34, 120, 151), Color.rgb(166, 244, 255) },
                { Color.rgb(9, 20, 36), Color.rgb(0, 130, 135), Color.rgb(82, 255, 214) },
                { Color.rgb(13, 35, 54), Color.rgb(26, 122, 116), Color.rgb(170, 255, 208) },
                { Color.rgb(18, 19, 28), Color.rgb(73, 78, 93), Color.rgb(201, 211, 226) },
                { Color.rgb(12, 28, 72), Color.rgb(57, 91, 168), Color.rgb(180, 218, 255) },
                { Color.rgb(35, 20, 65), Color.rgb(100, 54, 142), Color.rgb(244, 200, 255) },
                { Color.rgb(66, 12, 22), Color.rgb(160, 35, 43), Color.rgb(255, 170, 104) },
                { Color.rgb(8, 5, 23), Color.rgb(48, 25, 82), Color.rgb(190, 146, 255) }
        };

        NftArtworkView(Context context, String model, String backdrop, String symbol, String pattern, String title, String rarity) {
            super(context);
            this.model = model; this.backdrop = backdrop; this.symbol = symbol;
            this.pattern = pattern; this.title = title; this.rarity = rarity;
            setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            canvas.save();
            canvas.scale(getWidth() / 320f, getHeight() / 330f);
            int palette = backdrop.contains("silver") ? 0 :
                    backdrop.contains("orchid") || backdrop.contains("violet") ? 1 :
                    backdrop.contains("eclipse") || backdrop.contains("solar") ? 3 :
                    backdrop.contains("glacier") || backdrop.contains("frost") ? 4 :
                    backdrop.contains("neon") ? 5 : backdrop.contains("aurora") ? 6 :
                    backdrop.contains("obsidian") ? 7 : backdrop.contains("celestial") ? 8 :
                    backdrop.contains("starfall") ? 9 : backdrop.contains("crimson") ? 10 :
                    backdrop.contains("void") ? 11 : 2;
            int[] colors = palettes[palette];
            card.set(8, 8, 312, 322);
            paint.setShader(new LinearGradient(0, 0, 320, 330, colors[0], colors[1], Shader.TileMode.CLAMP));
            canvas.drawRoundRect(card, 24, 24, paint);
            paint.setShader(null);
            Path clip = new Path(); clip.addRoundRect(card, 24, 24, Path.Direction.CW);
            canvas.save(); canvas.clipPath(clip);
            paint.setShader(new RadialGradient(160, 145, 150,
                    new int[] { colors[2] & 0x55ffffff, Color.TRANSPARENT }, null, Shader.TileMode.CLAMP));
            canvas.drawRect(card, paint); paint.setShader(null);
            paint.setColor(colors[2] & 0x55ffffff); paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(1.2f);
            if (pattern.contains("ring") || pattern.contains("orbital")) {
                for (int radius = 62; radius <= 126; radius += 32) canvas.drawCircle(160, 145, radius, paint);
            } else {
                for (int i = -2; i < 8; i++) canvas.drawLine(i * 58, 25, i * 58 + 210, 280, paint);
                for (int i = 0; i < 5; i++) canvas.drawCircle(36 + i * 61, 58 + (i % 2) * 35, 2.5f, paint);
            }
            paint.setStyle(Paint.Style.FILL);
            paint.setShader(new RadialGradient(160, 142, 92,
                    new int[] { colors[2] & 0x66ffffff, Color.TRANSPARENT }, null, Shader.TileMode.CLAMP));
            canvas.drawCircle(160, 142, 92, paint); paint.setShader(null);
            drawEmblem(canvas, colors[2]);
            paint.setColor(Color.WHITE); paint.setTextAlign(Paint.Align.CENTER);
            paint.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD)); paint.setTextSize(13);
            canvas.drawText(title.length() > 28 ? title.substring(0, 25) + "…" : title, 160, 270, paint);
            paint.setTextSize(10); paint.setAlpha(220);
            canvas.drawText(rarity.toUpperCase(java.util.Locale.ROOT) + "  •  " + model.toUpperCase(java.util.Locale.ROOT), 160, 291, paint);
            paint.setTextSize(9); paint.setAlpha(180); canvas.drawText("GHOSTGRAM COLLECTIBLE", 160, 306, paint);
            canvas.restore();
            paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(1.5f); paint.setColor(colors[2] & 0x99ffffff);
            canvas.drawRoundRect(card, 24, 24, paint); paint.setStyle(Paint.Style.FILL);
            canvas.restore();
        }

        private void drawEmblem(Canvas canvas, int accent) {
            paint.setColor(accent);
            paint.setShadowLayer(18, 0, 6, accent);
            if (symbol.contains("crown") || model.contains("crown")) {
                Path p = new Path(); p.moveTo(98, 165); p.lineTo(82, 105); p.lineTo(124, 132);
                p.lineTo(160, 83); p.lineTo(196, 132); p.lineTo(238, 105); p.lineTo(222, 165); p.close();
                canvas.drawPath(p, paint); paint.clearShadowLayer();
                paint.setColor(Color.WHITE); canvas.drawRoundRect(104, 170, 216, 182, 5, 5, paint);
            } else if (symbol.contains("orchid") || model.contains("orchid")) {
                for (int i = 0; i < 6; i++) {
                    canvas.save(); canvas.rotate(i * 60, 160, 145);
                    canvas.drawOval(139, 76, 181, 151, paint); canvas.restore();
                }
                paint.setColor(Color.WHITE); canvas.drawCircle(160, 145, 15, paint);
            } else if (symbol.contains("eclipse") || model.contains("eclipse")) {
                canvas.drawCircle(160, 142, 57, paint);
                paint.setColor(palettes[3][0]); canvas.drawCircle(183, 124, 49, paint);
                paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(4); paint.setColor(Color.WHITE);
                canvas.drawCircle(160, 142, 68, paint); paint.setStyle(Paint.Style.FILL);
            } else if (symbol.contains("fox") || model.contains("fox")) {
                Path ears = new Path(); ears.moveTo(112, 124); ears.lineTo(120, 76); ears.lineTo(151, 105);
                ears.lineTo(169, 105); ears.lineTo(200, 76); ears.lineTo(208, 124); ears.close();
                canvas.drawPath(ears, paint);
                canvas.drawOval(111, 105, 209, 205, paint);
                paint.setColor(Color.WHITE); canvas.drawOval(139, 151, 181, 194, paint);
                paint.setColor(Color.rgb(25, 25, 35)); canvas.drawCircle(143, 145, 5, paint); canvas.drawCircle(177, 145, 5, paint);
            } else if (symbol.contains("dragon") || model.contains("dragon")) {
                Path dragon = new Path(); dragon.moveTo(95, 183); dragon.cubicTo(64, 112, 132, 72, 180, 105);
                dragon.cubicTo(231, 139, 205, 198, 155, 190); dragon.cubicTo(119, 184, 116, 151, 146, 142);
                dragon.cubicTo(170, 135, 184, 153, 170, 165);
                canvas.drawPath(dragon, paint);
                Path horn = new Path(); horn.moveTo(150, 112); horn.lineTo(139, 76); horn.lineTo(168, 102); horn.close();
                canvas.drawPath(horn, paint);
                paint.setColor(Color.WHITE); canvas.drawCircle(178, 126, 4, paint);
            } else if (symbol.contains("phoenix") || model.contains("phoenix")) {
                Path wings = new Path(); wings.moveTo(160, 194); wings.cubicTo(108, 175, 75, 120, 58, 84);
                wings.cubicTo(112, 102, 137, 124, 160, 153); wings.cubicTo(183, 124, 208, 102, 262, 84);
                wings.cubicTo(245, 120, 212, 175, 160, 194); wings.close();
                canvas.drawPath(wings, paint);
                paint.setColor(Color.WHITE); canvas.drawOval(151, 118, 169, 220, paint);
                canvas.drawCircle(160, 111, 12, paint);
            } else if (symbol.contains("compass") || model.contains("compass") || (symbol.contains("star") && !symbol.contains("engine"))) {
                Path star = new Path();
                for (int i = 0; i < 16; i++) {
                    double angle = -Math.PI / 2 + i * Math.PI / 8;
                    float radius = i % 2 == 0 ? 72 : 27;
                    float x = 160 + (float) Math.cos(angle) * radius;
                    float y = 142 + (float) Math.sin(angle) * radius;
                    if (i == 0) star.moveTo(x, y); else star.lineTo(x, y);
                }
                star.close(); canvas.drawPath(star, paint);
                paint.setColor(Color.WHITE); canvas.drawCircle(160, 142, 10, paint);
            } else if (symbol.contains("engine") || model.contains("engine")) {
                paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(12);
                canvas.drawCircle(160, 142, 61, paint); canvas.drawCircle(160, 142, 31, paint);
                for (int i = 0; i < 8; i++) {
                    canvas.save(); canvas.rotate(i * 45, 160, 142);
                    canvas.drawRoundRect(153, 64, 167, 91, 5, 5, paint); canvas.restore();
                }
                paint.setStyle(Paint.Style.FILL); paint.setColor(Color.WHITE); canvas.drawCircle(160, 142, 9, paint);
            } else if (symbol.contains("ice") || model.contains("ice")) {
                Path crystal = new Path(); crystal.moveTo(160, 70); crystal.lineTo(218, 142);
                crystal.lineTo(160, 214); crystal.lineTo(102, 142); crystal.close(); canvas.drawPath(crystal, paint);
                paint.setColor(Color.WHITE); canvas.drawLine(160, 70, 160, 214, paint);
                canvas.drawLine(102, 142, 218, 142, paint);
            } else if (symbol.contains("neon") || model.contains("neon")) {
                canvas.drawOval(102, 83, 218, 202, paint);
                paint.setColor(palettes[5][0]); canvas.drawOval(119, 103, 201, 185, paint);
                paint.setColor(Color.WHITE); canvas.drawRoundRect(130, 133, 149, 142, 4, 4, paint);
                canvas.drawRoundRect(171, 133, 190, 142, 4, 4, paint);
            } else {
                canvas.drawCircle(160, 142, 58, paint);
                paint.setColor(palettes[0][0]); canvas.drawCircle(160, 142, 42, paint);
                paint.setColor(Color.WHITE); paint.setTextSize(52); paint.setTypeface(Typeface.DEFAULT_BOLD);
                paint.setTextAlign(Paint.Align.CENTER); canvas.drawText("G", 160, 160, paint);
            }
            paint.clearShadowLayer();
            paint.setStyle(Paint.Style.FILL);
        }
    }

    private void showCraftDialog() {
        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Gift crafting");
        builder.setMessage("Combine 3 gifts of the same rarity to receive 1 gift of the next rarity. The 3 selected gifts are consumed. Legendary gifts cannot be upgraded.");
        builder.setItems(new CharSequence[] {
                "3 Common → 1 Rare",
                "3 Rare → 1 Epic",
                "3 Epic → 1 Legendary"
        }, (dialog, which) -> {
            String rarity = which == 0 ? "common" : which == 1 ? "rare" : "epic";
            craft(rarity);
        });
        builder.setNegativeButton("Cancel", null);
        showDialog(builder.create());
    }

    private void craft(String rarity) {
        String base = ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_server", Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
        String token = ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_account", Context.MODE_PRIVATE)
                .getString("access_token", "");
        if (base.isEmpty() || token.isEmpty()) {
            showError("Configure the Ghostgram server and sign in first.");
            return;
        }
        NETWORK.execute(() -> {
            String message;
            boolean success = false;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(base + "/v1/me/gifts/craft").openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                JSONObject body = new JSONObject();
                body.put("rarity", rarity);
                try (java.io.OutputStream output = connection.getOutputStream()) {
                    output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
                StringBuilder responseBody = new StringBuilder();
                if (stream != null) {
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = reader.readLine()) != null) responseBody.append(line);
                    }
                }
                JSONObject response = responseBody.length() == 0 ? new JSONObject() : new JSONObject(responseBody.toString());
                success = status >= 200 && status < 300;
                if (success) {
                    JSONObject gift = response.optJSONObject("crafted");
                    message = "Created: " + (gift == null ? "new collectible" : gift.optString("title", "new collectible"))
                            + "\\nRarity: " + response.optString("toRarity", "upgraded")
                            + "\\nSerial: #" + (gift == null ? "—" : gift.optString("serialNumber", "—"));
                } else if ("insufficient_gifts".equals(response.optString("error"))) {
                    message = "You need 3 gifts of this rarity. Available: " + response.optInt("available", 0) + ".";
                } else {
                    message = "Crafting failed: " + response.optString("error", "server_error");
                }
            } catch (Exception e) {
                message = "Could not connect to Ghostgram. Check the API address.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String result = message;
            final boolean completed = success;
            AndroidUtilities.runOnUIThread(() -> {
                showError(result);
                if (completed) refresh();
            });
        });
    }

    private JSONObject get(String address, String token) throws Exception {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(address).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + token);
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            if (stream == null) throw new IllegalStateException("Empty API response");
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
            }
            if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);
            return new JSONObject(body.toString());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void showError(String message) {
        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Ghostgram");
        builder.setMessage(message);
        builder.setPositiveButton("OK", null);
        showDialog(builder.create());
    }
}
