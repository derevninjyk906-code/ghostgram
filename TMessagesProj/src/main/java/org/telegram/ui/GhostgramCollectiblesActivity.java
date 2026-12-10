package org.telegram.ui;

import android.content.Context;
import android.view.View;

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
    private final ArrayList<String> nfts = new ArrayList<>();
    private boolean loading;

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "My collectibles"; }

    @Override public void onResume() {
        super.onResume();
        refresh();
    }

    @Override protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asButton(1, loading ? "Refreshing…" : "Refresh inventory"));
        items.add(UItem.asButton(5, "Craft 3 gifts into 1 higher rarity"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Gift inventory"));
        if (gifts.isEmpty()) items.add(UItem.asButton(2, loading ? "Loading gifts…" : "No collectible gifts"));
        else for (int i = 0; i < gifts.size(); i++) items.add(UItem.asButton(100 + i, gifts.get(i)));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("NFT collection"));
        if (nfts.isEmpty()) items.add(UItem.asButton(3, loading ? "Loading NFTs…" : "No NFTs"));
        else for (int i = 0; i < nfts.size(); i++) items.add(UItem.asButton(1000 + i, nfts.get(i)));
        items.add(UItem.asShadow(null));
        items.add(UItem.asButton(4, "Collectibles are app-native items, not blockchain assets"));
    }

    @Override protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) refresh();
        else if (item.id == 5) showCraftDialog();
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
            ArrayList<String> nftRows = new ArrayList<>();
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
                    nftRows.add(row.optString("collectionTitle", "Ghostgram NFT")
                            + " · #" + row.optString("tokenNumber", "?")
                            + " · " + row.optString("rarity", ""));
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
                showError(completed ? "Crafting complete" : "Crafting unavailable: " + result);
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
