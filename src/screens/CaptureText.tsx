// The optional text of the capture sheets (flowplan#1119, src/capture-text.ts):
// "+ Text" under the title opens the field and puts the cursor in it; the
// device remembers it open. Empty, "– Text" folds it again; with text the
// control is only the field's heading.
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, Text, TextInput, type StyleProp, type TextStyle } from "react-native";
import { t } from "../i18n";
import { captureTextShown, captureTextToggle } from "../capture-text";
import { store } from "../store";
import { styles, usePalette } from "../ui";

export function CaptureText({
  value,
  onChangeText,
  style,
  minHeight,
  reset,
}: {
  value: string;
  onChangeText: (text: string) => void;
  // The field's look (the sheet's input style).
  style: StyleProp<TextStyle>[];
  minHeight: number;
  // Changes when the sheet opens anew: the device's choice is read again.
  reset?: unknown;
}) {
  const p = usePalette();
  const [open, setOpen] = useState(() => store.captureTextOpen());
  const [focus, setFocus] = useState(false);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => setOpen(store.captureTextOpen()), [reset]);
  useEffect(() => {
    if (!focus) return;
    setFocus(false);
    field.current?.focus();
  }, [focus]);
  const state = { open, text: value };
  const shown = captureTextShown(state);
  const toggle = captureTextToggle(state);
  return (
    <>
      <Pressable
        onPress={() => {
          if (!toggle) return;
          const next = toggle === "open";
          setOpen(next);
          store.setCaptureTextOpen(next);
          if (next) setFocus(true);
        }}
        disabled={!toggle}
        accessibilityRole="button"
        accessibilityLabel={toggle === "close" ? t("captureTextHide") : toggle === "open" ? t("captureTextAdd") : t("captureTextLabel")}
        accessibilityState={{ expanded: shown, disabled: !toggle }}
        hitSlop={12}
        style={{ alignSelf: "flex-start", marginTop: 12, paddingVertical: 4 }}
      >
        <Text style={[styles.small, { color: toggle ? p.brand : p.muted }]}>{`${shown ? (toggle ? "– " : "") : "+ "}${t("captureTextLabel")}`}</Text>
      </Pressable>
      {shown ? (
        <TextInput
          ref={field}
          value={value}
          onChangeText={onChangeText}
          placeholder={t("captureTextField")}
          placeholderTextColor={p.muted}
          multiline
          style={[...style, { marginTop: 6, minHeight, textAlignVertical: "top" }]}
          accessibilityLabel={t("captureTextField")}
        />
      ) : null}
    </>
  );
}
