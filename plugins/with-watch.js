// iOS: the Apple Watch app (flowplan#1471, README → Apple Watch) – a
// watchOS app of its own in the Xcode project that prebuild generates,
// embedded in the iPhone app (Embed Watch Content, the same App Store
// record), with its complications and Smart Stack widgets as a WidgetKit
// extension embedded in the watch app:
//
// - FlowplanWatch (bundle ID <app>.watchkitapp, watchOS 10): SwiftUI,
//   plugins/watch/app/*.swift, plugins/watch/shared/WatchShared.swift and
//   WatchProtocol.swift (from the FlowplanNative module, which speaks the
//   phone's side of WatchConnectivity); App Group (for the complications),
//   HealthKit (Mindful Minutes, write only, off until switched on), the
//   microphone (voice notes);
// - FlowplanWatchWidgets (bundle ID <app>.watchkitapp.complications):
//   plugins/watch/widgets/*.swift and WatchShared.swift; App Group;
// - texts from plugins/watch/locales (plugins/watch/strings.js) as .lproj
//   folders: Localizable.strings in both, AppShortcuts.strings (Siri
//   phrases) and InfoPlist.strings (permission texts) in the watch app;
// - the watch app's icon from assets/icon.png (watchOS: one 1024 pt image).
//
// Its own file references and build files per target (none shared with
// the iPhone's targets, also not WatchShared.swift, which both compile).
// New App IDs and profiles: fastlane/Fastfile IOS_TARGETS. Listed before
// with-intents and with-widget-suite in app.config.ts: mods run last-added
// first, so this runs after the widget suite linked AppIntents.framework,
// whose file reference it reuses.
const { withDangerousMod, withXcodeProject } = require("expo/config-plugins");
const plist = require("@expo/plist").default;
const fs = require("node:fs");
const path = require("node:path");
const { LANGS, lproj, localizable, shortcuts, infoPlist, stringsFile } = require("./watch/strings");
const { buildPhase } = require("./extension-target");

const APP = "FlowplanWatch";
const WIDGETS = "FlowplanWatchWidgets";
const SOURCES = path.join(__dirname, "watch");
const PROTOCOL = path.join(__dirname, "..", "modules", "flowplan-native", "ios", "WatchProtocol.swift");
const ICON = path.join(__dirname, "..", "assets", "icon.png");
const DEPLOYMENT_TARGET = "10.0";
const EMBED_WATCH = "Embed Watch Content";
const EMBED_EXTENSIONS = "Embed Foundation Extensions";
const BRAND = { red: "0.255", green: "0.275", blue: "0.902" };

const swiftIn = (dir) => fs.readdirSync(path.join(SOURCES, dir)).filter((f) => f.endsWith(".swift")).sort();
// Every Swift file of a target, by its name in ios/<target>/ and where it comes from.
const appSources = () => [
  ...swiftIn("app").map((f) => [f, path.join(SOURCES, "app", f)]),
  ["WatchShared.swift", path.join(SOURCES, "shared", "WatchShared.swift")],
  ["WatchProtocol.swift", PROTOCOL],
];
const widgetSources = () => [...swiftIn("widgets").map((f) => [f, path.join(SOURCES, "widgets", f)]), ["WatchShared.swift", path.join(SOURCES, "shared", "WatchShared.swift")]];
const LOCALIZATIONS = LANGS.map(lproj);

function appInfoPlist({ appGroup, companion }) {
  return plist.build({
    CFBundleDevelopmentRegion: "en",
    CFBundleDisplayName: "Flowplan",
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleLocalizations: LOCALIZATIONS,
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
    // The complications open the app at their screen.
    CFBundleURLTypes: [{ CFBundleURLName: "app.flowplan.watch", CFBundleURLSchemes: ["flowplanwatch"] }],
    // Where the snapshot lives for the complications (WatchShared.swift).
    FlowplanAppGroup: appGroup,
    // Instances in the local network, as on the iPhone (no arbitrary loads).
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
    // Apple refuses an upload with HealthKit but without the reading text, even for write only (ITMS-90683).
    NSHealthShareUsageDescription: infoPlist("en").NSHealthShareUsageDescription,
    NSHealthUpdateUsageDescription: infoPlist("en").NSHealthUpdateUsageDescription,
    NSMicrophoneUsageDescription: infoPlist("en").NSMicrophoneUsageDescription,
    // "Open on iPhone": the page as Handoff, as the iPad and Mac hand it over.
    NSUserActivityTypes: ["app.flowplan.page"],
    WKApplication: true,
    WKCompanionAppBundleIdentifier: companion,
    WKRunsIndependentlyOfCompanionApp: false,
  });
}

function widgetsInfoPlist({ appGroup }) {
  return plist.build({
    CFBundleDevelopmentRegion: "en",
    CFBundleDisplayName: "Flowplan",
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleLocalizations: LOCALIZATIONS,
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "XPC!",
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
    FlowplanAppGroup: appGroup,
    NSExtension: { NSExtensionPointIdentifier: "com.apple.widgetkit-extension" },
  });
}

// HealthKit: the capability only; what is shared (Mindful Minutes, write
// only) is asked at run time when the person switches it on.
const appEntitlements = (appGroup) => plist.build({ "com.apple.security.application-groups": [appGroup], "com.apple.developer.healthkit": true, "com.apple.developer.healthkit.access": [] });
const widgetsEntitlements = (appGroup) => plist.build({ "com.apple.security.application-groups": [appGroup] });

const json = (value) => JSON.stringify(value, null, 2) + "\n";

function writeAssets(dir) {
  const assets = path.join(dir, "Assets.xcassets");
  const icon = path.join(assets, "AppIcon.appiconset");
  const accent = path.join(assets, "AccentColor.colorset");
  fs.mkdirSync(icon, { recursive: true });
  fs.mkdirSync(accent, { recursive: true });
  fs.writeFileSync(path.join(assets, "Contents.json"), json({ info: { author: "xcode", version: 1 } }));
  fs.copyFileSync(ICON, path.join(icon, "icon.png"));
  fs.writeFileSync(path.join(icon, "Contents.json"), json({ images: [{ filename: "icon.png", idiom: "universal", platform: "watchos", size: "1024x1024" }], info: { author: "xcode", version: 1 } }));
  fs.writeFileSync(
    path.join(accent, "Contents.json"),
    json({ colors: [{ color: { "color-space": "srgb", components: { alpha: "1.000", ...BRAND } }, idiom: "universal" }], info: { author: "xcode", version: 1 } }),
  );
}

// The .lproj folders of a target: Localizable.strings, and for the app the
// Siri phrases and permission texts.
function writeLocalizations(dir, { app }) {
  for (const lang of LANGS) {
    const folder = path.join(dir, `${lproj(lang)}.lproj`);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "Localizable.strings"), stringsFile(localizable(lang)));
    if (!app) continue;
    fs.writeFileSync(path.join(folder, "AppShortcuts.strings"), stringsFile(shortcuts(lang)));
    fs.writeFileSync(path.join(folder, "InfoPlist.strings"), stringsFile(infoPlist(lang)));
  }
}

const withWatchFiles = (config, { appGroup, bundleIdentifier }) =>
  withDangerousMod(config, [
    "ios",
    (config) => {
      const root = config.modRequest.platformProjectRoot;
      const app = path.join(root, APP);
      const widgets = path.join(root, WIDGETS);
      for (const dir of [app, widgets]) fs.mkdirSync(dir, { recursive: true });
      for (const [name, from] of appSources()) fs.copyFileSync(from, path.join(app, name));
      for (const [name, from] of widgetSources()) fs.copyFileSync(from, path.join(widgets, name));
      fs.writeFileSync(path.join(app, "Info.plist"), appInfoPlist({ appGroup, companion: config.ios?.bundleIdentifier ?? bundleIdentifier.replace(/\.watchkitapp$/, "") }));
      fs.writeFileSync(path.join(widgets, "Info.plist"), widgetsInfoPlist({ appGroup }));
      fs.writeFileSync(path.join(app, `${APP}.entitlements`), appEntitlements(appGroup));
      fs.writeFileSync(path.join(widgets, `${WIDGETS}.entitlements`), widgetsEntitlements(appGroup));
      writeAssets(app);
      writeLocalizations(app, { app: true });
      writeLocalizations(widgets, { app: false });
      return config;
    },
  ]);

// ---- the Xcode project ----

const quoted = (value) => `"${value}"`;

function settings(name, { bundleIdentifier, extension, config, configuration }) {
  return {
    PRODUCT_NAME: quoted("$(TARGET_NAME)"),
    PRODUCT_BUNDLE_IDENTIFIER: quoted(bundleIdentifier),
    INFOPLIST_FILE: quoted(`${name}/Info.plist`),
    GENERATE_INFOPLIST_FILE: "NO",
    CODE_SIGN_ENTITLEMENTS: quoted(`${name}/${name}.entitlements`),
    CODE_SIGN_STYLE: "Automatic",
    ...(config.ios?.appleTeamId ? { DEVELOPMENT_TEAM: config.ios.appleTeamId } : {}),
    SDKROOT: "watchos",
    SUPPORTED_PLATFORMS: quoted("watchos watchsimulator"),
    WATCHOS_DEPLOYMENT_TARGET: quoted(DEPLOYMENT_TARGET),
    TARGETED_DEVICE_FAMILY: "4",
    SWIFT_VERSION: "5.0",
    SWIFT_OPTIMIZATION_LEVEL: quoted(configuration === "Debug" ? "-Onone" : "-O"),
    ...(configuration === "Debug" ? { SWIFT_ACTIVE_COMPILATION_CONDITIONS: quoted("DEBUG $(inherited)") } : { SWIFT_COMPILATION_MODE: "wholemodule" }),
    SKIP_INSTALL: "YES",
    CLANG_ENABLE_MODULES: "YES",
    ENABLE_PREVIEWS: "NO",
    ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME: "AccentColor",
    ...(extension
      ? { APPLICATION_EXTENSION_API_ONLY: "YES", LD_RUNPATH_SEARCH_PATHS: quoted("$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks") }
      : { ASSETCATALOG_COMPILER_APPICON_NAME: "AppIcon", LD_RUNPATH_SEARCH_PATHS: quoted("$(inherited) @executable_path/Frameworks") }),
    // The version follows the iPhone app's (App Store Connect checks).
    MARKETING_VERSION: quoted(config.version ?? "1.0"),
    CURRENT_PROJECT_VERSION: quoted(config.ios?.buildNumber ?? "1"),
  };
}

// A file reference of its own (never reused from another target).
function fileReference(project, file, type) {
  const uuid = project.generateUuid();
  const section = project.pbxFileReferenceSection();
  section[uuid] = { isa: "PBXFileReference", lastKnownFileType: type, path: quoted(file), sourceTree: quoted("<group>") };
  section[`${uuid}_comment`] = file;
  return uuid;
}

function buildFile(project, fileRef, name, phase, settings) {
  const uuid = project.generateUuid();
  const section = project.pbxBuildFileSection();
  section[uuid] = { isa: "PBXBuildFile", fileRef, fileRef_comment: name, ...(settings ? { settings } : {}) };
  section[`${uuid}_comment`] = `${name} in ${phase.comment}`;
  phase.object.files.push({ value: uuid, comment: `${name} in ${phase.comment}` });
  return uuid;
}

function emptyPhase(project, type, comment, target, folderType, subfolder) {
  const { uuid, buildPhase: object } = project.addBuildPhase([], type, comment, target, folderType, subfolder);
  return { uuid, object, comment };
}

function fileType(file) {
  if (file.endsWith(".swift")) return "sourcecode.swift";
  if (file.endsWith(".xcassets")) return "folder.assetcatalog";
  if (file.endsWith(".entitlements")) return "text.plist.entitlements";
  return "folder";
}

// One watchOS target: its files in a group of its own, its phases, its
// build settings; the product embedded in `host` with `embed`.
function addWatchTarget(project, { name, bundleIdentifier, extension, sources, resources, config, host, embed }) {
  if (project.pbxTargetByName(name)) return project.findTargetKey(name);
  const configurations = project.addXCConfigurationList(
    ["Debug", "Release"].map((configuration) => ({ name: configuration, isa: "XCBuildConfiguration", buildSettings: settings(name, { bundleIdentifier, extension, config, configuration }) })),
    "Release",
    `Build configuration list for PBXNativeTarget "${name}"`,
  );
  const productName = `${name}.${extension ? "appex" : "app"}`;
  const product = project.addProductFile(name, {
    basename: productName,
    group: embed.name,
    explicitFileType: extension ? "wrapper.app-extension" : "wrapper.application",
    settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] },
    includeInIndex: 0,
    path: productName,
    sourceTree: "BUILT_PRODUCTS_DIR",
  });
  const target = {
    uuid: project.generateUuid(),
    pbxNativeTarget: {
      isa: "PBXNativeTarget",
      name,
      productName: name,
      productReference: product.fileRef,
      productType: quoted(extension ? "com.apple.product-type.app-extension" : "com.apple.product-type.application"),
      buildConfigurationList: configurations.uuid,
      buildPhases: [],
      buildRules: [],
      dependencies: [],
    },
  };
  project.addToPbxNativeTargetSection(target);
  project.addToPbxProjectSection(target);
  const projectSection = project.pbxProjectSection()[project.getFirstProject().uuid];
  projectSection.attributes.TargetAttributes ??= {};
  projectSection.attributes.TargetAttributes[target.uuid] = { LastSwiftMigration: 1250 };

  const sourcesPhase = emptyPhase(project, "PBXSourcesBuildPhase", "Sources", target.uuid, "app_extension");
  const frameworksPhase = emptyPhase(project, "PBXFrameworksBuildPhase", "Frameworks", target.uuid, "app_extension");
  const resourcesPhase = emptyPhase(project, "PBXResourcesBuildPhase", "Resources", target.uuid, "app_extension");
  const children = [];
  for (const file of sources) {
    const ref = fileReference(project, file, "sourcecode.swift");
    buildFile(project, ref, file, sourcesPhase);
    children.push({ value: ref, comment: file });
  }
  for (const file of resources) {
    const ref = fileReference(project, file, fileType(file));
    buildFile(project, ref, file, resourcesPhase);
    children.push({ value: ref, comment: file });
  }
  const entitlements = `${name}.entitlements`;
  children.push({ value: fileReference(project, entitlements, fileType(entitlements)), comment: entitlements });
  // Linked by name: the build extracts App Intents metadata only from
  // targets that link AppIntents (the shortcuts of the watch app).
  if (!extension) linkSystemFramework(project, "AppIntents.framework", frameworksPhase);

  const groups = project.hash.project.objects.PBXGroup;
  const group = project.generateUuid();
  groups[group] = { isa: "PBXGroup", children, path: name, sourceTree: quoted("<group>") };
  groups[`${group}_comment`] = name;
  const root = Object.keys(groups).find((key) => typeof groups[key] === "object" && groups[key].name === undefined && groups[key].path === undefined);
  if (root) project.addToPbxGroup(group, root);

  // The host builds the target first and embeds its product.
  project.hash.project.objects.PBXTargetDependency ??= {};
  project.hash.project.objects.PBXContainerItemProxy ??= {};
  project.addTargetDependency(host, [target.uuid]);
  if (!buildPhase(project, "PBXCopyFilesBuildPhase", host, embed.name)) emptyPhase(project, "PBXCopyFilesBuildPhase", embed.name, host, embed.folderType, embed.subfolder);
  const copy = buildPhase(project, "PBXCopyFilesBuildPhase", host, embed.name);
  if (!copy.files.some((file) => file.value === product.uuid)) copy.files.push({ value: product.uuid, comment: `${productName} in ${embed.name}` });
  if (!project.pbxBuildFileSection()[product.uuid]) project.addToPbxBuildFileSection(product);
  return target.uuid;
}

// A system framework in a phase, with the file reference another target
// already has (AppIntents.framework of the widget suite) or a new one.
function linkSystemFramework(project, framework, phase) {
  const section = project.pbxFileReferenceSection();
  let ref = Object.keys(section).find((key) => !key.endsWith("_comment") && typeof section[key] === "object" && String(section[key].path ?? "").replace(/"/g, "") === `System/Library/Frameworks/${framework}`);
  if (!ref) {
    ref = project.generateUuid();
    section[ref] = { isa: "PBXFileReference", lastKnownFileType: "wrapper.framework", name: framework, path: quoted(`System/Library/Frameworks/${framework}`), sourceTree: "SDKROOT" };
    section[`${ref}_comment`] = framework;
  }
  buildFile(project, ref, framework, phase);
}

const resourcesOf = (app) => [...(app ? ["Assets.xcassets"] : []), ...LANGS.map((lang) => `${lproj(lang)}.lproj`)];

const withWatchTargets = (config, { bundleIdentifier }) =>
  withXcodeProject(config, (config) => {
    const project = config.modResults;
    const phone = project.getFirstTarget().uuid;
    const watch = addWatchTarget(project, {
      name: APP,
      bundleIdentifier,
      extension: false,
      sources: appSources().map(([name]) => name),
      resources: resourcesOf(true),
      config,
      host: phone,
      embed: { name: EMBED_WATCH, folderType: "watch2_app", subfolder: quoted("$(CONTENTS_FOLDER_PATH)/Watch") },
    });
    addWatchTarget(project, {
      name: WIDGETS,
      bundleIdentifier: `${bundleIdentifier}.complications`,
      extension: true,
      sources: widgetSources().map(([name]) => name),
      resources: resourcesOf(false),
      config,
      host: watch,
      embed: { name: EMBED_EXTENSIONS, folderType: "app_extension" },
    });
    return config;
  });

module.exports = (config, options) => {
  if (!options?.appGroup || !options?.bundleIdentifier) throw new Error("with-watch: appGroup and bundleIdentifier are required");
  return withWatchTargets(withWatchFiles(config, options), options);
};
module.exports.APP = APP;
module.exports.WIDGETS = WIDGETS;
module.exports.appInfoPlist = appInfoPlist;
module.exports.appEntitlements = appEntitlements;
module.exports.appSources = appSources;
module.exports.widgetSources = widgetSources;
