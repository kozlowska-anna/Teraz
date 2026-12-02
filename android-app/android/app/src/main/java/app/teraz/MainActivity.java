package app.teraz;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Wtyczki własne Teraz rejestrujemy przed startem mostu Capacitora.
        registerPlugin(MediaScanPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
