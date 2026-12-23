// The Android widgets without a phone: their React components with React
// Native and Expo stubbed (no native module, so default colours and radii),
// and react-native-android-widget's own builder. For the tests and for the
// pictures of the widget picker (scripts/widget-previews.mts).
import { createRequire, registerHooks } from "node:module";

const STUBS: Record<string, string> = {
  "react-native": `export const Platform = { OS: "node" }; export const processColor = () => 0; export const StyleSheet = { flatten: (s) => s, create: (s) => s };
    export const TurboModuleRegistry = { get: () => null, getEnforcing: () => ({}) }; export const NativeModules = {}; export const AppRegistry = {}; export const Image = {}; export const View = "View";`,
  expo: `export const requireOptionalNativeModule = () => null;`,
};
registerHooks({
  resolve: (specifier, context, next) => (specifier in STUBS ? { url: `stub:${specifier}`, format: "module", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url.startsWith("stub:") ? { format: "module", source: STUBS[url.slice(5)], shortCircuit: true } : next(url, context)),
});

export type Tree = { type: string; props: Record<string, unknown>; children?: Tree[] };
const require = createRequire(import.meta.url);
export const { buildWidgetTree } = require("react-native-android-widget/lib/commonjs/api/build-widget-tree") as { buildWidgetTree: (jsx: unknown) => Tree };
export const { renderSuite } = require("../src/widgets/android-suite") as typeof import("../src/widgets/android-suite");
export const legacy = require("../src/widgets/android") as typeof import("../src/widgets/android");
