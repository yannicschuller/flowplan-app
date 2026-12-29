# Store material

Everything for the App Store and Google Play listings, in German (`de-DE`), English (`en-US`), Spanish (`es-ES` in both, one neutral Spanish for Spain and Latin America), French (`fr-FR`), Hindi (App Store `hi`, Google Play `hi-IN`), Polish (App Store `pl`, Google Play `pl-PL`), European Portuguese (`pt-PT` in both), Brazilian Portuguese (`pt-BR` in both), Russian (App Store `ru`, Google Play `ru-RU`), Simplified Chinese (App Store `zh-Hans`, Google Play `zh-CN`) and Traditional Chinese (App Store `zh-Hant`, Google Play `zh-TW` – the names `deliver` and `supply` use for them). The folders follow the layout fastlane reads:

- `app-store/` for `deliver` (`fastlane ios metadata`);
- `google-play/` for `supply` (`fastlane android metadata`).

So texts and images can be uploaded with one command or copied into App Store Connect and Play Console by hand.

| What | Where |
| --- | --- |
| App name, subtitle, description, keywords, promotional text, release notes | `app-store/<locale>/*.txt` |
| Support, marketing and privacy URLs | `app-store/<locale>/{support,marketing,privacy}_url.txt` |
| Privacy policy as text (Apple TV has no browser; required as soon as the app record has a tvOS version) | `app-store/<locale>/apple_tv_privacy_policy.txt` |
| Categories, copyright, age rating | `app-store/{primary,secondary}_category.txt`, `copyright.txt`, `app_rating_config.json` |
| Notes and name for App Review | `app-store/review_information/` (demo account and contact: environment, see below) |
| iPhone 6.9" (1320×2868), iPhone 6.5" (1284×2778), iPad 13" (2064×2752) | `app-store/screenshots/<locale>/NN-name-<device>.png` (8 each, see [Screenshots](#screenshots)) |
| Universal creative asset 5244×2950 (16:9) for the product page header and search results, iOS 27 | `app-store/creative/<locale>/universal.png` (see [Creative assets](#creative-assets)) |
| App preview video, 886×1920, about 24 s, 30 fps, H.264 with a silent AAC track | `app-store/preview/<locale>/flowplan-preview-iphone.mp4` (see [Preview video](#preview-video)) |
| Play title, short and full description, release notes | `google-play/<locale>/*.txt`, `changelogs/<versionCode>.txt` |
| Phone (1080×1920), 7" tablet (1200×1920), 10" tablet (1600×2560) | `google-play/<locale>/images/{phone,sevenInch,tenInch}Screenshots/N.png` |
| Feature graphic 1024×500, icon 512×512 | `google-play/<locale>/images/featureGraphic.png`, `icon.png` |
| App icon 1024×1024 (App Store, no transparency) and 512×512 (Play) | `icons/` |
| Preview GIFs (README, website) | `preview/flowplan-{de,en,fr,zh}.gif` (see [Preview video](#preview-video)) |

All icon sizes inside the apps are generated with `npm run icons`: the iOS asset catalog and the Android mipmaps, including adaptive icons and splash screens. Screenshots, video and GIFs are generated too (below and the main README).

`npm test` (part of `npm run check`) checks the listing: the language folders of both stores, App Store and Play limits for every language (name and subtitle 30 characters, keywords 100 bytes without spaces after commas, promotional text 170, descriptions 4000, Play short description 80, changelogs 500; characters counted as Unicode code points), no other apps' names, and every screenshot's size, PNG without alpha and count ([`test/store.test.ts`](../test/store.test.ts)). The keywords are checked in bytes, the stricter reading of Apple's limit: a Chinese character is 3 bytes in UTF-8, so the Chinese keywords hold about 30 characters (`zh-Hans/keywords.txt`: 90 bytes).

## Spanish, Hindi, Polish, Portuguese and Russian

Spanish, Hindi, Polish, European Portuguese and Russian have their texts (name, subtitle, keywords, promotional text, description, release notes; Play title, descriptions and changelogs), their own App Store screenshots, creative asset and Google Play images, made like the others ([Screenshots](#screenshots)). Not yet: their App Store preview videos (`NO_PREVIEW` in [`test/store.test.ts`](../test/store.test.ts); `npm run preview` knows only de, en, fr and zh so far) – App Store Connect shows no preview for them until then.

- **App Store Connect** names them *Spanish (Spain)* (*Spanisch (Spanien)*), *Hindi* (*Hindi*), *Polish* (*Polnisch*), *Portuguese (Portugal)* (*Portugiesisch (Portugal)*) and *Russian* (*Russisch*). `fastlane ios metadata` creates the localizations of the version; check afterwards under the version that all five are there. Latin America (*Spanish (Mexico)*, `es-MX`) has no folder of its own: without a localization there, App Store users in Latin America see the es-ES listing or the primary language, depending on their storefront; add it in App Store Connect by hand (copying es-ES) if wanted.
- **Play Console** names them *Spanish (Spain) – es-ES*, *Hindi – hi-IN*, *Polish – pl-PL*, *Portuguese (Portugal) – pt-PT* and *Russian – ru-RU* (*Manage translations*).

Brazilian Portuguese has its own listing in both stores (`pt-BR`; App Store Connect: *Portuguese (Brazil)*, *Portugiesisch (Brasilien)*, Play Console: *Portuguese (Brazil) – pt-BR*), texts only so far: no screenshots, creative or preview video of its own yet (`TEXT_ONLY` in `test/store.test.ts`), so both stores show the en-US screenshots there.

## Simplified Chinese

The listing has a Simplified Chinese localization: `app-store/zh-Hans/` (App Store Connect: *Chinese (Simplified)*, *Chinesisch (vereinfacht)*) and `google-play/zh-CN/` (Play Console: *Chinese (Simplified) – zh-CN*). The app speaks it too (main README → Languages). Traditional Chinese (Taiwan's usage) has its own listing: `app-store/zh-Hant/` (App Store Connect: *Chinese (Traditional)*) and `google-play/zh-TW/` (Play Console: *Chinese (Traditional) – zh-TW*), texts only so far – no screenshots, creative or preview video of its own yet (`TEXT_ONLY` in `test/store.test.ts`), so both stores show the en-US screenshots there.

- **App Store.** `fastlane ios metadata` (or iOS setup with *listing*) creates the `zh-Hans` localization of the version and its texts and screenshots like any other language; `fastlane ios creative` places `creative/zh-Hans/universal.png` and `fastlane ios previews` uploads `preview/zh-Hans/`. Which localization a storefront shows depends on the storefront's languages and the device's language – check App Store Connect Help → *App Store localizations*: where a storefront (e.g. Taiwan, Hong Kong, Macao) lists only Traditional Chinese, readers there see the `zh-Hant` localization (texts only; the screenshots are the en-US ones until `zh-Hant` has its own).
- **Mainland China stays excluded.** An app in the App Store of China mainland needs an ICP filing number, which Flowplan does not have. Availability is set **by hand**, fastlane does not touch it: App Store Connect → the app → *Pricing and Availability* (*Preise und Verfügbarkeit*) → *Country or Region Availability* → *Edit* → untick **China mainland** (*China (Festland)*) → *Done* → *Save*. Check it again when "all countries or regions" is chosen anew (One-click setup → What stays in the browser, step 6). Taiwan, Hong Kong, Macao, Singapore and every other country stay on.
- **Google Play** is not offered in mainland China, so nothing is excluded there. `fastlane android metadata` uploads `google-play/zh-CN/` (Play Console → *Grow users → Store presence → Main store listing → Manage translations* shows it); Play shows it to people whose device language is Simplified Chinese.
- **Preview video:** `app-store/preview/zh-Hans/flowplan-preview-iphone.mp4` and `preview/flowplan-zh.gif` exist (see [Preview video](#preview-video)); `fastlane ios previews` (iOS setup with *previews*) uploads the video. Not in Chinese yet: Play's promo video (`google-play/zh-CN/video.txt` is empty like the others).

## Screenshots

Eight per device and language, the same order everywhere, made by `npm run store:screenshots` ([`scripts/store-floating.mjs`](../scripts/store-floating.mjs)): a headline in Inter Tight with one *emphasised* word in Instrument Serif italic, the device with its real screen, and pieces cut out of that screen, lifted in front of it as cards. Labels and headlines come from the store editor's deck (`tools/store-editor/app-store-screenshots.json`), those of the second and third picture from the script (`NEW`). The iPhone pictures are drawn at 1320×2868 (the 6.5″ ones, 1284×2778, are the same at their width), the iPad ones at 2064×2752. The **store editor** (`tools/store-editor`, the MIT-licensed [app-store-screenshots](https://github.com/ParthJadhav/app-store-screenshots) editor with Flowplan's theme) makes the creative asset.

| Screen | Shows |
| --- | --- |
| `01-home` | Start page – everything in one place, on your own server |
| `02-tasks` | My tasks while a task is typed with "morgen 10:00 !1h": the field with its date and reminder chips, and the reminder it made |
| `03-together` | The kick-off document with Mara's and Jonas's live cursors; iPhone: the running call, iPad: Aylin's comment (the people have names of the listing's language in es, hi, pl, pt-PT and ru) |
| `04-glance` | German: the home screen with the widgets in two instances' colours (real renders, below); other languages: the inbox |
| `05-board` | The projects database as board |
| `06-whiteboard` | Whiteboard with notes, a flow and a mind map |
| `07-plan` | Phones: the journal; iPad: the projects as timeline |
| `08-servers` | Closer: one app, several servers (app.flowplan.org and two example.org/.net hosts) |

Everything on the screens is the real Flowplan web app – its demo workspace in the listing's language plus a few made-up pages, people, messages, a call and notifications (`scripts/store-flowplan.mjs`: `seed`, `seedChat`, `othersAtWork`, `PEOPLE`; no real persons or companies; Spanish, Hindi, Polish, Portuguese and Russian have made-up names of their own, the others share Mara, Jonas and Aylin). The made-up people get their own sessions in the throwaway data directory and act in their own browsers: they type, comment through the editor and join a call (cameras off, Chromium's fake devices).

The widgets are the real renders of the widget screenshot CI (`tools/widget-snapshots` on `ci/widget-screenshots`: the shipped SwiftUI views drawn in a simulator, flowplan-app#13), fetched from the branch `widget-screenshots` (`scripts/store-widgets.mjs`, `WIDGET_RENDERS`) and placed on a drawn wallpaper. The CI renders German sample content only, so only the German set has the widgets screen; when it renders other languages, point `WIDGET_RENDERS` at them and drop `GLANCE` in `scripts/store-captures.mjs`.

To make them again, with the Flowplan repository next to this one and its dependencies installed (and, for the Chinese and Hindi captures, system fonts with Simplified Chinese and Devanagari glyphs: on Linux `fonts-noto-cjk` and any Devanagari font such as FreeSans or Noto Sans Devanagari, on macOS they are there). The headlines need nothing installed: Inter Tight (with its Cyrillic) and Noto Sans Devanagari come with the editor (`tools/store-editor/public/fonts/brand`); in Russian and Hindi the *emphasised* word takes only the accent colour, as in Chinese (Instrument Serif has no Cyrillic or Devanagari).

```sh
npm run screenshots            # starts a Flowplan dev server per language, writes store/.cache/raw/
npm run store:captures         # whole device screens + widget home screen → tools/store-editor/public/screenshots/apple/
npm run store:editor           # the editor on http://127.0.0.1:3300 – change copy there, and the layout of the creative asset (it saves the deck)
npm run store:export           # in a second terminal: its "Export bundle → All devices", of which app-store/creative is kept
npm run store:screenshots -- --contact /tmp/review   # app-store/screenshots, and one contact sheet per device and language
npm test                       # sizes, alpha, counts
```

`npm run screenshots -- --locales fr --only iphone-69,ipad-13 --shots tasks` redoes a part (shots: home, tasks, together, chat, board, inbox, whiteboard, plan; for the creative asset also tasklist, cursors, calendar), then `store:captures -- --locales fr` and `store:screenshots`. Copy changes need only the editor and `store:screenshots`, and `store:export` for the creative asset. The cards are cut at fixed positions (`R` and `I` in the script): after new captures, look at every picture and correct them; `--only "iphone-fr-[23]"` redraws a part. Dates on the screens are relative to the day they are made. `CHROMIUM_PATH` (or `--chromium`) points Playwright to another Chromium. The PNGs are written with a 256-colour palette (sharp).

Google Play's images come from `npm run store:images` (`scripts/store-images.mjs`), not from the editor: the same screens as the App Store set in its order, with the channel in place of the closer (home, tasks, together, inbox, board, whiteboard, plan, chat), each under a headline from `CAPTIONS` (`scripts/store-style.mjs`), plus the feature graphic. They need Play's captures, which the App Store run leaves out: `npm run screenshots -- --locales es --only iphone-69,ipad-13,android-phone,android-7,android-10`, then `npm run store:images -- --locales es`. Spanish, Hindi, Polish, Portuguese and Russian have this set; German, English, French and Chinese still have the earlier one (made from captures that no longer exist; running `store:images` for them replaces it with this set).

The Flowplan dev server's first compile takes several GB of memory and disk (the dist folder `.next/store-screenshots` in the Flowplan checkout grows to 6–14 GB; delete it when done). On a small machine run one language at a time.

### Apple Watch

App Store Connect asks for them because the iPhone app contains the watch app. `NN-name-watch.png` (416×496, Series 10 and 11, 46 mm; smaller watches show them scaled) next to the iPhone's in `app-store/screenshots/<locale>/`. The workflow **Watch screenshots** (`tools/watch-snapshots`) draws the shipped screens with sample content in the watchOS simulator, in every language; look at its artifact, copy the files here without their alpha channel (`convert in.png -background black -alpha remove -alpha off -define png:color-type=2 out.png`) and upload them with `screenshots` in *iOS setup*.

## Preview video

One App Store preview per language (`app-store/preview/<locale>/flowplan-preview-iphone.mp4`), in the order and with the headlines of the screenshots (read from the editor's deck): for each scene a short card, then the real screen in motion – the start page; My tasks with a task and its "!1h" reminder typed; the kick-off document while Mara writes in it; in German the home screen with the widgets (the real renders), in the other languages the inbox; the projects board; the whiteboard – joined by cross-fades, ending on the app icon. 886×1920 (the size for 6.9″ and 6.5″ iPhones), 30 fps, H.264 with a silent AAC track, about 24 s (Apple: 15–30 s).

```sh
npm run preview                                  # all languages; needs ffmpeg and ../flowplan
npm run preview -- --locales fr --stills /tmp/review   # one language, a few frames to look at
```

It also writes `preview/flowplan-<de|en|fr|zh>.gif`. The same file can go to YouTube for Google Play's promo video (`google-play/<locale>/video.txt`).

**Upload:** `fastlane ios previews`, or iOS setup with *previews* ([One-click setup](#one-click-setup)). For every language with a localization on the version in preparation (the version of `package.json`, like the screenshots) it puts the video into *App Previews* for the 6.9″ iPhone – the API's preview type `IPHONE_67`; there is no `IPHONE_69`, and App Store Connect shows that set as 6.9″ and uses it for 6.5″ too – waits until App Store Connect has processed it (all languages together, at most 25 minutes) and sets the poster frame to `00:00:05:00` (the start page, after the first card). Before uploading it checks size (886×1920), length (15–30 s) and file size. Safe to run again: a video already there with the same checksum is kept (only its poster frame is set again); any other video in that set is replaced. A video still processing at the end is reported; the next run keeps it and sets the frame. A video whose processing failed is removed and reported, so the next run uploads it again.

By hand, if the run cannot (e.g. the version is already in review): in App Store Connect, open the version, choose the language and drag the file into *App Previews* for the 6.9″ iPhone.

## Creative assets

Since iOS 27 and iPadOS 27 (App Store Connect since 5 October 2026) a product page can have a **header** and its own **search results** image – in App Store Connect the version's tab *Header and Search Results* (German: *Kopfzeile und Suchergebnisse*), and the *Asset Library* where all images and videos of the app live. Both are optional; without a search results image the App Store shows the screenshots there as before.

Flowplan has one **universal** asset per language, `app-store/creative/<locale>/universal.png`, 5244×2950 (16:9), from the editor's *Creative: universal* deck ("several devices"):

- **Inside Apple's art safe area** (x 1921–3323, y 660–1622 – what the iPhone in portrait shows, and what the search results card shows): the line "Dein Arbeitsplatz. *Dein* Server." (per language, as large as the safe area allows), under it the sub line "Docs · Datenbanken · Whiteboards" (en "Docs · Databases · Whiteboards", fr "Docs · Bases de données · Tableaux blancs", zh-Hans "文档 · 数据库 · 白板"; the slide's `subline`), and the iPhone with My tasks (the quick task "Angebot senden morgen 10:00 !1h" just added: its reminder under *Meine Erinnerungen*, the due dates in the list), the full height of the safe area. Nothing else reaches into it.
- **Around it**, outside the safe area and cut off in the wider crops: on the left an iPad with the kick-off document and Mara's and Jonas's live cursors (no comment open), and in front of it a second iPhone with the channel and its running call; on the right an iPad with the projects database as calendar. Real captures like the screenshots (shots `tasklist`, `cursors`, `calendar`, plus the phones' `chat`: `npm run screenshots -- --only iphone-69,ipad-13 --shots tasklist,cursors,calendar`, then `store:captures`), drawn as framed image elements (`frame: "ipad"`, `frame: "iphone"`).
- **Background:** a calm gradient from Flowplan's paper to a light ultramarine (`backgroundGradient` of the slide, only this screen); the dark text stays well above 4.5:1 on it.

No hostnames (creative assets may show no URLs). To check a change, look at the safe area at full size and at about 700 px wide (a search results card on a phone is about 350 pt wide), and the whole asset; then check the crops in App Store Connect's *Preview*.

Apple's rules (App Store Connect Help → *Creative assets specifications*): header 21:9 at 3840×1646 or a universal 16:9 PNG at 5244×2950 that serves both placements; no alpha channel; one file per language; no prices, URLs, awards, other platforms' logos or Apple badges; text short and localized.

**Upload:** `fastlane ios creative`, or iOS setup with *creative* ([One-click setup](#one-click-setup)). For every language it uploads `universal.png` once into the Asset Library and places that one image as both the **header** (`PRODUCT_PAGE_HEADER_ASSET`) and the **search results** asset (`APP_STORE_SEARCH_RESULTS_ASSET`) of the version in preparation – what the steps below do in the browser. The image specification and placement groups come from App Store Connect's reference data (`appAssetLibraryRefData`). If App Store Connect refuses one of the two placements, the other is still placed, and the run ends red with App Store Connect's answer word for word and the browser step for the missing one. Safe to run again: the image is found again by a hash of the file, and a placement that already shows it is kept. A language without `universal.png` gets `header.png` and `search-results.png` (if present) each in its own place, as before.

**By hand**, if the run cannot (e.g. the version is already in review) – App Store Connect; German labels where known, Apple's English ones from its help in brackets – for each language:

1. *Apps* → Flowplan → in the sidebar the iOS version in preparation.
2. Top right, choose the language (*Deutsch*, *Englisch (USA)*, *Französisch*, *Chinesisch (vereinfacht)*).
3. Under the product page information the tab **Kopfzeile und Suchergebnisse** (*Header and Search Results*) → **Kopfzeile** (*Header*): drag `app-store/creative/<locale>/universal.png` into the field → Save.
4. **Suchergebnisse** (*Search Results*): turn on *Use header asset in search results* (it works with the universal 16:9 asset).
5. *Preview* shows both on iPhone and iPad, in both orientations; check that the line is not cut off.
6. Submit the version as usual. Approved assets can later be swapped on the live version without a new version: same tab → *Browse Assets* → choose → *Next* → *Publish*. Or upload and submit them on their own: sidebar *Asset Library* → **+** → *Upload Creative Assets*, then *Edit* → select → *Add for Review*.

## One-click setup

**Actions → iOS setup → Run workflow** ([`ios-setup.yml`](../.github/workflows/ios-setup.yml), `fastlane ios setup`) does on GitHub's macOS runner everything the App Store Connect API key allows. Re-running it is safe: what exists is kept.

1. Registers the App IDs `app.flowplan.mobile` (*App Groups*, *Push Notifications*), `app.flowplan.mobile.widgets`, `app.flowplan.mobile.share` and `app.flowplan.mobile.notifications` (*App Groups*). The app uses no Associated Domains, iCloud or Sign in with Apple.
2. Creates or reuses the *Apple Distribution* certificate and the App Store profiles of all App IDs with **fastlane match**. They are stored encrypted in the private repository `yannicschuller/flowplan-certificates`. Only this workflow writes there; builds (`build.yml`, `release.yml`) read them when the match secrets exist. If a profile lacks the App Group or push, the setup renews it once.
3. Checks that the app exists in App Store Connect.
4. Uploads texts, categories, copyright, age rating, review information and screenshots for iPhone 6.9″, iPhone 6.5″ and iPad 13″, for the version in `package.json`. It does **not** submit for review unless *submit* is on.
5. With *creative* on: the product page header and search results image of every language, `universal.png` for both ([Creative assets](#creative-assets)).
6. With *previews* on: the App Preview video of every language for the 6.9″ iPhone, with its poster frame ([Preview video](#preview-video)).

The API cannot create the app record or register the App Group. When one of them is missing, the run does everything else and then ends red, with the exact values in the log and on the run's summary page. Do the step in the browser and run it again.

### Secrets and variables

Settings → Secrets and variables → Actions:

| Name | Kind | Where to find it |
| --- | --- | --- |
| `IOS_TEAM_ID` | variable | developer.apple.com → Account → Membership details → *Team ID* |
| `APP_STORE_CONNECT_API_KEY_ID` | secret | App Store Connect → Users and Access → Integrations → App Store Connect API → *Team Keys* → **+**, name e.g. "GitHub Actions", access **Admin** → column *Key ID*. Admin is needed for certificates, identifiers and profiles. |
| `APP_STORE_CONNECT_API_ISSUER_ID` | secret | Same page, *Issuer ID* above the list |
| `APP_STORE_CONNECT_API_KEY` | secret | Content of the downloaded `AuthKey_<KeyID>.p8`, as text. It can be downloaded only once. |
| `MATCH_PASSWORD` | secret | A new random password (`openssl rand -base64 32`); also keep it in the password manager. It encrypts the certificates repository. |
| `MATCH_GIT_BASIC_AUTHORIZATION` | secret | `printf 'yannicschuller:<token>' \| base64` (see below) |
| `DEMO_USER`, `DEMO_PASSWORD`, `REVIEW_EMAIL`, `REVIEW_PHONE` | secrets | App Review's demo account and contact (below) |
| `MATCH_GIT_URL` | variable, optional | Only if the certificates live elsewhere (default `https://github.com/yannicschuller/flowplan-certificates.git`) |

**Certificates repository.** Create it at github.com/new: owner `yannicschuller`, name `flowplan-certificates`, **Private**, empty. match writes `certs/` and `profiles/` there, encrypted with `MATCH_PASSWORD`.

**Access to it** is a token sent over HTTPS, not a deploy key. This needs one secret and no SSH set-up on the Mac. Create a fine-grained personal access token (GitHub → Settings → Developer settings → Fine-grained tokens):

- resource owner `yannicschuller`;
- *Only select repositories*: `flowplan-certificates`;
- *Repository permissions → Contents*: **Read and write**.

Store `printf 'yannicschuller:github_pat_…' | base64` as `MATCH_GIT_BASIC_AUTHORIZATION`. Renew the token before it expires; builds stop signing with match without it.

**Fallback.** Without the two match secrets, builds still sign as before: with `IOS_DISTRIBUTION_CERTIFICATE` and the profile secrets if set, otherwise with Xcode's cloud signing (main README → Signing).

### Run

Actions → **iOS setup** → Run workflow, from `main`, with the default inputs. The first run usually ends with the two browser steps below; after them, run it again until it is green.

| Input | Default | What |
| --- | --- | --- |
| `identifiers` | on | App IDs and capabilities |
| `signing` | on | Certificate and profiles (match) |
| `force_profiles` | off | Renew the profiles anyway, e.g. after a capability changed |
| `age_rating` | off | `show`: the age rating answers in App Store Connect, nothing changes. `set`: answers Apple's questions on location sharing and dating (both no). Every other switch is ignored |
| `listing` | on | Texts, age rating, review information |
| `screenshots` | on | … and the screenshots; replaces those in App Store Connect |
| `creative` | off | Product page header and search results image onto the version (iOS 27): `universal.png` for both |
| `previews` | off | App Preview video of every language onto the version (iPhone 6.9″), poster frame at 5 s |
| `submit` | off | Submit the version for review; needs a processed build of that version in TestFlight. Once Apple approves it, it is released to everyone automatically. With *creative* or *previews* on, only after every asset is placed and every video processed |
| `tvos` | off | Also the Apple TV app: its App Store profile (match, platform `tvos`, with *signing*) and its listing from `app-store-tvos` (with *listing*; see [Apple TV](#apple-tv)) |
| `tvos_submit` | off | Only the Apple TV version: uploads its listing and submits it for review; ignores every other switch (see [Apple TV](#apple-tv)) |

**Only the creative assets and preview videos** (e.g. after `npm run preview` or a new `universal.png`): `identifiers`, `signing`, `listing` and `submit` off, `creative` and `previews` on (`screenshots` and `force_profiles` then do nothing). The version must already exist with its localizations (a run with *listing* creates them).

### What stays in the browser

1. **Agreements.** The Account Holder accepts the current agreement in App Store Connect → Business (and at developer.apple.com → Account). Flowplan is free: the *Paid Apps* agreement, tax forms and banking are only needed for paid apps or in-app purchases.
2. **App record**, if the run asks for it: App Store Connect → Apps → **+** → New App.
   - Platforms: **iOS**
   - Name: **Flowplan – Notes & Projects**. If the name is taken, use *Flowplan – Notizen & Projekte*.
   - Primary Language: **English (U.S.)**. It is the fallback in every country without a German listing.
   - Bundle ID: **Flowplan - app.flowplan.mobile** (registered by the run before)
   - SKU: **flowplan-ios**
   - User Access: **Full Access**
3. **App Group**, if the run asks for it: developer.apple.com → Certificates, Identifiers & Profiles.
   - Identifiers → **+** → *App Groups*. Description `Flowplan`, identifier **`group.app.flowplan.mobile`** → Register.
   - Identifiers → `app.flowplan.mobile` → App Groups → *Configure* → tick `group.app.flowplan.mobile` → Save.
   - Do the same for `app.flowplan.mobile.widgets`, `app.flowplan.mobile.share` and `app.flowplan.mobile.notifications`.
   - The next run renews the profiles by itself.
4. **App Privacy** (App Store Connect → the app → App Privacy). The API key cannot set it. Answers, as above:
   - Privacy policy URL: `https://flowplan.org/datenschutz`.
   - *Do you or your third-party partners collect data from this app?* **Yes.**
   - Data types:
     - *Contact Info*: **Name**, **Email Address**;
     - *User Content*: **Photos or Videos**, **Other User Content**;
     - *Identifiers*: **User ID**, **Device ID**.
   - For each type:
     - purpose **App Functionality** only;
     - *linked to the user's identity*: **Yes**;
     - *used for tracking*: **No**.
   - Leave everything else unselected (no Diagnostics, Usage Data, Location, Contacts, Financial Info), then **Publish**.
5. **Age rating, newer questions.** `app_rating_config.json` answers every content question with "None". It also answers "No" for advertising, age assurance, parental controls, health/wellness, gambling and unrestricted web access. Two questions are left to you in App Information → Age Rating:
   - *Messaging and Chat*;
   - *User-Generated Content*. Flowplan has comments, shared pages and public share links, so the honest answer is probably *Yes*.
6. **Pricing and Availability:** price **Free** (USD 0.00), all countries or regions **except China mainland** (no ICP filing; see [Simplified Chinese](#simplified-chinese)).
7. **Submit:** choose the build on the version page and press *Add for Review* → *Submit*, or run iOS setup with *submit* on.

## Apple TV

The Apple TV app (main README → Apple TV) is the same app record as the iPhone app: same bundle ID `app.flowplan.mobile`, SKU and Apple ID, with the **tvOS platform added** to it (App Store Connect Help → *Add platforms*). Once two platform versions are approved, the app is a universal purchase and a platform can no longer be removed. What belongs to the app record – name, subtitle, privacy policy URL, categories, age rating, App Privacy – is shared with iOS and set by the iOS listing. The tvOS version has its own description, keywords, promotional text, URLs, copyright, review notes and screenshots, in [`app-store-tvos/`](app-store-tvos) (same language folders as `app-store/`, checked by `test/store.test.ts`):

| What | Where |
| --- | --- |
| Description, keywords, promotional text, support and marketing URL | `app-store-tvos/<locale>/*.txt` (no `release_notes.txt` for the first tvOS version; add one from the second on) |
| Copyright | `app-store-tvos/copyright.txt` |
| Notes for App Review: how to get a paired display | `app-store-tvos/review_information/` (demo account and contact: the same secrets as iOS) |
| Apple TV screenshots, 3840×2160 (Apple also takes 1920×1080; 1 to 10) | `app-store-tvos/screenshots/<locale>/NN-name-appletv.png`: room, dashboard, meeting notes, presenting, board |

The app icon (layered, App Store icon 1280×768) and the Top Shelf images are in the app's asset catalog (`npm run tvos:icons`), not in App Store Connect.

**Screenshots** come from the display mock in an Apple TV 4K simulator: `npm run tvos:build`, then `npm run tvos:screenshots -- --device <udid>` (`--locales de-DE,fr-FR` for a part). The mock answers in the listing's language (`/mock/lang/<code>`, texts in `tools/display-mock-store.mjs`), the app speaks it after pairing, and a zone is chosen in which it is about ten in the morning. Traditional Chinese has texts only, like its iPhone listing.

**Upload:** `fastlane ios tvos_metadata`, or iOS setup with *tvos* and *listing* on. It uploads only after the tvOS platform exists; until then the run ends with that browser step. Nothing is submitted.

**Submit:** iOS setup with *tvos_submit* on (every other switch is ignored), or `fastlane ios tvos_submit`. It uploads the listing, takes the newest processed tvOS build of the version in `package.json` from TestFlight (Actions → Build with *tvos* and *upload* on) and submits only the tvOS version; the iOS version is not touched. Once Apple approves it, it is released automatically. Before that, on app.flowplan.org: displays are allowed, also for members, and the demo account can pair one as the review notes describe.

## Mac

The Mac App Store version is the desktop app ([flowplan-desktop](https://github.com/yannicschuller/flowplan-desktop), its `build/mas/`) in Apple's App Sandbox. **It is prepared, not published**: the download from flowplan.org stays the full version. It is signed here because the App Store's keys are here, and it joins the same app record as the iPhone app (bundle ID `app.flowplan.mobile`) with the **macOS platform added**. Once approved, that cannot be undone.

What belongs to the macOS version is in [`app-store-mac/`](app-store-mac): description, keywords, promotional text, URLs, copyright and the notes for App Review (they explain each permission). Name, subtitle, privacy policy, categories and age rating come from the iOS listing.

Everything runs from **Actions → Mac App Store** (owner only), each part a switch of its own:

1. *signing*: the installer certificate and the Mac App Store profile (match, platform `macos`). Once, and when they expire.
2. *build*: the signed `.pkg` of the flowplan-desktop *ref*, as an artifact of the run.
3. *upload*: that package to TestFlight. The *build number* must be higher than the last uploaded one of the same version.
4. *listing*: texts and review notes. Nothing is submitted.

*upload* and *listing* need the platform: App Store Connect → Apps → Flowplan → *Add Platform* → **macOS**. Without it they end with that browser step.

Before a submission: screenshots (2880×1800, PNG without transparency, 1 to 10 per language) in `app-store-mac/screenshots/<locale>/`, and a TestFlight test on a real Mac of what CI cannot show: calls and screen sharing, quick capture's shortcut and screenshot, notifications, opening at login, the device's calendars, `flowplan://` links with both apps installed.

## App Review: demo account and contact

`review_information/` holds only what may be public: the notes (`notes.txt`) and the name. The demo account and the contact for App Review are **not files in the repository** – `fastlane ios metadata` takes them from the environment and sends them along with the metadata:

| Variable | App Store Connect field |
| --- | --- |
| `DEMO_USER` | Sign-in information → user name |
| `DEMO_PASSWORD` | Sign-in information → password |
| `REVIEW_EMAIL` | Contact information → e-mail |
| `REVIEW_PHONE` | Contact information → phone (with country code, e.g. `+49 30 1234567`) |

Set them for the shell that runs fastlane (`DEMO_USER=… DEMO_PASSWORD=… bundle exec fastlane ios metadata`) or as secrets of the build machine; fastlane warns when the demo account is missing. Without `DEMO_USER`/`DEMO_PASSWORD` the account fields in App Store Connect are not written, but `deliver` then marks the version as needing no sign-in – so set the variables, or check the sign-in information in App Store Connect after the upload. `notes.txt` refers to "the sign-in information of this App Review record", which is exactly these fields.

## Privacy answers

The app itself collects nothing. It has:

- no analytics, ads or tracking SDKs;
- no third-party code apart from Expo and React Native;
- on the device only: the addresses and names of the saved profiles (instances), per profile a device token for the widgets and the last summary the widgets show – for administrators also the instance's numbers (counts and states, no personal data) – (in the keychain / Keystore), and the web view's own storage (session cookies per instance, offline data of the web app);
- for the configurable widgets: each widget's settings (ids of pages, views and properties) and the last answers they show (task titles, appointments, names of favorites …), per profile – iOS in the App Group the app shares with its widget extension (the device token in the App Group's keychain), Android in the app's own files. Pages behind a journal PIN or end-to-end encrypted show only their state; switching or leaving a profile removes its answers;
- voice memos and photos from the capture screen, what is shared through the share extension and scanned documents (with the text recognised on the device) go straight to the user's instance (a scan's PDF is deleted from the phone once it is saved);
- iOS Spotlight: titles, places and short excerpts of the active profile's pages and open tasks, in the phone's own search index (never sent anywhere); emptied when signing out or switching profiles;
- push notifications through the Flowplan push relay (push.flowplan.org, run by the developer): the app registers its APNs / FCM token there for the instance's address and gets an opaque relay token, which it hands the instance together with a public key made on the phone (the private key never leaves the device). The instance sends the notification end-to-end encrypted to that key through the relay to Apple or Google; the relay sees the device token (stored encrypted), the instance's address, the badge number and the category, never the content. The app decrypts on the device. Live Activities' push tokens are registered the same way; what an instance sends to a Live Activity is not encrypted (the system renders it). Older instances without the relay send through Expo's push service as before (push token, a general text, the badge).

Apple and Google, however, count the data that the developer's own service receives through the app. For an account on **app.flowplan.org**, run by the developer, the answers below apply. A self-hosted instance is run by its operator and is not part of this listing – also when it is one of several profiles in the app: the app sends nothing of one profile to another instance or to the developer – except, for push, the device's push token and the instance's address to the developer's push relay (also for self-hosted instances; no content). Check that the privacy policy at flowplan.org/datenschutz names the app and the push relay.

### App Store: App Privacy ("nutrition label")

- **Tracking:** No. No data is used to track people across apps or websites; there is no tracking domain in `PrivacyInfo.xcprivacy`.
- **Data collected** (all *linked to the user*, purpose *App Functionality*, not used for tracking):

  | Category | Type | Why |
  | --- | --- | --- |
  | Contact Info | Name, Email Address | Account |
  | User Content | Photos or Videos, Other User Content | Pages, uploads, comments |
  | Identifiers | User ID | Account |
  | Identifiers | Device ID | Push notifications (the push token) |
  | User Content | Audio Data | Voice memos from the capture screen (widgets, Siri), uploaded to the user's pages |

  The hosted service also writes logs of IP addresses for security. Apple's *Diagnostics* category covers crash and performance data, so leave it unselected unless the server stores such data for analysis.
- Privacy policy URL: `https://flowplan.org/datenschutz`

### Google Play: Data safety

- Does the app collect or share user data? **Yes, collects; does not share.**
- Is all data encrypted in transit? **Yes** (HTTPS only; HTTP only for local development addresses).
- Can users request deletion? **Yes**: account deletion, see the checklist.
- Data types, all *collected*, *required*, purpose *App functionality* and *Account management*:
  - **Personal info:** name, email address, user IDs;
  - **Photos and videos:** photos (if uploaded);
  - **Files and docs:** files and docs (pages, uploads).
  - **Audio:** voice or sound recordings (voice memos the user records for a page; optional).
  - **Device or other IDs:** the push token, for push notifications (shared with no one; Expo, Apple and Google only deliver).
- No location, no contacts, no financial info, no app activity for analytics.
- **Ads:** no. **Target audience:** 18+ (work and productivity app, not designed for children). **News app:** no. **Government app:** no.

### Age rating

- **App Store:** every content question is "None" (`app_rating_config.json`, in App Store Connect's current keys). With *Unrestricted Web Access* set to "No" the rating is 4+. *Messaging and Chat* and *User-Generated Content* are answered in the browser (One-click setup → What stays in the browser). The app only shows the user's own Flowplan instance, and other sites open in the system browser.
- **Google Play (IARC questionnaire):** category *Utility, Productivity, Communication, or Other*. No violence, sexuality, language, controlled substances or gambling. Users can interact and share content with each other within their workspace (comments, shared pages), which the questionnaire asks about; there is no public sharing to strangers in the app. Expected rating: Everyone / PEGI 3 / USK 0.

### Categories

- **App Store:** Productivity, secondary Business.
- **Google Play:** Productivity.

## Submission checklist

### Once: accounts and app records

1. **Apple Developer Program** (99 USD/year) at developer.apple.com, as an organisation (needs a D-U-N-S number) or as an individual. The seller name in the store is the account's name.
2. **Actions → iOS setup** (One-click setup above) does steps 2 and 3 as far as Apple allows. By hand: in **Certificates, Identifiers & Profiles**, register the App IDs `app.flowplan.mobile` (capabilities *Push Notifications* and *App Groups*: `group.app.flowplan.mobile`) and `app.flowplan.mobile.widgets` (*App Groups*). With cloud signing (API key with role *Admin*) Xcode does this itself on the first build.
3. In **App Store Connect → Apps → +**, create the app with the values in One-click setup → What stays in the browser:
   - platform iOS, name "Flowplan – Notes & Projects" (or the German name);
   - primary language English (U.S.);
   - bundle ID `app.flowplan.mobile`, SKU `flowplan-ios`, full access.
4. Create an **App Store Connect API key** (Users and Access → Integrations, access *Admin*) and store it and the team ID as secrets (One-click setup above, main README → Signing).
5. **Google Play Console** (one-time 25 USD) at play.google.com/console:
   - Personal accounts created after November 2023 must run a **closed test with at least 12 testers for 14 days** before production access. Organisation accounts are exempt (D-U-N-S needed).
   - Plan time for this.
6. In **Play Console → Create app**: name, default language, app (not game), free. Accept the declarations.
7. Create the **upload keystore** and a **service account** for the Play Developer API (Google Cloud → IAM → service account → JSON key), invite it in Play Console with release rights, and store both as secrets.
8. The very first Android upload must be done by hand in Play Console. Afterwards the API, and so the release workflow, can upload:
   - run **Release** without the Play secret;
   - download `Flowplan-<version>-android.aab` from the GitHub release;
   - upload it to *Internal testing*.

### Before the first review: blockers

- [ ] **Account deletion inside the app.** Apple requires it for apps in which an account can be created (guideline 5.1.1(v)), and Google asks for a deletion URL.
  - Flowplan currently lets only administrators delete accounts.
  - Needed: **Delete my account** in the profile settings of the web app.
  - Needed: a web page that explains deletion, for Google's *Delete account URL* field, e.g. docs.flowplan.org.
- [ ] **Sign-in hand-off texts.** The server's hand-off pages still say "Flowplan Desktop" (`/api/auth/desktop`). On iOS they are visible for a moment, on Android until you tap **open**. Make them neutral ("Flowplan-App") or detect the mobile app.
- [ ] **Deploy** the Flowplan version with mobile detection (`FlowplanMobile/` in `components/login.tsx`) to app.flowplan.org. Without it, the passkey button there tries WebAuthn inside the app and fails.
- [ ] **Demo account for Apple** on app.flowplan.org with sample content.
  - Enter it in App Store Connect → App Review Information, or set `DEMO_USER` and `DEMO_PASSWORD` for `fastlane ios metadata` (above).
  - Never commit the account: it lives in the environment or in App Store Connect only.
- [ ] Contact for App Review: `REVIEW_EMAIL` and `REVIEW_PHONE` for fastlane (above), or in App Store Connect.
- [ ] Privacy policy at flowplan.org/datenschutz mentions the apps (no tracking, data on the chosen server).

### Each release

1. Run **Actions → Release** (patch/minor/major, *upload* on and the version it becomes typed into *confirm*, e.g. `1.0.1`). iOS lands in TestFlight and Android in internal testing; without the confirmation nothing is uploaded.
2. Test on real devices:
   - first start;
   - e-mail sign-in, passkey and SSO sign-in;
   - offline page;
   - links to other sites;
   - **Profiles**: add a second instance, switch with the quick action **Switch profile** and in the app settings, rename, **Sign out and remove the profile**; after switching, widgets, badge and notifications show the active profile only, and switching back finds you still signed in;
   - an update from a version with a single address keeps that instance (as the first profile) and its sign-in;
   - **Widgets** (add each from the gallery – it shows sample data): *Flowplan* and *Flowplan Inbox* show *Open Flowplan to sign in* until you have signed in, then your tasks and inbox, and follow changes within seconds; as an administrator *Flowplan Instance*, *Flowplan Live* and *Flowplan Storage* show the instance (others see *Administrators only*), each opens its page of the administration; edit each one's setting (Live: error rate → the lock screen gauge);
   - **Configurable widgets**: add each of the ten without changing anything (it works with its defaults; *Key figure* and *Deadline* ask for a page), then edit its settings (iOS: long press → Edit Widget, lists come from the instance; Android: long press → settings). Check off a task, a habit (also in *My day*), start and stop the timer – on the home screen, without opening the app. Every data widget shows when it was last updated at the bottom; a large *Tasks* fills its rows. Widgets of the old kinds (*Database counter*, *Continue reading*, *Next appointment*) already on a screen still work. Sign out in the page: every widget says *Open Flowplan to sign in* and keeps its settings; sign in again: they fill at once. Switch profiles: nothing of the other instance stays;
   - **Live Activities / ongoing notifications**: start focus (Control Center or quick action), a meeting in a calendar view that runs now (*Open notes*), an import (indeterminate bar), a voice memo (lock the screen, *Stop* from the lock screen); as an administrator an incident (e.g. a failed backup) appears and ends when it is fixed;
   - **Siri / Shortcuts** in German, English, French, Simplified Chinese: "Notiz zu Flowplan hinzufügen", "Was steht heute in Flowplan an", "Timer in Flowplan starten", "在 Flowplan 中添加笔记", "Flowplan 今天有什么安排";
   - **Simplified Chinese** (iPhone set to 简体中文, Android to 中文（简体）): the app's screens, widgets, notifications, share sheet and permission prompts are Chinese; set to 繁體中文 they are Traditional Chinese; Control Center controls and the Action button (iOS 18); Android Quick Settings tile *New note*;
   - **Back**: the swipe from the left edge (iOS) and Android's back close an open dialog or menu first, then go from a record to its database, from a settings section to the overview and from a page to the previous one; on the start page the iOS gesture is off and Android's back leaves the app;
   - sharing into Flowplan (Android);
   - dark mode.
3. Update `release_notes.txt` (App Store) and `changelogs/<versionCode>.txt` (Play), then run `bundle exec fastlane ios metadata` / `android metadata`, or paste the texts.
4. **App Store Connect:**
   - choose the build;
   - fill App Privacy (above) and the age rating;
   - the preview videos and the creative assets: iOS setup with *previews* and *creative* (see [Preview video](#preview-video) and [Creative assets](#creative-assets));
   - set pricing *Free* and availability (without China mainland);
   - **Submit for Review**.
5. **Play Console:**
   - complete Store listing, Data safety, Content rating, Target audience, Ads (no) and App access (with the demo account);
   - promote the internal release to closed testing (if required), then to production;
   - for the promo video, upload `flowplan-preview-iphone.mp4` to YouTube and enter the URL in `google-play/<locale>/video.txt`.

### Widgets, Live Activities, Siri: what Apple and Google look at

- **Background audio (iOS) and the microphone foreground service (Android).** Voice memos keep recording when the screen locks (`UIBackgroundModes: audio`, expo-audio's `enableBackgroundRecording`); the recording shows as Live Activity / ongoing notification with *Stop*. In App Review's notes and in Play Console (App content → **Foreground service permissions** → `FOREGROUND_SERVICE_MICROPHONE`: "user-initiated voice memo recording that continues with the screen off") explain this, with a short screen recording for Play.
- **Camera (Android).** expo-image-picker brings the `CAMERA` permission for "Take a photo" on the capture screen; Play's Data safety needs no extra entry (the photo is uploaded as user content).
- **Live Activities** are started only by the person's own actions or what runs for them (focus, meeting, import, voice memo; incidents only for administrators), never for marketing.
- **Siri phrases** exist in German, English, French and Simplified Chinese (`AppShortcuts.strings`); Apple checks that each names the app.

### Screenshots of the widgets

The German store set shows the widgets as rendered by the widget screenshot CI (the shipped SwiftUI views in a simulator, see [Screenshots](#screenshots)); only the wallpaper around them is drawn. Simulator or device screenshots of the other languages would let `04-glance` show the widgets everywhere: save one as `tools/store-editor/public/screenshots/apple/<iphone|ipad>/<en|fr|zh-Hans>/glance.png` (the whole screen at the device's pixel size) and run `npm run store:export`.

### What the review notes say

`review_information/notes.txt` tells Apple what Flowplan is (open source, self-hostable) and why the first start asks for a server: to keep app.flowplan.org. It also points to the demo account (in the sign-in information fields, see above) and the **Try the demo** button and explains passkey/SSO sign-in through the system sheet. Apple sometimes rejects apps that "only wrap a website" (guideline 4.2). The native parts are worth naming if asked:

- browser hand-off sign-in;
- offline handling;
- quick actions;
- managed configuration for companies;
- profiles for several instances (work and private), each with its own device registration;
- system integration of the bars;
- share target on Android;
- configurable widgets with buttons (check off tasks and habits, timer), Live Activities, Control Center controls, App Shortcuts and Siri phrases, a native capture screen for notes, voice memos and photos.

A share extension (main README → Ideas) would strengthen that case further.
