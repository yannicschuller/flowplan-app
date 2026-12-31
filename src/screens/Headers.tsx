// The custom HTTP headers of a profile (flowplan#860): rows of name and
// value, added and removed, checked by custom-headers.ts. Used in the
// setup's "Advanced" section and in the app settings. The values are typed
// like passwords (hidden, no suggestions) – they are a proxy's token.
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { t, type TextKey } from "../i18n";
import { MAX_HEADERS, type CustomHeader, type HeaderProblem } from "../custom-headers";
import { announce, Button, styles, usePalette } from "../ui";

export type HeaderRow = { key: number; name: string; value: string };
let nextKey = 1;
export const headerRows = (headers: CustomHeader[]): HeaderRow[] => headers.map((header) => ({ key: nextKey++, name: header.name, value: header.value }));
export const emptyRow = (): HeaderRow => ({ key: nextKey++, name: "", value: "" });

const MESSAGES: Record<HeaderProblem, TextKey> = {
  nameEmpty: "headerNameEmpty",
  nameInvalid: "headerNameInvalid",
  nameReserved: "headerNameReserved",
  nameDuplicate: "headerNameDuplicate",
  valueEmpty: "headerValueEmpty",
  valueInvalid: "headerValueInvalid",
  tooMany: "headerTooMany",
};
// Names the header, never its value.
export const problemText = (problem: HeaderProblem, name: string) => t(MESSAGES[problem], { name: name.trim() || "–", count: MAX_HEADERS });

export function HeadersEditor({ rows, problems = [], onChange }: { rows: HeaderRow[]; problems?: (HeaderProblem | null)[]; onChange: (rows: HeaderRow[]) => void }) {
  const p = usePalette();
  // With every check, also when it finds the same again.
  useEffect(() => {
    const found = rows.flatMap((row, index) => (problems[index] ? problemText(problems[index], row.name) : []));
    if (found.length) announce(found.join(" "));
  }, [problems]);
  const change = (key: number, patch: Partial<HeaderRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  return (
    <View>
      {rows.map((row, index) => {
        const problem = problems[index];
        return (
          <View key={row.key} style={[headerStyles.row, { borderColor: p.line }]}>
            <TextInput
              value={row.name}
              onChangeText={(name) => change(row.key, { name })}
              placeholder={t("headerName")}
              placeholderTextColor={p.muted}
              accessibilityLabel={`${t("headerName")} ${index + 1}`}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              style={[styles.input, headerStyles.field, { color: p.text, backgroundColor: p.field, borderColor: problem ? p.error : p.fieldLine }]}
            />
            <TextInput
              value={row.value}
              onChangeText={(value) => change(row.key, { value })}
              placeholder={t("headerValue")}
              placeholderTextColor={p.muted}
              accessibilityLabel={`${t("headerValue")} ${index + 1}`}
              secureTextEntry
              textContentType="none"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
              style={[styles.input, headerStyles.field, { color: p.text, backgroundColor: p.field, borderColor: problem ? p.error : p.fieldLine }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t("remove")}: ${row.name || t("headerName")}`}
              onPress={() => onChange(rows.filter((other) => other.key !== row.key))}
              style={headerStyles.remove}
            >
              <Text style={[headerStyles.removeText, { color: p.error }]}>{t("remove")}</Text>
            </Pressable>
            {problem ? <Text style={[styles.small, headerStyles.problem, { color: p.error }]}>{problemText(problem, row.name)}</Text> : null}
          </View>
        );
      })}
      <Button title={`+ ${t("headerAdd")}`} accessibilityLabel={t("headerAdd")} kind="secondary" disabled={rows.length >= MAX_HEADERS} onPress={() => onChange([...rows, emptyRow()])} style={{ marginTop: 10 }} />
    </View>
  );
}

const headerStyles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  field: { flexGrow: 1, flexBasis: 140, paddingVertical: 10 },
  remove: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  removeText: { fontSize: 15, fontWeight: "600" },
  problem: { flexBasis: "100%" },
});
