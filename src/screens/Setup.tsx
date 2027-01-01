// First start, "Add profile" and "Switch profile": asks for an instance and
// an optional name, suggesting app.flowplan.org (or the address a managed
// installation configured), and only accepts a real Flowplan instance. With
// profiles saved, they are listed on top to switch with one tap (the title
// says which of the two one came for) – but not after "Add profile" in the
// app settings or the profile switcher, which had them: only the form, with
// Cancel at the top left. An address that already has a profile switches to
// it. A plain-http address of the
// local network (#62) gets a warning before connecting. The active profile,
// when it was never signed in, can get another address or go (#69: the
// sign-in pages' "Other server?" leads here); Cancel – and Android's back –
// returns to its page. Under "Advanced" the address can get custom HTTP
// headers (flowplan#860: a Cloudflare Access or Pangolin token), which the
// check already sends.
import React, { useEffect, useRef, useState } from "react";
import { Alert, BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { findByServer, MAX_PROFILES, ownName, profileLabel, ProfileError, type Profile, type ProfileState } from "../profiles";
import { DEFAULT_SERVER, fetchRequest as request, isPlainHttp, normalizeServer, ServerError, shortServer } from "../server";
import { addBackProgressListener, setPredictiveBack } from "../../modules/flowplan-android/src";
import { parseBackProgress } from "../back";
import { CertificateRefused, checkServerTrusting } from "../certs/review";
import { keyboardSpace } from "../safe-areas";
import { announce, Button, Logo, Screen, styles, useAndroidKeyboard, useAnnounced, usePalette } from "../ui";
import { checkHeaders, type CustomHeader, type HeaderProblem } from "../custom-headers";
import { store } from "../store";
import { ProfileList } from "./Profiles";
import { emptyRow, headerRows, HeadersEditor, type HeaderRow } from "./Headers";
import { SheetHeader } from "./SheetHeader";

// iOS lets fewer local names through without HTTPS (src/server.ts).
const PLATFORM = Platform.OS === "ios" ? "ios" : "android";

export function Setup({
  profiles,
  suggested,
  add = false,
  prefill,
  onConnect,
  onSwitch,
  onCancel,
  unsigned,
  onReplace,
  onRemove,
}: {
  profiles: ProfileState;
  suggested: string | null;
  // Came to add a profile, not to switch: only the form, unless a link did it.
  add?: boolean;
  // An instance a link asked for (flowplan#972, App.tsx): its address in
  // the field, to add with one tap.
  prefill?: string | null;
  onConnect: (server: string, name: string, headers: CustomHeader[]) => void;
  onSwitch: (id: string) => void;
  onCancel?: () => void;
  // The active profile when it was never signed in (profile-picker.ts).
  unsigned?: Profile | null;
  onReplace?: (id: string, server: string, name: string, headers: CustomHeader[]) => void;
  onRemove?: (id: string) => void;
}) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  // Android's edge-to-edge window does not shrink for the keyboard: the list
  // ends above it, and Android scrolls the field being typed in into what is
  // left (flowplan#1568). 0 on iOS, where KeyboardAvoidingView does it.
  const keyboard = keyboardSpace(useAndroidKeyboard(), insets.bottom);
  const adding = profiles.profiles.length > 0;
  const [value, setValue] = useState(prefill ? shortServer(prefill) : adding ? "" : shortServer(suggested || DEFAULT_SERVER));
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // "Advanced": the custom headers for the address (flowplan#860).
  const [advanced, setAdvanced] = useState(false);
  const [rows, setRows] = useState<HeaderRow[]>([]);
  const [problems, setProblems] = useState<(HeaderProblem | null)[]>([]);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const plainHttp = isPlainHttp(value, PLATFORM);
  useAnnounced(plainHttp && `${t("httpWarningTitle")}. ${t("httpWarning")}`);
  const named = rows.filter((row) => row.name.trim()).length;
  const advancedTitle = `${t("advanced")}${!advanced && named ? ` (${named})` : ""}`;
  // Changing the address of the profile never signed in (the form below
  // edits it instead of adding one).
  const [editing, setEditing] = useState<Profile | null>(null);
  const formOnly = add && adding && !editing && !prefill && !!onCancel;
  const fixable = unsigned && onReplace && onRemove ? unsigned : null;

  const startEditing = (profile: Profile) => {
    setEditing(profile);
    setValue(shortServer(profile.server));
    setName(ownName(profile));
    setError("");
    const saved = store.customHeaders(profile.id);
    setRows(headerRows(saved));
    setProblems([]);
    setAdvanced(saved.length > 0);
    setTimeout(() => input.current?.focus(), 50);
  };
  const stopEditing = () => {
    setEditing(null);
    setValue("");
    setName("");
    setError("");
    setRows([]);
    setProblems([]);
    setAdvanced(false);
  };
  const remove = (profile: Profile) =>
    Alert.alert(t("removeProfileTitle"), t("removeProfileConfirm", { name: profileLabel(profile) }), [
      { text: t("cancel"), style: "cancel" },
      { text: t("removeProfile"), style: "destructive", onPress: () => onRemove?.(profile.id) },
    ]);

  // Android's back: out of the address form, then back to the page.
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    if (editing) {
      stopEditing();
      return true;
    }
    if (!onCancel) return false;
    onCancel();
    return true;
  };
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => back.current());
    // Android 13 to 15 ask nobody: with the predictive back the system leaves
    // the app, unless the app has said that back is its own.
    const gesture = addBackProgressListener((event) => void (parseBackProgress(event)?.phase === "commit" && back.current()));
    return () => {
      subscription.remove();
      gesture.remove();
    };
  }, []);
  const stepBack = !!editing || !!onCancel;
  useEffect(() => {
    if (!stepBack) return;
    setPredictiveBack(true);
    return () => void setPredictiveBack(false);
  }, [stepBack]);

  // Left while the address was still being checked: nothing is added then.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  // Said with every try: the same error once more is no change on the screen.
  // After the focus, which would talk over it.
  const fail = (text: string) => {
    setError(text);
    input.current?.focus();
    announce(text);
  };
  async function connect() {
    setError("");
    // The headers first: nothing is asked with a wrong one.
    const checked = checkHeaders(rows);
    setProblems(checked.problems);
    if (checked.problems.some(Boolean)) {
      setAdvanced(true);
      return;
    }
    setBusy(true);
    let origin = "";
    try {
      origin = normalizeServer(value, PLATFORM);
      // Already a profile: switch to it, no second one for the same instance
      // (the same address when changing it: back to its page).
      const existing = findByServer(profiles, origin);
      if (existing) return onSwitch(existing.id);
      if (!editing && profiles.profiles.length >= MAX_PROFILES) throw new ProfileError("tooMany");
      // A certificate the device does not trust is asked about (certs/review.ts).
      const headers = Object.fromEntries(checked.headers.map((header) => [header.name, header.value]));
      await checkServerTrusting(origin, request, headers);
      if (left.current) return;
      if (editing) onReplace?.(editing.id, origin, name, checked.headers);
      else onConnect(origin, name, checked.headers);
    } catch (e) {
      if (left.current) return;
      if (e instanceof ProfileError) fail(t("tooManyProfiles", { count: MAX_PROFILES }));
      else if (e instanceof CertificateRefused) fail(t("certRefused", { server: shortServer(origin) }));
      else {
        const code = e instanceof ServerError ? e.code : "unreachable";
        // A proxy's sign-in: the headers are where to look.
        if (code === "proxyLogin") setAdvanced(true);
        fail(t(code, { server: shortServer(origin || value), detail: e instanceof ServerError ? shortServer(e.detail) : "" }));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {formOnly ? (
        <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
          <SheetHeader title={t("addProfile")} out="cancel" onOut={onCancel} />
        </View>
      ) : null}
      <KeyboardAvoidingView style={{ flex: 1, paddingBottom: keyboard }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView
          contentContainerStyle={[
            styles.center,
            { paddingTop: insets.top + 28, paddingBottom: (keyboard ? 0 : insets.bottom) + 28, paddingLeft: insets.left + 24, paddingRight: insets.right + 24 },
            // Below the header, in line with its word, as in the sheets.
            formOnly ? { justifyContent: "flex-start", paddingTop: 20, paddingLeft: insets.left + 20, paddingRight: insets.right + 20 } : null,
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {formOnly ? null : <Logo />}
          {formOnly ? (
            <Text style={[styles.small, { color: p.muted }]}>{t("addProfileText")}</Text>
          ) : editing ? (
            <>
              <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
                {t("changeAddress")}
              </Text>
              <Text style={[styles.text, styles.centered, { color: p.muted }]}>{t("changeAddressText", { name: profileLabel(editing) })}</Text>
            </>
          ) : adding ? (
            <>
              <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
                {t(add ? "addProfile" : "switchProfile")}
              </Text>
              <Text style={[styles.label, { color: p.text, marginTop: 4 }]}>{t("yourProfiles")}</Text>
              <ProfileList profiles={profiles.profiles} active={profiles.active} onSwitch={onSwitch} />
              {fixable ? (
                <View style={{ marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
                  <Text style={[styles.small, { color: p.text, fontWeight: "600" }]}>{t("notSignedInTitle", { name: profileLabel(fixable) })}</Text>
                  <Text style={[styles.small, { color: p.muted, marginTop: 4 }]}>{t("notSignedInText")}</Text>
                  <View style={[styles.row, { marginTop: 12 }]}>
                    <Button title={t("changeAddress")} kind="secondary" onPress={() => startEditing(fixable)} style={{ flexGrow: 1 }} />
                    <Button title={t("removeProfile")} kind="danger" onPress={() => remove(fixable)} style={{ flexGrow: 1 }} />
                  </View>
                </View>
              ) : null}
              {add ? null : (
                <Text accessibilityRole="header" style={[styles.label, { color: p.text, fontSize: 17, marginTop: 30, marginBottom: 6 }]}>
                  {t("addProfile")}
                </Text>
              )}
              <Text style={[styles.small, { color: p.muted, marginTop: add ? 30 : 0 }]}>{t("addProfileText")}</Text>
            </>
          ) : (
            <>
              <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
                {t("setupTitle")}
              </Text>
              <Text style={[styles.text, styles.centered, { color: p.muted }]}>{t("setupText")}</Text>
            </>
          )}
          <Text style={[styles.label, { color: p.text }]}>{t("label")}</Text>
          <TextInput
            ref={input}
            accessibilityLabel={t("label")}
            value={value}
            onChangeText={(next) => {
              setValue(next);
              // The message was about the address before.
              setError("");
            }}
            onSubmitEditing={connect}
            placeholder={t("placeholder")}
            placeholderTextColor={p.muted}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="url"
            keyboardType="url"
            textContentType="URL"
            returnKeyType="go"
            spellCheck={false}
            style={[styles.input, { color: p.text, backgroundColor: p.field, borderColor: error ? p.error : p.fieldLine }]}
          />
          {/* Right below its field, above everything optional (flowplan#1613). */}
          {error ? <Text style={[styles.small, { color: p.error, marginTop: 8 }]}>{error}</Text> : null}
          {plainHttp ? (
            <View accessible style={{ marginTop: 10, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
              <Text style={[styles.small, { color: p.text, fontWeight: "600" }]}>{t("httpWarningTitle")}</Text>
              <Text style={[styles.small, { color: p.muted, marginTop: 4 }]}>{t("httpWarning")}</Text>
            </View>
          ) : null}
          <Text style={[styles.label, { color: p.text }]}>{t("nameLabel")}</Text>
          <TextInput
            accessibilityLabel={t("nameLabel")}
            value={name}
            onChangeText={setName}
            onSubmitEditing={connect}
            placeholder={t("namePlaceholder")}
            placeholderTextColor={p.muted}
            maxLength={60}
            autoCorrect={false}
            returnKeyType="go"
            style={[styles.input, { color: p.text, backgroundColor: p.field, borderColor: p.fieldLine }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={advancedTitle}
            accessibilityState={{ expanded: advanced }}
            onPress={() => {
              if (!advanced && !rows.length) setRows([emptyRow()]);
              setAdvanced(!advanced);
            }}
            style={{ marginTop: 8, minHeight: 44, justifyContent: "center" }}
          >
            <Text style={[styles.label, { color: p.text, marginTop: 0, marginBottom: 0 }]}>{`${advanced ? "▾" : "▸"} ${advancedTitle}`}</Text>
          </Pressable>
          {advanced ? (
            <View>
              <Text style={[styles.label, { color: p.text, marginTop: 0, marginBottom: 4 }]}>{t("customHeaders")}</Text>
              <Text style={[styles.small, { color: p.muted }]}>{t("customHeadersText")}</Text>
              <HeadersEditor
                rows={rows}
                problems={problems}
                onChange={(next) => {
                  setRows(next);
                  setProblems([]);
                }}
              />
              <Text style={[styles.small, { color: p.muted, marginTop: 10 }]}>{t("customHeadersSignIn")}</Text>
            </View>
          ) : null}
          {adding ? null : <Text style={[styles.small, styles.centered, { color: p.muted, marginTop: 18 }]}>{t("setupHint")}</Text>}
          <Button title={busy ? t("connecting") : editing ? t("save") : adding ? t("add") : t("connect")} busy={busy} onPress={connect} style={{ marginTop: 16 }} />
          {editing ? (
            <Button title={t("cancel")} kind="secondary" onPress={stopEditing} style={{ marginTop: 10 }} />
          ) : onCancel && !formOnly ? (
            <Button title={t("cancel")} kind="secondary" onPress={onCancel} style={{ marginTop: 10 }} />
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
