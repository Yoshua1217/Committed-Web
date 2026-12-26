package com.committed.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

@CapacitorPlugin(name = "NoteFiles")
public class NoteFilesPlugin extends Plugin {
    private File exportDirectory() {
        return new File(getContext().getCacheDir(), "whiteboard-shares");
    }

    private File stage(PluginCall call, String suffix) throws IOException {
        // Capacitor serializes the entire pending call into Android's activity
        // state. Keeping base64 here can crash onStop with TransactionTooLargeException.
        String encoded = call.getString("data", "");
        call.getData().remove("data");
        byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
        if (bytes.length == 0) throw new IOException("Empty export");

        File directory = exportDirectory();
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Cannot create export folder");
        File[] previous = directory.listFiles();
        long cutoff = System.currentTimeMillis() - 86400000L;
        if (previous != null) {
            for (File file : previous) {
                if (file.lastModified() < cutoff) file.delete();
            }
        }
        File file = File.createTempFile("Whiteboard-", suffix, directory);
        try (OutputStream output = new FileOutputStream(file)) {
            output.write(bytes);
        } catch (IOException error) {
            file.delete();
            throw error;
        }
        return file;
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        File file = null;
        try {
            file = stage(call, ".tmp");
            call.getData().put("stagedFile", file.getName());
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(call.getString("mimeType", "application/octet-stream"));
            intent.putExtra(Intent.EXTRA_TITLE, call.getString("name", "note.pdf"));
            startActivityForResult(call, intent, "fileChosen");
        } catch (Exception error) {
            if (file != null) file.delete();
            call.reject("Could not prepare the export.", error);
        }
    }

    @PluginMethod
    public void shareWhiteboard(PluginCall call) {
        try {
            File image = stage(call, ".png");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", image);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(ClipData.newUri(getContext().getContentResolver(), "Whiteboard", uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(send, "Share whiteboard"));
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not share the whiteboard. Try downloading the PNG.", error);
        }
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String name = call.getString("stagedFile", "");
        if (!name.matches("Whiteboard-[a-zA-Z0-9_-]+[.]tmp")) {
            call.reject("Export unavailable. Please try again.");
            return;
        }
        File file = new File(exportDirectory(), name);
        try {
            if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
                call.reject("Export canceled.");
                return;
            }
            if (file.length() == 0) throw new IOException("Missing staged export");
            Uri destination = result.getData().getData();
            try (FileInputStream input = new FileInputStream(file);
                 OutputStream output = getContext().getContentResolver().openOutputStream(destination)) {
                if (output == null) throw new IOException("Cannot open destination");
                byte[] buffer = new byte[65536];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("The file could not be saved.", error);
        } finally {
            file.delete();
        }
    }
}
