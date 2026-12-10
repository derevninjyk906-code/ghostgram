package org.telegram.ui;

import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.telegram.messenger.AndroidUtilities;
import org.telegram.messenger.ApplicationLoader;
import org.telegram.messenger.FileLog;
import org.telegram.messenger.R;
import org.telegram.ui.ActionBar.AlertDialog;
import org.telegram.ui.ActionBar.Theme;
import org.telegram.ui.Components.RLottieDrawable;
import org.telegram.ui.Components.RLottieImageView;
import org.telegram.ui.Components.UItem;
import org.telegram.ui.Components.UniversalAdapter;
import org.telegram.ui.Components.UniversalFragment;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;

/**
 * Local gallery for Ghostgram's bundled Telegram-style collectible gift animations.
 * TGS files are animated vector assets rendered by the app's existing RLottie engine.
 */
public class GhostgramGiftGalleryActivity extends UniversalFragment {
    private static final String ASSET_ROOT = "ghostgram/gifts/models";
    private static final int ID_GIFT_BASE = 1000;

    private final ArrayList<GiftModel> gifts = new ArrayList<>();
    private boolean assetsLoaded;

    private static final class GiftModel {
        final String gift;
        final String name;
        final String file;
        final String rarity;

        GiftModel(String gift, String name, String file, String rarity) {
            this.gift = gift;
            this.name = name;
            this.file = file;
            this.rarity = rarity;
        }

        String assetPath() {
            return ASSET_ROOT + "/" + gift + "/" + file;
        }
    }

    @Override
    protected boolean useSimpleActionBar() {
        return true;
    }

    @Override
    protected CharSequence getTitle() {
        return "Ghostgram Gifts";
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        loadGiftAssets();
        items.add(UItem.asHeader("Collectible gifts"));
        if (gifts.isEmpty()) {
            items.add(UItem.asButton(1, "Gift assets are not bundled yet"));
            items.add(UItem.asShadow(null));
            items.add(UItem.asButton(2, "Build the app with an internet connection to sync gift models"));
            return;
        }

        for (int i = 0; i < gifts.size(); i++) {
            GiftModel gift = gifts.get(i);
            String label = gift.name;
            if (gift.rarity != null && !gift.rarity.isEmpty()) {
                label += "  ·  " + gift.rarity;
            }
            items.add(UItem.asButton(ID_GIFT_BASE + i, label));
        }
        items.add(UItem.asShadow(null));
        items.add(UItem.asButton(3, "Animations are bundled locally and play without a network connection"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        int index = item.id - ID_GIFT_BASE;
        if (index >= 0 && index < gifts.size()) {
            showGiftPreview(gifts.get(index));
        }
    }

    @Override
    protected boolean onLongClick(UItem item, View view, int position, float x, float y) {
        return false;
    }

    private void loadGiftAssets() {
        if (assetsLoaded) return;
        assetsLoaded = true;
        try {
            String[] giftDirectories = ApplicationLoader.applicationContext.getAssets().list(ASSET_ROOT);
            if (giftDirectories == null) return;
            for (String giftDirectory : giftDirectories) {
                // The asset root also contains index.json; only inspect gift directories.
                if (giftDirectory.endsWith(".json")) continue;
                try {
                    String manifestPath = ASSET_ROOT + "/" + giftDirectory + "/models.json";
                    byte[] data = readAsset(manifestPath);
                    if (data == null) continue;
                    JSONObject manifest = new JSONObject(new String(data, java.nio.charset.StandardCharsets.UTF_8));
                    JSONArray models = manifest.optJSONArray("models");
                    if (models == null) continue;
                    for (int i = 0; i < models.length(); i++) {
                        JSONObject model = models.optJSONObject(i);
                        if (model == null) continue;
                        String file = model.optString("file", "");
                        String name = model.optString("name", giftDirectory);
                        String rarity = model.optString("rarity", "");
                        if (!file.isEmpty() && file.endsWith(".tgs")) {
                            gifts.add(new GiftModel(giftDirectory, name, file, rarity));
                        }
                    }
                } catch (Exception e) {
                    FileLog.e(e);
                }
            }
            Collections.sort(gifts, Comparator.comparing(g -> g.name.toLowerCase(java.util.Locale.ROOT)));
        } catch (Exception e) {
            FileLog.e(e);
        }
    }

    private byte[] readAsset(String path) {
        try (InputStream input = ApplicationLoader.applicationContext.getAssets().open(path);
             java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private void showGiftPreview(GiftModel gift) {
        Context context = getParentActivity();
        if (context == null) return;

        FrameLayout preview = new FrameLayout(context);
        preview.setBackground(new ColorDrawable(Theme.getColor(Theme.key_dialogBackground)));
        RLottieImageView animationView = new RLottieImageView(context);
        animationView.setAutoRepeat(true);
        FrameLayout.LayoutParams animationParams = new FrameLayout.LayoutParams(AndroidUtilities.dp(248), AndroidUtilities.dp(248), Gravity.CENTER);
        preview.addView(animationView, animationParams);

        TextView subtitle = new TextView(context);
        subtitle.setText(gift.name + (gift.rarity.isEmpty() ? "" : "\n" + gift.rarity));
        subtitle.setTextColor(Theme.getColor(Theme.key_dialogTextBlack));
        subtitle.setTextSize(14);
        subtitle.setGravity(Gravity.CENTER);
        FrameLayout.LayoutParams subtitleParams = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, AndroidUtilities.dp(48), Gravity.BOTTOM);
        preview.addView(subtitle, subtitleParams);

        File modelFile = copyAssetToCache(gift);
        if (modelFile != null) {
            try {
                RLottieDrawable drawable = new RLottieDrawable(
                    modelFile, null, AndroidUtilities.dp(248), AndroidUtilities.dp(248),
                    null, false, null, 0, false
                );
                animationView.setAnimation(drawable);
                animationView.playAnimation();
            } catch (Exception e) {
                FileLog.e(e);
            }
        }

        AlertDialog.Builder builder = new AlertDialog.Builder(context, getResourceProvider());
        builder.setTitle("Collectible gift");
        builder.setView(preview);
        builder.setPositiveButton("Close", (dialog, which) -> animationView.clearAnimationDrawable());
        AlertDialog dialog = builder.create();
        dialog.setOnDismissListener(d -> animationView.clearAnimationDrawable());
        showDialog(dialog);
    }

    private File copyAssetToCache(GiftModel gift) {
        File directory = new File(ApplicationLoader.applicationContext.getCacheDir(), "ghostgram-gifts");
        if (!directory.exists() && !directory.mkdirs()) return null;
        File destination = new File(directory, gift.gift + "_" + gift.file);
        if (destination.exists() && destination.length() > 0) return destination;
        try (InputStream input = ApplicationLoader.applicationContext.getAssets().open(gift.assetPath());
             FileOutputStream output = new FileOutputStream(destination)) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return destination;
        } catch (Exception e) {
            FileLog.e(e);
            return null;
        }
    }
}
