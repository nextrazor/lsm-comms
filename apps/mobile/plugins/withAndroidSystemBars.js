const { AndroidConfig, withAndroidStyles, withMainActivity } = require("@expo/config-plugins");

const SYSTEM_BARS_MARKER = "// --- LSM.Comms System Bars Appearance Sync ---";

const REQUIRED_IMPORTS = [
  "import android.content.res.Configuration",
  "import android.graphics.Color",
  "import android.view.Window",
  "import androidx.appcompat.app.AppCompatDelegate",
  "import androidx.core.view.WindowInsetsControllerCompat",
  "import com.facebook.react.ReactInstanceEventListener",
  "import com.facebook.react.bridge.ReactContext",
  "import com.facebook.react.interfaces.ExtraWindowEventListener",
  "import java.util.Collections",
  "import java.util.WeakHashMap",
];

const NAV_BAR_HELPERS = `  ${SYSTEM_BARS_MARKER}
  private val extraWindows = Collections.newSetFromMap<Window>(WeakHashMap())

  private val extraWindowListener =
      object : ExtraWindowEventListener {
        override fun onExtraWindowCreate(window: Window) {
          extraWindows.add(window)
          window.decorView.post { syncExtraWindowNavBar(window) }
          window.decorView.postDelayed({ syncExtraWindowNavBar(window) }, 60)
        }

        override fun onExtraWindowDestroy(window: Window) {
          extraWindows.remove(window)
        }
      }

  private val reactInstanceListener =
      object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          context.addExtraWindowEventListener(extraWindowListener)
        }
      }

  private fun attachExtraWindowListener() {
    val host = reactHost ?: return
    host.addReactInstanceEventListener(reactInstanceListener)
    host.currentReactContext?.addExtraWindowEventListener(extraWindowListener)
  }

  override fun onDestroy() {
    reactHost?.removeReactInstanceEventListener(reactInstanceListener)
    reactHost?.currentReactContext?.removeExtraWindowEventListener(extraWindowListener)
    super.onDestroy()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    syncNavigationBarAppearance(newConfig)
  }

  override fun onNightModeChanged(mode: Int) {
    super.onNightModeChanged(mode)
    val forcedDark =
        when (mode) {
          AppCompatDelegate.MODE_NIGHT_YES -> true
          AppCompatDelegate.MODE_NIGHT_NO -> false
          else -> null
        }
    syncNavigationBarAppearance(resources.configuration, forcedDark)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      syncNavigationBarAppearance(resources.configuration)
    }
  }

  private fun isDarkThemeActive(config: Configuration, forcedDark: Boolean? = null): Boolean {
    val appNightMode = AppCompatDelegate.getDefaultNightMode()
    return forcedDark
        ?: when (appNightMode) {
          AppCompatDelegate.MODE_NIGHT_YES -> true
          AppCompatDelegate.MODE_NIGHT_NO -> false
          else ->
              (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                  Configuration.UI_MODE_NIGHT_YES
        }
  }

  private fun syncExtraWindowNavBar(
      dialogWindow: Window,
      forcedDark: Boolean? = null,
  ) {
    val isDark = isDarkThemeActive(resources.configuration, forcedDark)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      dialogWindow.isNavigationBarContrastEnforced = false
    }
    val dialogCtrl = WindowInsetsControllerCompat(dialogWindow, dialogWindow.decorView)
    val activityCtrl = WindowInsetsControllerCompat(window, window.decorView)
    // Dark full-screen viewers (e.g. Lightbox with <StatusBar style="light" />) force light status
    // icons while the app is in Light theme -> keep their nav bar icons white on black too.
    val forceDarkViewer =
        forcedDark == null &&
            !isDark &&
            (!activityCtrl.isAppearanceLightStatusBars || !dialogCtrl.isAppearanceLightStatusBars)
    dialogCtrl.isAppearanceLightNavigationBars = if (forceDarkViewer) false else !isDark
  }

  private fun syncNavigationBarAppearance(
      config: Configuration,
      forcedDark: Boolean? = null,
  ) {
    val isDark = isDarkThemeActive(config, forcedDark)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      @Suppress("DEPRECATION")
      window.navigationBarColor =
          if (isDark) Color.parseColor("#0E1621") else Color.parseColor("#F8FAFC")
    }
    WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightNavigationBars = !isDark
    for (extra in extraWindows) {
      syncExtraWindowNavBar(extra, forcedDark)
    }
  }`;

function patchMainActivitySystemBars(src) {
  let out = src;
  for (const imp of REQUIRED_IMPORTS) {
    if (!out.includes(imp)) {
      out = out.replace("import android.os.Build", `${imp}\nimport android.os.Build`);
    }
  }
  if (!out.includes("attachExtraWindowListener()")) {
    out = out.replace(
      /(\bsuper\.onCreate\(null\))/,
      "$1\n    attachExtraWindowListener()\n    window.decorView.post { syncNavigationBarAppearance(resources.configuration) }",
    );
  }
  if (!out.includes(SYSTEM_BARS_MARKER)) {
    const lastBraceIdx = out.lastIndexOf("}");
    if (lastBraceIdx !== -1) {
      out = `${out.slice(0, lastBraceIdx)}\n${NAV_BAR_HELPERS}\n}\n`;
    }
  }
  return out;
}

function withAndroidSystemBars(config) {
  const next = withMainActivity(config, (cfg) => {
    cfg.modResults.contents = patchMainActivitySystemBars(cfg.modResults.contents);
    return cfg;
  });
  return withAndroidStyles(next, (cfg) => {
    cfg.modResults = AndroidConfig.Styles.assignStylesValue(cfg.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: "android:enforceNavigationBarContrast",
      value: "false",
      targetApi: "29",
    });
    return cfg;
  });
}

module.exports = withAndroidSystemBars;
