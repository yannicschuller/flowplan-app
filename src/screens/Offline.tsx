// Shown when the instance cannot be reached (no network, a network that does
// not reach it – #203 –, or an error page without Flowplan behind it, #69):
// the address, what to check, "Try again" and "Switch profile" – the app's
// profile switcher (another instance, or a new profile for an address that
// changed, #539: a moved server never loads the page whose workspace menu
// has "Switch instance …"). It keeps trying in the background – soon
// at first, then every half minute (src/connecting.ts), at once when the
// network changes or the app comes back to the front – and opens the page as
// soon as Flowplan answers there.
import { useEffect, useRef } from "react";
import { AppState, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { retryDelay } from "../connecting";
import { t } from "../i18n";
import { networkConnected, onNetworkChange } from "../network-changes";
import { checkServer, fetchRequest, shortServer } from "../server";
import { Button, Logo, styles, usePalette } from "../ui";

// A Flowplan answers there (not just an error page, #69) – a "no" after 10 s
// at the latest, also when a request hangs.
const flowplanAnswers = (server: string) =>
  Promise.race([
    checkServer(server, fetchRequest).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 10_000)),
  ]);

// Why there is no page to show: no offline copy on this device (offline use
// is switched on in Flowplan, per device – #203), a copy that could not be
// opened, or an error page of the reverse proxy where Flowplan's page
// should be although Flowplan answers there (#373, src/error-page.ts) – or a
// web view whose process ends with every page (src/web-process.ts).
export type OfflineReason = "noCopy" | "copyFailed" | "errorPage" | "tooHeavy";

export function Offline({
  server,
  reason,
  status = 0,
  onRetry,
  onSwitchServer,
}: {
  server: string;
  reason: OfflineReason;
  // The error page's HTTP status ("errorPage").
  status?: number;
  onRetry: () => void;
  onSwitchServer: () => void;
}) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  useEffect(() => {
    // Flowplan answers its health check already: trying again by itself
    // would only bring the same error page back.
    // Likewise a page this device cannot hold.
    if (reason === "errorPage" || reason === "tooHeavy") return;
    let stopped = false;
    let checking = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void check(), retryDelay(attempt++));
    };
    const check = async () => {
      if (stopped || checking) return;
      checking = true;
      const answered = await flowplanAnswers(server);
      checking = false;
      if (stopped) return;
      if (answered) retryRef.current();
      else schedule();
    };
    schedule();
    let wasOnline: boolean | null = null;
    const removeNetwork = onNetworkChange((state) => {
      const online = networkConnected(state);
      // Another network (Wi-Fi ↔ cellular, a VPN): asked again at once.
      if (online && wasOnline !== null) {
        attempt = 0;
        void check();
      }
      wasOnline = online;
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      attempt = 0;
      void check();
    });
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      removeNetwork();
      foreground.remove();
    };
  }, [server, reason]);
  return (
    <View style={{ flex: 1, backgroundColor: p.background }}>
      <ScrollView contentContainerStyle={[styles.center, { paddingTop: insets.top + 28, paddingBottom: insets.bottom + 28, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 }]}>
        <Logo />
        <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
          {t(reason === "tooHeavy" ? "pageTooHeavy" : "offlineTitle")}
        </Text>
        {reason === "tooHeavy" ? null : reason === "errorPage" ? (
          <>
            <Text style={[styles.text, styles.centered, { color: p.text, fontWeight: "600" }]} selectable>
              {t("offlineErrorPage", { server: shortServer(server), status: String(status || "") })}
            </Text>
            <Text style={[styles.text, styles.centered, { color: p.muted, marginTop: 10 }]}>{t("offlineErrorPageHint")}</Text>
          </>
        ) : (
          <>
            <Text style={[styles.text, styles.centered, { color: p.text, fontWeight: "600" }]} selectable>
              {t("offlineServer", { server: shortServer(server) })}
            </Text>
            <Text style={[styles.text, styles.centered, { color: p.muted, marginTop: 10 }]}>{t("offlineMoved")}</Text>
            <Text style={[styles.text, styles.centered, { color: p.muted, marginTop: 10 }]}>{t("offlineHint")}</Text>
            <Text style={[styles.text, styles.centered, { color: p.muted, marginTop: 10 }]}>{t(reason === "copyFailed" ? "offlineCopyFailed" : "offlineNoCopy")}</Text>
          </>
        )}
        <Button title={t("retry")} onPress={onRetry} style={{ marginTop: 22 }} />
        <Button title={t("switchProfile")} kind="secondary" onPress={onSwitchServer} style={{ marginTop: 10 }} />
      </ScrollView>
    </View>
  );
}
