package io.github.kingerkagon.notesfilantes;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.location.LocationManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.WindowManager;
import android.widget.ArrayAdapter;
import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Ce que la page web ne peut pas faire seule dans une appli : piano MIDI (câble et Bluetooth),
 * enregistrement et réception de fichiers, écran gardé allumé. Côté web : js/native.js.
 *
 * L'état du MIDI n'est modifié que sur le fil principal.
 */
@CapacitorPlugin(
    name = "Piano",
    permissions = {
        @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class PianoPlugin extends Plugin {

    private static final ParcelUuid BLE_MIDI = new ParcelUuid(UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700"));
    private static final long SCAN_MS = 60000;
    private static final long OPEN_MS = 15000;
    private static final long RETRY_MS = 1500;
    private static final int MAX_TRIES = 20;
    private static final long MAX_FILE = 100L * 1024 * 1024;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private MidiManager midi;

    private static class Conn {

        String id;
        String name;
        MidiDevice device;
        MidiInputPort toPiano;
        final List<MidiOutputPort> fromPiano = new ArrayList<>();
    }

    private final Map<Integer, Conn> conns = new LinkedHashMap<>(); // identifiant système -> liaison
    private final Set<Integer> opening = new HashSet<>();
    private boolean started = false;

    private BluetoothDevice blePiano; // piano choisi par l'utilisateur
    private Conn bleConn;
    private int bleAttempt = 0; // dernier essai lancé : les précédents sont abandonnés
    private boolean reconnecting = false;
    private AlertDialog bleDialog;

    private byte[] pendingSave;
    private final List<JSObject> received = new ArrayList<>();
    private int failedFiles = 0;
    private int fileCount = 0;

    // --- Piano ---

    private final MidiManager.DeviceCallback deviceCallback = new MidiManager.DeviceCallback() {
        @Override
        public void onDeviceAdded(MidiDeviceInfo info) {
            openUsb(info);
        }

        @Override
        public void onDeviceRemoved(MidiDeviceInfo info) {
            opening.remove(info.getId());
            Conn c = conns.remove(info.getId());
            if (c == null) return;
            close(c);
            if (c == bleConn) {
                bleConn = null;
                reconnect();
            }
            emitPorts();
        }
    };

    @PluginMethod
    public void connect(PluginCall call) {
        main.post(() -> {
            if (!getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI)) {
                call.reject("Cet appareil ne gère pas le MIDI.");
                return;
            }
            if (!started) {
                midi = (MidiManager) getContext().getSystemService(Context.MIDI_SERVICE);
                midi.registerDeviceCallback(deviceCallback, main);
                started = true;
            }
            for (MidiDeviceInfo info : midi.getDevices()) openUsb(info);
            call.resolve(state());
        });
    }

    private void openUsb(MidiDeviceInfo info) {
        int id = info.getId();
        if (info.getType() != MidiDeviceInfo.TYPE_USB || conns.containsKey(id) || !opening.add(id)) return;
        midi.openDevice(
            info,
            (device) -> {
                boolean wanted = opening.remove(id);
                if (device == null) return;
                if (!wanted) closeQuietly(device); // débranché entre-temps
                else adopt(device, "usb:" + id, deviceName(info));
            },
            main
        );
    }

    private static String deviceName(MidiDeviceInfo info) {
        Bundle p = info.getProperties();
        String name = p.getString(MidiDeviceInfo.PROPERTY_NAME);
        if (name == null || name.isEmpty()) name = p.getString(MidiDeviceInfo.PROPERTY_PRODUCT);
        return name == null || name.isEmpty() ? "Piano" : name;
    }

    private Conn adopt(MidiDevice device, String id, String name) {
        Conn c = new Conn();
        c.id = id;
        c.name = name;
        c.device = device;
        MidiDeviceInfo info = device.getInfo();
        if (info.getInputPortCount() > 0) c.toPiano = device.openInputPort(0);
        conns.put(info.getId(), c);
        emitPorts(); // la page connaît le port avant sa première note
        for (int i = 0; i < info.getOutputPortCount(); i++) {
            MidiOutputPort port = device.openOutputPort(i);
            if (port == null) continue;
            c.fromPiano.add(port);
            MidiFramer framer = new MidiFramer();
            port.connect(
                new MidiReceiver() {
                    @Override
                    public void onSend(byte[] msg, int offset, int count, long timestamp) {
                        int[] data = framer.parse(msg, offset, count);
                        if (data.length == 0) return;
                        JSArray list = new JSArray();
                        for (int b : data) list.put(b);
                        notifyListeners("midi", new JSObject().put("id", id).put("data", list));
                    }
                }
            );
        }
        return c;
    }

    private JSObject state() {
        JSArray ports = new JSArray();
        for (Conn c : conns.values()) ports.put(new JSObject().put("id", c.id).put("name", c.name));
        return new JSObject().put("ports", ports).put("reconnecting", reconnecting);
    }

    private void emitPorts() {
        notifyListeners("ports", state());
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id");
        JSArray data = call.getArray("data", new JSArray());
        byte[] bytes = new byte[data.length()];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) data.optInt(i);
        main.post(() -> {
            for (Conn c : conns.values()) {
                if (!c.id.equals(id) || c.toPiano == null) continue;
                try {
                    // Un message à la fois : la taille d'un envoi est limitée
                    for (int i = 0; i < bytes.length; ) {
                        int type = bytes[i] & 0xf0;
                        int len = Math.min(type == 0xc0 || type == 0xd0 ? 2 : 3, bytes.length - i);
                        c.toPiano.send(bytes, i, len);
                        i += len;
                    }
                } catch (IOException e) {
                    Logger.warn("Piano", "Envoi impossible : " + e.getMessage()); // onDeviceRemoved suivra
                }
            }
            call.resolve();
        });
    }

    // --- Bluetooth ---

    @PluginMethod
    public void connectBluetooth(PluginCall call) {
        String alias = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? "bluetooth" : "location";
        if (getPermissionState(alias) == PermissionState.GRANTED) checkBluetooth(call);
        else requestPermissionForAlias(alias, call, "onBluetoothPermission");
    }

    @PermissionCallback
    private void onBluetoothPermission(PluginCall call) {
        boolean recent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
        if (getPermissionState(recent ? "bluetooth" : "location") == PermissionState.GRANTED) checkBluetooth(call);
        else call.reject(
            recent
                ? "Autorisez « Appareils à proximité » pour Notes Filantes dans les réglages du téléphone."
                : "Avant Android 12, le système exige l’autorisation « Position » pour chercher un piano Bluetooth."
        );
    }

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    private void checkBluetooth(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        if (adapter == null || !started) {
            call.reject("Le Bluetooth n’est pas disponible sur cet appareil.");
        } else if (!adapter.isEnabled()) {
            startActivityForResult(call, new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), "onBluetoothEnabled");
        } else {
            main.post(() -> scan(call));
        }
    }

    @ActivityCallback
    private void onBluetoothEnabled(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK) main.post(() -> scan(call));
        else call.resolve(new JSObject().put("connected", false));
    }

    // Liste des pianos à portée, remplie au fil de la recherche
    @SuppressLint("MissingPermission") // vérifiée par connectBluetooth()
    private void scan(PluginCall call) {
        if (bleDialog != null) {
            call.resolve(new JSObject().put("connected", false));
            return;
        }
        LocationManager location = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && !LocationManagerCompat.isLocationEnabled(location)) {
            call.reject("Activez la localisation du téléphone : avant Android 12, elle est nécessaire pour chercher un piano Bluetooth.");
            return;
        }
        BluetoothLeScanner scanner = adapter().getBluetoothLeScanner();
        if (scanner == null) {
            call.reject("Le Bluetooth est éteint.");
            return;
        }
        List<BluetoothDevice> found = new ArrayList<>();
        ArrayAdapter<String> names = new ArrayAdapter<>(getActivity(), android.R.layout.simple_list_item_1);
        ScanCallback callback = new ScanCallback() {
            @Override
            public void onScanResult(int type, ScanResult r) {
                String name = r.getScanRecord() == null ? null : r.getScanRecord().getDeviceName();
                if (name == null) name = r.getDevice().getName();
                List<ParcelUuid> services = r.getScanRecord() == null ? null : r.getScanRecord().getServiceUuids();
                boolean piano = (services != null && services.contains(BLE_MIDI)) || (name != null && name.startsWith("CLP"));
                if (!piano || found.contains(r.getDevice())) return;
                found.add(r.getDevice());
                names.add(name == null ? "Piano" : name);
                if (bleDialog != null) bleDialog.setTitle("Choisissez votre piano");
            }

            @Override
            public void onScanFailed(int error) {
                if (bleDialog != null) bleDialog.setTitle("Recherche impossible (erreur " + error + ")");
            }
        };
        Runnable stop = () -> {
            try {
                scanner.stopScan(callback);
            } catch (RuntimeException e) {
                Logger.warn("Piano", "Arrêt de la recherche : " + e.getMessage()); // Bluetooth éteint entre-temps
            }
        };
        Runnable timeout = () -> {
            stop.run();
            if (bleDialog != null && found.isEmpty()) bleDialog.setTitle("Aucun piano trouvé");
        };
        int[] chosen = { -1 };
        bleDialog = new AlertDialog.Builder(getActivity(), android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Recherche du piano…")
            .setAdapter(names, (d, which) -> chosen[0] = which)
            .setNegativeButton("Annuler", null)
            .setOnDismissListener((d) -> {
                bleDialog = null;
                main.removeCallbacks(timeout);
                stop.run();
                if (chosen[0] < 0) {
                    call.resolve(new JSObject().put("connected", false));
                    return;
                }
                forgetBle();
                openBle(found.get(chosen[0]), (ok) -> {
                    if (ok) {
                        blePiano = found.get(chosen[0]);
                        call.resolve(new JSObject().put("connected", true));
                    } else call.reject("le piano ne répond pas");
                });
            })
            .create();
        bleDialog.show();
        scanner.startScan(null, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback);
        main.postDelayed(timeout, SCAN_MS);
    }

    private interface Done {
        void run(boolean ok);
    }

    // Un essai a une durée limitée : Android ne répond pas toujours quand le piano est injoignable
    @SuppressLint("MissingPermission")
    private void openBle(BluetoothDevice piano, Done done) {
        int attempt = ++bleAttempt;
        boolean[] over = { false };
        main.postDelayed(
            () -> {
                if (over[0]) return;
                over[0] = true;
                done.run(false);
            },
            OPEN_MS
        );
        try {
            midi.openBluetoothDevice(
                piano,
                (device) -> {
                    if (over[0] || attempt != bleAttempt) {
                        if (device != null) closeQuietly(device);
                        return;
                    }
                    over[0] = true;
                    if (device != null) {
                        String name = piano.getName();
                        bleConn = adopt(device, "ble:" + piano.getAddress(), (name == null ? "Piano" : name) + " (Bluetooth)");
                    }
                    done.run(device != null);
                },
                main
            );
        } catch (SecurityException e) {
            over[0] = true; // autorisation retirée dans les réglages
            done.run(false);
        }
    }

    private void reconnect() {
        if (blePiano == null || bleConn != null || reconnecting) return;
        reconnecting = true;
        emitPorts();
        retry(blePiano, 0);
    }

    private void retry(BluetoothDevice piano, int tries) {
        main.postDelayed(
            () -> {
                if (!reconnecting || piano != blePiano) return;
                openBle(piano, (ok) -> {
                    if (!reconnecting || piano != blePiano) return;
                    if (!ok && tries + 1 < MAX_TRIES) {
                        retry(piano, tries + 1);
                        return;
                    }
                    reconnecting = false;
                    emitPorts();
                });
            },
            RETRY_MS
        );
    }

    // Retour au premier plan : reprend la reconnexion si elle avait été abandonnée
    @PluginMethod
    public void resume(PluginCall call) {
        main.post(() -> {
            reconnect();
            call.resolve();
        });
    }

    private void forgetBle() {
        blePiano = null;
        reconnecting = false;
        bleAttempt++;
        if (bleConn == null) return;
        conns.values().remove(bleConn);
        close(bleConn);
        bleConn = null;
        emitPorts();
    }

    private static void close(Conn c) {
        try {
            for (MidiOutputPort p : c.fromPiano) p.close();
            if (c.toPiano != null) c.toPiano.close();
        } catch (IOException e) {
            Logger.warn("Piano", "Fermeture : " + e.getMessage());
        }
        closeQuietly(c.device);
    }

    private static void closeQuietly(MidiDevice device) {
        try {
            device.close();
        } catch (IOException e) {
            Logger.warn("Piano", "Fermeture : " + e.getMessage());
        }
    }

    // --- Écran ---

    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    // --- Fichiers ---

    @PluginMethod
    public void saveFile(PluginCall call) {
        try {
            pendingSave = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Fichier illisible.");
            return;
        }
        // Android garde les paramètres de l'appel pendant le choix du dossier : trop gros, ils feraient planter l'appli
        call.getData().remove("data");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "fichier"));
        startActivityForResult(call, intent, "onSaveChosen");
    }

    @ActivityCallback
    private void onSaveChosen(PluginCall call, ActivityResult result) {
        byte[] bytes = pendingSave;
        pendingSave = null;
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        if (bytes == null) {
            call.reject("Enregistrement interrompu.");
            return;
        }
        io.execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("emplacement inaccessible");
                out.write(bytes);
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | RuntimeException e) {
                call.reject("Enregistrement impossible.", e instanceof Exception ? (Exception) e : null);
            }
        });
    }

    @Override
    public void load() {
        io.execute(() -> {
            File[] old = receivedDir().listFiles();
            if (old != null) for (File f : old) f.delete();
        });
    }

    // Appelée aussi au démarrage de l'appli (BridgeActivity.load)
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        receive(intent);
    }

    private File receivedDir() {
        return new File(getContext().getCacheDir(), "recus");
    }

    private void receive(Intent intent) {
        // Relancée depuis les applis récentes : le fichier a déjà été reçu
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action)) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            uris.add(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> list = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (list != null) uris.addAll(list);
        } else return;
        String fallbackType = intent.getType();
        io.execute(() -> {
            for (Uri uri : uris) {
                try {
                    JSObject file = copy(uri, fallbackType);
                    synchronized (received) {
                        received.add(file);
                    }
                } catch (IOException | RuntimeException e) {
                    Logger.warn("Piano", "Fichier reçu illisible : " + e.getMessage());
                    synchronized (received) {
                        failedFiles++;
                    }
                }
            }
            notifyListeners("sharedFiles", new JSObject());
        });
    }

    // Copie dans le cache, sous un nom choisi par nous : celui de l'autre appli n'est qu'une étiquette
    private JSObject copy(Uri uri, String fallbackType) throws IOException {
        // Seuls les fichiers confiés par une autre appli sont acceptés, jamais un chemin vers nos propres données
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) throw new IOException("adresse refusée");
        String authority = uri.getAuthority();
        if (authority == null || authority.startsWith(getContext().getPackageName())) throw new IOException("adresse refusée");
        ContentResolver resolver = getContext().getContentResolver();
        String name = "fichier";
        try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
        }
        String type = resolver.getType(uri);
        File dir = receivedDir();
        dir.mkdirs();
        File target = new File(dir, String.valueOf(++fileCount));
        try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
            if (in == null) throw new IOException("fichier vide");
            byte[] buf = new byte[65536];
            long total = 0;
            for (int n; (n = in.read(buf)) > 0; ) {
                total += n;
                if (total > MAX_FILE) throw new IOException("fichier trop gros");
                out.write(buf, 0, n);
            }
        } catch (IOException | RuntimeException e) {
            target.delete();
            throw e;
        }
        if (type == null) type = fallbackType == null ? "" : fallbackType;
        return new JSObject().put("name", name).put("type", type).put("path", target.getAbsolutePath());
    }

    @PluginMethod
    public void takeSharedFiles(PluginCall call) {
        JSArray files = new JSArray();
        int failed;
        synchronized (received) {
            for (JSObject f : received) files.put(f);
            received.clear();
            failed = failedFiles;
            failedFiles = 0;
        }
        call.resolve(new JSObject().put("files", files).put("failed", failed));
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacksAndMessages(null);
        reconnecting = false;
        bleAttempt++;
        if (bleDialog != null) bleDialog.dismiss();
        if (started) midi.unregisterDeviceCallback(deviceCallback);
        for (Conn c : conns.values()) close(c);
        conns.clear();
        io.shutdown();
    }
}
