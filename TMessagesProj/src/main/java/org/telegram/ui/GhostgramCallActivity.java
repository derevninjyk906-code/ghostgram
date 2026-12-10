package org.telegram.ui;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;
import org.telegram.messenger.AndroidUtilities;
import org.telegram.messenger.ApplicationLoader;
import org.telegram.ui.ActionBar.AlertDialog;
import org.telegram.ui.Components.UItem;
import org.telegram.ui.Components.UniversalAdapter;
import org.telegram.ui.Components.UniversalFragment;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** In-app, foreground-only Ghostgram audio call using the bundled WebRTC engine. */
public class GhostgramCallActivity extends UniversalFragment {
    private static final String ACCOUNT_PREFS = "ghostgram_account";
    private static final String SERVER_PREFS = "ghostgram_server";
    private static final int REQUEST_AUDIO = 714;
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(r -> {
        Thread thread = new Thread(r, "GhostgramCallNetwork");
        thread.setDaemon(true);
        return thread;
    });
    private static final Handler HANDLER = new Handler(Looper.getMainLooper());
    private static boolean webRtcInitialized;

    private final String targetUsername;
    private final boolean incoming;
    private String callId;
    private String status = "Ready";
    private long signalCursor;
    private boolean accepted;
    private boolean muted;
    private boolean polling;
    private boolean destroyed;
    private boolean remoteDescriptionSet;
    private PeerConnectionFactory factory;
    private PeerConnection peerConnection;
    private AudioSource audioSource;
    private AudioTrack audioTrack;
    private final ArrayList<IceCandidate> pendingCandidates = new ArrayList<>();
    private final Runnable pollTask = this::pollSignals;

    public GhostgramCallActivity(String targetUsername) {
        this.targetUsername = targetUsername;
        this.incoming = false;
    }

    public GhostgramCallActivity(String callId, String peerUsername, boolean incoming) {
        this.callId = callId;
        this.targetUsername = peerUsername;
        this.incoming = incoming;
        this.accepted = !incoming;
        this.status = incoming ? "Incoming call" : "Call in progress";
    }

    @Override protected boolean useSimpleActionBar() { return true; }
    @Override protected CharSequence getTitle() { return "Ghostgram Call"; }

    @Override public void onResume() {
        super.onResume();
        if (callId != null && !callId.isEmpty() && accepted) startPolling();
    }

    @Override public void onPause() {
        stopPolling();
        super.onPause();
    }

    @Override public void onFragmentDestroy() {
        destroyed = true;
        stopPolling();
        if (callId != null && !callId.isEmpty()) {
            api("POST", "/v1/calls/" + callId + (accepted ? "/end" : "/decline"), null, null);
        }
        closePeerConnection();
        super.onFragmentDestroy();
    }

    @Override
    protected void fillItems(ArrayList<UItem> items, UniversalAdapter adapter) {
        items.add(UItem.asHeader("Voice call"));
        items.add(UItem.asButton(10, "@" + (targetUsername == null ? "unknown" : targetUsername)));
        items.add(UItem.asButton(11, "Status · " + status));
        if (callId == null) {
            items.add(UItem.asButton(1, "Start audio call"));
        } else if (incoming && !accepted) {
            items.add(UItem.asButton(2, "Accept call"));
            items.add(UItem.asButton(3, "Decline call"));
        } else {
            items.add(UItem.asButton(4, "End call"));
            items.add(UItem.asButton(5, muted ? "Unmute microphone" : "Mute microphone"));
        }
        items.add(UItem.asShadow(null));
        items.add(UItem.asHeader("Connection"));
        items.add(UItem.asButton(12, "Audio-only · WebRTC"));
        items.add(UItem.asButton(13, "Calls work while this screen is open"));
        items.add(UItem.asButton(14, "A TURN relay is still needed for reliable calls on all networks"));
    }

    @Override
    protected void onClick(UItem item, View view, int position, float x, float y) {
        if (item.id == 1) startOutgoingCall();
        else if (item.id == 2) acceptIncomingCall();
        else if (item.id == 3) declineIncomingCall();
        else if (item.id == 4) endCall();
        else if (item.id == 5) toggleMute();
    }

    @Override protected boolean onLongClick(UItem item, View view, int position, float x, float y) { return false; }

    private String baseUrl() {
        return ApplicationLoader.applicationContext.getSharedPreferences(SERVER_PREFS, Context.MODE_PRIVATE)
                .getString("base_url", "").trim();
    }

    private String token() {
        return ApplicationLoader.applicationContext.getSharedPreferences(ACCOUNT_PREFS, Context.MODE_PRIVATE)
                .getString("access_token", "");
    }

    private boolean hasMicrophonePermission() {
        Activity activity = getParentActivity();
        if (activity == null) return false;
        if (Build.VERSION.SDK_INT < 23 || activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return true;
        activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQUEST_AUDIO);
        showMessage("Microphone permission", "Allow microphone access, then tap the call action again.");
        return false;
    }

    private void startOutgoingCall() {
        if (!hasMicrophonePermission()) return;
        if (baseUrl().isEmpty() || token().isEmpty()) {
            showMessage("Sign in required", "Configure the Ghostgram server and sign in first.");
            return;
        }
        status = "Calling…";
        updateList();
        JSONObject body = new JSONObject();
        try { body.put("recipient", targetUsername); body.put("mediaType", "audio"); } catch (Exception ignore) {}
        api("POST", "/v1/calls", body, response -> {
            JSONObject call = response.optJSONObject("call");
            if (call == null) { status = "Could not create call"; updateList(); return; }
            callId = call.optString("id", "");
            if (callId.isEmpty()) { status = "Invalid call response"; updateList(); return; }
            status = "Ringing…";
            accepted = true;
            updateList();
            if (createPeerConnection()) createOffer();
            startPolling();
        });
    }

    private void acceptIncomingCall() {
        if (!hasMicrophonePermission()) return;
        api("POST", "/v1/calls/" + callId + "/accept", new JSONObject(), response -> {
            accepted = true;
            status = "Connecting…";
            updateList();
            if (createPeerConnection()) startPolling();
        });
    }

    private void declineIncomingCall() {
        api("POST", "/v1/calls/" + callId + "/decline", new JSONObject(), response -> {
            status = "Call declined";
            updateList();
            closePeerConnection();
            finishFragment();
        });
    }

    private void endCall() {
        if (callId == null || callId.isEmpty()) { finishFragment(); return; }
        api("POST", "/v1/calls/" + callId + "/end", new JSONObject(), response -> {
            status = "Call ended";
            updateList();
            stopPolling();
            closePeerConnection();
            finishFragment();
        });
    }

    private boolean createPeerConnection() {
        try {
            Context context = getParentActivity();
            if (context == null) return false;
            if (!webRtcInitialized) {
                synchronized (GhostgramCallActivity.class) {
                    if (!webRtcInitialized) {
                        PeerConnectionFactory.InitializationOptions options =
                                PeerConnectionFactory.InitializationOptions.builder(context.getApplicationContext())
                                        .setNativeLibraryName("tmessages.49")
                                        .createInitializationOptions();
                        PeerConnectionFactory.initialize(options);
                        webRtcInitialized = true;
                    }
                }
            }
            factory = PeerConnectionFactory.builder().createPeerConnectionFactory();
            PeerConnection.RTCConfiguration configuration = new PeerConnection.RTCConfiguration(
                    Collections.singletonList(new PeerConnection.IceServer("stun:stun.l.google.com:19302")));
            configuration.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
            peerConnection = factory.createPeerConnection(configuration, new PeerConnection.Observer() {
                @Override public void onSignalingChange(PeerConnection.SignalingState state) {}
                @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {
                    AndroidUtilities.runOnUIThread(() -> {
                        if (state == PeerConnection.IceConnectionState.CONNECTED || state == PeerConnection.IceConnectionState.COMPLETED) status = "Connected";
                        else if (state == PeerConnection.IceConnectionState.FAILED) status = "Connection failed";
                        else if (state == PeerConnection.IceConnectionState.DISCONNECTED) status = "Reconnecting…";
                        updateList();
                    });
                }
                @Override public void onIceConnectionReceivingChange(boolean receiving) {}
                @Override public void onIceGatheringChange(PeerConnection.IceGatheringState state) {}
                @Override public void onIceCandidate(IceCandidate candidate) {
                    JSONObject payload = new JSONObject();
                    try {
                        payload.put("candidate", candidate.sdp);
                        payload.put("sdpMid", candidate.sdpMid);
                        payload.put("sdpMLineIndex", candidate.sdpMLineIndex);
                    } catch (Exception ignore) {}
                    sendSignal("ice", payload);
                }
                @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) {}
                @Override public void onAddStream(org.webrtc.MediaStream stream) {}
                @Override public void onRemoveStream(org.webrtc.MediaStream stream) {}
                @Override public void onDataChannel(org.webrtc.DataChannel channel) {}
                @Override public void onRenegotiationNeeded() {}
            });
            if (peerConnection == null) throw new IllegalStateException("WebRTC could not create a peer connection");
            audioSource = factory.createAudioSource(new MediaConstraints());
            audioTrack = factory.createAudioTrack("ghostgram-audio", audioSource);
            peerConnection.addTrack(audioTrack, Collections.singletonList("ghostgram-audio-stream"));
            return true;
        } catch (Exception e) {
            status = "Audio engine unavailable";
            updateList();
            showMessage("Could not start audio", "The bundled WebRTC engine could not initialize on this build.");
            closePeerConnection();
            return false;
        }
    }

    private void createOffer() {
        if (peerConnection == null) return;
        peerConnection.createOffer(new SdpObserver() {
            @Override public void onCreateSuccess(SessionDescription description) {
                peerConnection.setLocalDescription(new SdpObserver() {
                    @Override public void onSetSuccess() {
                        JSONObject payload = new JSONObject();
                        try { payload.put("type", description.type.canonicalForm()); payload.put("sdp", description.description); } catch (Exception ignore) {}
                        sendSignal("offer", payload);
                    }
                    @Override public void onSetFailure(String error) { failCall("Could not set local offer"); }
                    @Override public void onCreateSuccess(SessionDescription sdp) {}
                    @Override public void onCreateFailure(String error) {}
                }, description);
            }
            @Override public void onSetSuccess() {}
            @Override public void onCreateFailure(String error) { failCall("Could not create audio offer"); }
            @Override public void onSetFailure(String error) {}
        }, new MediaConstraints());
    }

    private void createAnswer() {
        if (peerConnection == null) return;
        peerConnection.createAnswer(new SdpObserver() {
            @Override public void onCreateSuccess(SessionDescription description) {
                peerConnection.setLocalDescription(new SdpObserver() {
                    @Override public void onSetSuccess() {
                        JSONObject payload = new JSONObject();
                        try { payload.put("type", description.type.canonicalForm()); payload.put("sdp", description.description); } catch (Exception ignore) {}
                        sendSignal("answer", payload);
                    }
                    @Override public void onSetFailure(String error) { failCall("Could not set local answer"); }
                    @Override public void onCreateSuccess(SessionDescription sdp) {}
                    @Override public void onCreateFailure(String error) {}
                }, description);
            }
            @Override public void onSetSuccess() {}
            @Override public void onCreateFailure(String error) { failCall("Could not create audio answer"); }
            @Override public void onSetFailure(String error) {}
        }, new MediaConstraints());
    }

    private void applyRemoteDescription(String kind, JSONObject payload) {
        if (peerConnection == null) return;
        String sdp = payload.optString("sdp", "");
        if (sdp.isEmpty()) return;
        SessionDescription.Type type = "offer".equals(kind) ? SessionDescription.Type.OFFER : SessionDescription.Type.ANSWER;
        peerConnection.setRemoteDescription(new SdpObserver() {
            @Override public void onSetSuccess() {
                remoteDescriptionSet = true;
                for (IceCandidate candidate : new ArrayList<>(pendingCandidates)) peerConnection.addIceCandidate(candidate);
                pendingCandidates.clear();
                if ("offer".equals(kind)) createAnswer();
            }
            @Override public void onSetFailure(String error) { failCall("Remote call description was rejected"); }
            @Override public void onCreateSuccess(SessionDescription sdp) {}
            @Override public void onCreateFailure(String error) {}
        }, new SessionDescription(type, sdp));
    }

    private void processSignal(JSONObject signal) {
        String kind = signal.optString("kind", "");
        JSONObject payload = signal.optJSONObject("payload");
        if (payload == null) return;
        if ("offer".equals(kind) || "answer".equals(kind)) {
            applyRemoteDescription(kind, payload);
        } else if ("ice".equals(kind)) {
            String candidate = payload.optString("candidate", "");
            if (candidate.isEmpty()) return;
            IceCandidate ice = new IceCandidate(payload.optString("sdpMid", null), payload.optInt("sdpMLineIndex", 0), candidate);
            if (remoteDescriptionSet && peerConnection != null) peerConnection.addIceCandidate(ice);
            else pendingCandidates.add(ice);
        }
    }

    private void sendSignal(String kind, JSONObject payload) {
        if (callId == null || callId.isEmpty()) return;
        JSONObject body = new JSONObject();
        try { body.put("kind", kind); body.put("payload", payload); } catch (Exception ignore) {}
        api("POST", "/v1/calls/" + callId + "/signals", body, null);
    }

    private void startPolling() {
        if (polling || destroyed) return;
        polling = true;
        HANDLER.post(pollTask);
    }

    private void stopPolling() {
        polling = false;
        HANDLER.removeCallbacks(pollTask);
    }

    private void pollSignals() {
        if (!polling || destroyed || callId == null || callId.isEmpty()) return;
        api("GET", "/v1/calls/" + callId + "/signals?after=" + signalCursor, null, response -> {
            JSONArray signals = response.optJSONArray("signals");
            if (signals != null) {
                for (int i = 0; i < signals.length(); i++) {
                    JSONObject signal = signals.optJSONObject(i);
                    if (signal == null) continue;
                    signalCursor = Math.max(signalCursor, signal.optLong("id", signalCursor));
                    processSignal(signal);
                }
            }
            api("GET", "/v1/calls/active", null, activeResponse -> {
                JSONObject activeCall = activeResponse.optJSONObject("call");
                String activeId = activeCall == null ? "" : activeCall.optString("id", "");
                String activeStatus = activeCall == null ? "ended" : activeCall.optString("status", "ended");
                if (!callId.equals(activeId) || "ended".equals(activeStatus) || "declined".equals(activeStatus) || "missed".equals(activeStatus)) {
                    status = "Call " + activeStatus;
                    stopPolling();
                    closePeerConnection();
                    updateList();
                } else if (polling) {
                    HANDLER.postDelayed(pollTask, 1200);
                }
            });
        });
    }

    private interface ApiCallback { void done(JSONObject response); }

    private void api(String method, String path, JSONObject body, ApiCallback callback) {
        String base = baseUrl();
        String accessToken = token();
        if (base.isEmpty() || accessToken.isEmpty()) {
            showMessage("Sign in required", "Set the Ghostgram API address and sign in first.");
            return;
        }
        NETWORK.execute(() -> {
            JSONObject result = new JSONObject();
            String error = null;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(base + path).openConnection();
                connection.setRequestMethod(method);
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("Authorization", "Bearer " + accessToken);
                if (body != null) {
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                    }
                }
                int responseCode = connection.getResponseCode();
                InputStream stream = responseCode >= 200 && responseCode < 400 ? connection.getInputStream() : connection.getErrorStream();
                if (stream != null) {
                    StringBuilder text = new StringBuilder();
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line; while ((line = reader.readLine()) != null) text.append(line);
                    }
                    result = text.length() == 0 ? new JSONObject() : new JSONObject(text.toString());
                }
                if (responseCode < 200 || responseCode >= 300) error = "Ghostgram API error: HTTP " + responseCode + " (" + result.optString("error", "unknown") + ").";
            } catch (Exception e) {
                error = "Could not connect to the Ghostgram server.";
            } finally {
                if (connection != null) connection.disconnect();
            }
            JSONObject finalResult = result;
            String finalError = error;
            AndroidUtilities.runOnUIThread(() -> {
                if (destroyed) return;
                if (finalError != null) {
                    if (callback != null) { status = finalError; updateList(); }
                    else if ("POST".equals(method)) showMessage("Ghostgram call", finalError);
                    return;
                }
                if (callback != null) callback.done(finalResult);
            });
        });
    }

    private void toggleMute() {
        muted = !muted;
        if (audioTrack != null) audioTrack.setEnabled(!muted);
        updateList();
    }

    private void failCall(String message) {
        AndroidUtilities.runOnUIThread(() -> {
            status = message;
            updateList();
            showMessage("Call error", message);
        });
    }

    private void closePeerConnection() {
        try { if (audioTrack != null) { audioTrack.setEnabled(false); audioTrack.dispose(); } } catch (Exception ignore) {}
        try { if (audioSource != null) audioSource.dispose(); } catch (Exception ignore) {}
        try { if (peerConnection != null) peerConnection.close(); } catch (Exception ignore) {}
        try { if (peerConnection != null) peerConnection.dispose(); } catch (Exception ignore) {}
        try { if (factory != null) factory.dispose(); } catch (Exception ignore) {}
        audioTrack = null;
        audioSource = null;
        peerConnection = null;
        factory = null;
    }

    private void updateList() {
        if (listView != null) listView.adapter.update(true);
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
