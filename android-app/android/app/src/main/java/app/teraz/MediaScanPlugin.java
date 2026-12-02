package app.teraz;

import android.media.MediaScannerConnection;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Dopisanie zapisanego pliku do katalogu plików Androida (MediaStore). Bez tego kopia zapisana w Dokumenty/Teraz
 * istnieje, ale nie widać jej w menedżerze plików ani na komputerze przez kabel USB, dopóki system sam nie
 * przeskanuje pamięci (odbiór Teraz 0.1.0, 26.11.2026). Tylko ten jeden plik; bez uprawnień.
 */
@CapacitorPlugin(name = "TerazMediaScan")
public class MediaScanPlugin extends Plugin {

    @PluginMethod
    public void scan(PluginCall call) {
        String path = call.getString("path");
        if (path == null || path.isEmpty()) {
            call.reject("Brak ścieżki pliku.");
            return;
        }
        if (path.startsWith("file://")) {
            path = Uri.parse(path).getPath();
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { path }, null, (scanned, uri) -> call.resolve());
    }
}
