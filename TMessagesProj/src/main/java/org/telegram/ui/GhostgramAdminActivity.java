package org.telegram.ui;

import android.content.Context;
import android.view.View;
import android.widget.EditText;
import android.widget.LinearLayout;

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
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Server-side Ghostgram admin tools. The admin key is never persisted by this screen. */
public class GhostgramAdminActivity extends UniversalFragment {
    private final ArrayList<JSONObject> nftCollections = new ArrayList<>();
    private boolean nftCatalogLoading;

    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramAdmin");
        thread.setDaemon(true);
        return thread;
    });

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "Ghostgram Admin"; }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asHeader("Administration"));
        items.add(UItem.asButton(1, "Grant Ghostgram Stars"));
        items.add(UItem.asButton(2, "Grant collectible gift"));
        items.add(UItem.asButton(3, "Mint NFT from any collection"));
        items.add(UItem.asButton(10, nftCatalogLoading ? "Loading NFT collections…" : "Grant ALL NFT collections"));
        items.add(UItem.asButton(4, "Assign +888 collectible ID"));
        items.add(UItem.asButton(8, "Grant Ghostgram Premium"));
        items.add(UItem.asButton(9, "Revoke Ghostgram Premium"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Catalogs"));
        items.add(UItem.asButton(5, "View available gifts and NFT collections"));
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Security"));
        items.add(UItem.asButton(6, "Admin key is requested for each operation"));
        items.add(UItem.asButton(7, "The key is not saved on this device"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) showGrantStars();
        else if (item.id == 2) showGrantGift();
        else if (item.id == 3) loadNftCollections(false);
        else if (item.id == 10) loadNftCollections(true);
        else if (item.id == 4) showAssignId();
        else if (item.id == 5) loadCatalogs();
        else if (item.id == 8) showGrantPremium();
        else if (item.id == 9) showRevokePremium();
    }

    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) { return false; }

    private String baseUrl() {
        return ApplicationLoader.applicationContext.getSharedPreferences("ghostgram_server", Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
    }

    private EditText field(Context context, LinearLayout form, String hint, int inputType) {
        EditText edit = new EditText(context);
        edit.setSingleLine(true);
        edit.setHint(hint);
        edit.setInputType(inputType);
        form.addView(edit, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, AndroidUtilities.dp(50)));
        return edit;
    }

    private void showGrantStars() {
        Context context = getParentActivity();
        if (context == null) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText amount = field(context, form, "Stars amount (1–1000000)", 2);
        EditText description = field(context, form, "Reason (optional)", 1);
        showAdminDialog("Grant Ghostgram Stars", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                body.put("amount", Integer.parseInt(amount.getText().toString().trim()));
                body.put("description", description.getText().toString().trim());
            } catch (Exception e) { showMessage("Invalid amount", "Enter a whole number from 1 to 1,000,000."); return; }
            adminRequest("/v1/admin/stars/grant", body, adminKey);
        });
    }

    private void showGrantGift() {
        Context context = getParentActivity();
        if (context == null) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText code = field(context, form, "Gift code", 1);
        EditText quantity = field(context, form, "Quantity (1–20)", 2);
        showAdminDialog("Grant collectible gift", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                body.put("giftCode", code.getText().toString().trim());
                String value = quantity.getText().toString().trim();
                body.put("quantity", value.isEmpty() ? 1 : Integer.parseInt(value));
            } catch (Exception e) { showMessage("Invalid quantity", "Enter a whole number from 1 to 20."); return; }
            adminRequest("/v1/admin/gifts/grant", body, adminKey);
        });
    }

    private void loadNftCollections(boolean grantAll) {
        if (nftCatalogLoading) return;
        String base = baseUrl();
        if (base.isEmpty()) {
            showMessage("Server not configured", "Set the API address in Settings → Ghostgram Server.");
            return;
        }
        if (!nftCollections.isEmpty()) {
            if (grantAll) showGrantAllNfts(); else showNftCollectionPicker();
            return;
        }
        nftCatalogLoading = true;
        if (listView != null) listView.adapter.update(true);
        NETWORK.execute(() -> {
            String error = null;
            ArrayList<JSONObject> rows = new ArrayList<>();
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(base + "/v1/nfts/collections").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                JSONObject response = readResponse(connection, connection.getResponseCode());
                org.json.JSONArray array = response.optJSONArray("collections");
                if (array != null) for (int i = 0; i < array.length(); i++) {
                    JSONObject row = array.optJSONObject(i);
                    if (row != null) rows.add(row);
                }
                if (rows.isEmpty()) error = "The server returned no NFT collections.";
            } catch (Exception e) {
                error = "Could not load NFT collections. Check the API connection.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String failure = error;
            final boolean issueAll = grantAll;
            AndroidUtilities.runOnUIThread(() -> {
                nftCatalogLoading = false;
                if (failure == null) { nftCollections.clear(); nftCollections.addAll(rows); }
                if (listView != null) listView.adapter.update(true);
                if (failure != null) showMessage("NFT catalog unavailable", failure);
                else if (issueAll) showGrantAllNfts(); else showNftCollectionPicker();
            });
        });
    }

    private void showNftCollectionPicker() {
        Context context = getParentActivity();
        if (context == null || nftCollections.isEmpty()) return;
        CharSequence[] names = new CharSequence[nftCollections.size()];
        for (int i = 0; i < nftCollections.size(); i++) {
            JSONObject collection = nftCollections.get(i);
            names[i] = collection.optString("title", collection.optString("slug", "NFT"))
                    + " · " + collection.optString("rarity", "")
                    + " · осталось: " + collection.optString("remainingSupply", "∞");
        }
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Choose NFT collection");
        builder.setItems(names, (dialog, which) -> {
            if (which >= 0 && which < nftCollections.size()) showMintNftForm(nftCollections.get(which));
        });
        builder.setNegativeButton("Close", null);
        showDialog(builder.create());
    }

    private void showMintNftForm(JSONObject collection) {
        Context context = getParentActivity();
        if (context == null || collection == null) return;
        String slug = collection.optString("slug", "");
        String title = collection.optString("title", slug);
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText quantity = field(context, form, "Quantity (1–20)", 2);
        showAdminDialog("Mint " + title, form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                body.put("collectionSlug", slug);
                String value = quantity.getText().toString().trim();
                body.put("quantity", value.isEmpty() ? 1 : Integer.parseInt(value));
            } catch (Exception e) {
                showMessage("Invalid quantity", "Enter a whole number from 1 to 20.");
                return;
            }
            adminRequest("/v1/admin/nfts/mint", body, adminKey);
        });
    }

    private void showGrantAllNfts() {
        Context context = getParentActivity();
        if (context == null || nftCollections.isEmpty()) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText quantity = field(context, form, "Copies of EACH collection (1–20)", 2);
        showAdminDialog("Grant ALL NFT collections (" + nftCollections.size() + ")", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                String value = quantity.getText().toString().trim();
                body.put("quantityPerCollection", value.isEmpty() ? 1 : Integer.parseInt(value));
                body.put("expectedCollectionCount", nftCollections.size());
            } catch (Exception e) {
                showMessage("Invalid quantity", "Enter a whole number from 1 to 20.");
                return;
            }
            adminRequest("/v1/admin/nfts/mint-all", body, adminKey);
        });
    }

    private void showGrantPremium() {
        Context context = getParentActivity();
        if (context == null) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText days = field(context, form, "Duration in days (1–3650)", 2);
        showAdminDialog("Grant Ghostgram Premium", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                String value = days.getText().toString().trim();
                body.put("days", value.isEmpty() ? 30 : Integer.parseInt(value));
            } catch (Exception e) {
                showMessage("Invalid duration", "Enter a whole number from 1 to 3650 days.");
                return;
            }
            adminRequest("/v1/admin/premium/grant", body, adminKey);
        });
    }

    private void showRevokePremium() {
        Context context = getParentActivity();
        if (context == null) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        showAdminDialog("Revoke Ghostgram Premium", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
            } catch (Exception e) {
                showMessage("Invalid username", "Enter a valid Ghostgram username.");
                return;
            }
            adminRequest("/v1/admin/premium/revoke", body, adminKey);
        });
    }

    private void showAssignId() {
        Context context = getParentActivity();
        if (context == null) return;
        LinearLayout form = form(context);
        EditText username = field(context, form, "Username", 1);
        EditText number = field(context, form, "+888 collectible ID", 1);
        showAdminDialog("Assign collectible ID", form, adminKey -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                body.put("number", number.getText().toString().trim());
            } catch (Exception ignore) {}
            adminRequest("/v1/admin/collectible-ids/assign", body, adminKey);
        });
    }

    private LinearLayout form(Context context) {
        LinearLayout layout = new LinearLayout(context);
        layout.setOrientation(LinearLayout.VERTICAL);
        int padding = AndroidUtilities.dp(24);
        layout.setPadding(padding, AndroidUtilities.dp(8), padding, 0);
        return layout;
    }

    private interface Action { void run(String adminKey); }

    private void showAdminDialog(String title, LinearLayout form, Action action) {
        Context context = getParentActivity();
        if (context == null) return;
        EditText key = field(context, form, "ADMIN_API_KEY (not stored)", 129);
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle(title);
        builder.setView(form);
        builder.setNegativeButton("Cancel", null);
        builder.setPositiveButton("Continue", (dialog, which) -> {
            String secret = key.getText().toString();
            if (secret.length() < 32) {
                showMessage("Invalid admin key", "The server admin key must contain at least 32 characters.");
                return;
            }
            action.run(secret);
        });
        showDialog(builder.create());
    }

    private void adminRequest(String path, JSONObject body, String secret) {
        if (baseUrl().isEmpty()) {
            showMessage("Server not configured", "Set the API address in Settings → Ghostgram Server.");
            return;
        }
        if (secret == null || secret.length() < 32) {
            showMessage("Admin key required", "Enter the server admin key to perform this operation.");
            return;
        }
        NETWORK.execute(() -> {
            String message;
            boolean success = false;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(baseUrl() + path).openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("X-Admin-Key", secret);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                JSONObject response = readResponse(connection, status);
                success = status >= 200 && status < 300;
                message = response.toString();
                if (!success) message = "HTTP " + status + "\n" + response.optString("error", "Request failed");
            } catch (Exception e) {
                message = "Could not connect to Ghostgram. Check the API address.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            final String result = message;
            final boolean completed = success;
            AndroidUtilities.runOnUIThread(() -> showMessage(completed ? "Operation completed" : "Admin request failed", result));
        });
    }

    private void loadCatalogs() {
        if (baseUrl().isEmpty()) {
            showMessage("Server not configured", "Set the API address in Settings → Ghostgram Server.");
            return;
        }
        NETWORK.execute(() -> {
            String result;
            HttpURLConnection giftsConnection = null;
            HttpURLConnection nftsConnection = null;
            try {
                giftsConnection = (HttpURLConnection) new URL(baseUrl() + "/v1/gifts/catalog").openConnection();
                giftsConnection.setConnectTimeout(10000);
                giftsConnection.setReadTimeout(10000);
                JSONObject gifts = readResponse(giftsConnection, giftsConnection.getResponseCode());
                nftsConnection = (HttpURLConnection) new URL(baseUrl() + "/v1/nfts/collections").openConnection();
                nftsConnection.setConnectTimeout(10000);
                nftsConnection.setReadTimeout(10000);
                JSONObject nfts = readResponse(nftsConnection, nftsConnection.getResponseCode());
                result = "Gifts:\n" + gifts.optJSONArray("gifts")
                        + "\n\nNFT collections:\n" + nfts.optJSONArray("collections");
            } catch (Exception e) {
                result = "Could not load catalogs. Check the server address.";
            } finally {
                if (giftsConnection != null) giftsConnection.disconnect();
                if (nftsConnection != null) nftsConnection.disconnect();
            }
            final String message = result;
            AndroidUtilities.runOnUIThread(() -> showMessage("Ghostgram catalogs", message));
        });
    }

    private JSONObject readResponse(HttpURLConnection connection, int status) throws Exception {
        InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
        if (stream == null) return new JSONObject();
        StringBuilder text = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) text.append(line);
        }
        return text.length() == 0 ? new JSONObject() : new JSONObject(text.toString());
    }

    private void showMessage(String title, String message) {
        Context context = getParentActivity();
        if (context == null) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle(title);
        builder.setMessage(message);
        builder.setPositiveButton("OK", null);
        showDialog(builder.create());
    }
}
