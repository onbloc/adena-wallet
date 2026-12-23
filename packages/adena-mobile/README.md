# Adena Mobile

React Native (CLI, New Architecture, Hermes) wallet for iOS and Android. Both platforms share one design system, *ADENA / Bold Monochrome*.

## Getting started

### Prerequisites

| Tool | Version / note |
| --- | --- |
| Node.js | 26 (`.nvmrc` at the repo root; `engines` requires >= 22.11) |
| pnpm | 11.28.11 (`corepack enable` picks it up from the root `packageManager`) |
| iOS | macOS with Xcode (deployment target iOS 15.5), Ruby + Bundler for CocoaPods (`Gemfile`) |
| Android | Android Studio, JDK 17, SDK Platform 37 + Build-Tools 37.0.0, NDK 27.1.12297006, `ANDROID_HOME` set |

### Install and run

The app is a standalone pnpm project (excluded from the repository workspace, with its own
`pnpm-lock.yaml`, `pnpm-workspace.yaml` policies and `.npmrc`), so it is installed separately.

```bash
corepack enable

# repository root: only needed for the adena-module parity tests (linked via link:../adena-module)
pnpm install
pnpm build:module

# the app
cd packages/adena-mobile
pnpm install
pnpm start --reset-cache     # Metro (keep it running)

# iOS (first time, and after native dependency changes)
cd ios && bundle install && bundle exec pod install && cd ..
pnpm ios                     # or open ios/AdenaMobile.xcworkspace in Xcode

# Android (emulator running or device connected with USB debugging)
pnpm android
```

After pulling changes that add native modules, reinstall pods / rebuild the native app; a JS bundle that
imports a native module missing from the installed binary fails at startup.

Custom networks may use `http://` RPC URLs (localhost or a private address) in debug builds only, so
local nodes work. Release builds require `https://`; iOS also gets `NSAllowsLocalNetworking` only in
Debug, added by an Xcode build phase rather than `Info.plist`.

| Script | Purpose |
| --- | --- |
| `typecheck` | `tsc --noEmit` |
| `lint` | ESLint, including the rule that UI components may not import services, repositories, stores or the DI container |
| `test` | Jest unit and component tests (no simulator needed) |
| `bundle:check` | Production Metro bundle without native tooling |

### Storybook (UI QA without a native build)

Pages and components take props only, so every screen state can be reviewed in a browser through react-native-web:

```bash
pnpm storybook          # http://localhost:6006
pnpm build:storybook    # static build in storybook-static/ (shareable)
```

* Stories live next to their component (`*.stories.tsx`); shared sample data is in `src/stories/fixtures.ts`.
* Each story renders inside a 390 x 844 phone frame with the app's Inter fonts and safe-area insets (`.storybook/preview.tsx`).
* `__tests__/stories.test.tsx` renders every story under Jest (portable stories), so a story that throws fails `pnpm test`.
* The web build approximates native rendering. Native-only behaviour (keyboard, biometrics, overlay sheet window) still needs a simulator check.

### Tests

* `pnpm test` runs every Jest suite; `pnpm test:coverage` adds a coverage report for `src/` (written to `coverage/`).
* Unit tests live in `__tests__/unit/`, one file per source file, mirroring `src/` (e.g. `src/utils/amount.ts` → `__tests__/unit/utils/amount.test.ts`). Pages and containers are flattened by folder name (`__tests__/unit/components/pages/send-amount.test.tsx`, `__tests__/unit/containers/send-amount-screen.test.tsx`).
* Cross-cutting scenario tests stay at the top of `__tests__/` (dApp flow, migrations, hardening, adena-module parity).
* Shared helpers: `createTestContainer` (in-memory DI container with fake chain/HTTP), `renderScreen`/`setupWallet` for containers, `query-wrapper` for query hooks.
* Known bugs found while writing tests are recorded as `it.todo` / `it.skip` with the expected behavior.

### E2E (Maestro)

Flows live in `e2e/flows`, reusable steps in `e2e/subflows`. They drive an installed build through testIDs and visible text.

```sh
# Install the CLI once: https://docs.maestro.dev/getting-started/installing-maestro
pnpm e2e                                  # every flow on the booted simulator/emulator
pnpm e2e:smoke                            # onboarding + lock/unlock only
pnpm e2e --device <udid> e2e/flows/07-dapp-connect.yaml
E2E_PLATFORM=ios pnpm e2e                 # force a platform when both are connected
```

* `e2e/run.sh` derives the test account address and builds the dApp deep links with `scripts/dapp-request.mjs`, then passes them to Maestro as env vars. Override `E2E_MNEMONIC`, `E2E_PASSWORD`, `E2E_RECIPIENT`, `E2E_CHAIN` as needed.
* The app id differs per platform (Android `app.adena`, iOS `app.adena.Adena`). The runner takes it from `E2E_PLATFORM` (`android` or `ios`), a `--platform`/`-p` passed to Maestro, and each id of a `--device`/`--udid` list (Android when `adb devices` lists it, otherwise iOS). These must agree, and a device list may not mix platforms; otherwise the run stops before Maestro starts. With none of them, a connected Android device or emulator wins over the iOS simulator. Without an explicit device it also passes `--platform` to Maestro, so the device it picks matches the app id. It prints the resolved platform and app id to stderr.
* Every flow starts from a wiped app (`clearState` plus `clearKeychain` on iOS). **Run it on a dedicated simulator**, not one holding wallets you care about: `xcrun simctl create "Adena E2E" ...`, then install the `.app` from DerivedData with `xcrun simctl install`.
* Debug builds need Metro running (`pnpm start`). A release build embeds the bundle and needs nothing else.
* Flows never broadcast a transaction; the dApp flow rejects the signing request, so the default account needs no balance.

### Cloud backup (iCloud / Google Drive)

Settings → *iCloud backup* (iOS) / *Google Drive backup* (Android) saves an encrypted copy of every keyring (recovery phrases, private keys, account names and indices) to the user's own cloud. The welcome screen offers *Restore from iCloud / Google Drive*.

* **Encryption**: the vault cipher (scrypt + XChaCha20-Poly1305) with a separate *backup password* and a costlier scrypt (`N = 2^17`, `src/security/backup-codec.ts`). The file faces unlimited offline guessing, so the backup password follows the same rule as a new wallet password (12+ characters, zxcvbn score 3+), must differ from the wallet password, and is never stored (its fields opt out of iCloud Keychain / Google Password Manager autofill). Only the backup id, date and revision are readable without it; all three are checked against the encrypted copy. KDF parameters read from a file are capped at `N = 2^18` (256 MiB), and the envelope (salt, nonce, ciphertext) and the account layout (indices below 2^31, at most 100 keyrings / 1000 accounts, names up to 256 characters) are validated before any key is derived or any vault is written; a damaged file is never counted as a wrong password.
* **Storage**: `CloudBackupStore` (`src/repositories/cloud-backup/`) over the `AdenaCloudBackup` TurboModule (`src/native/NativeAdenaCloudBackup.ts`), one file per wallet: `adena-backup-<id>.json`.
  * iOS: `ios/AdenaMobile/AdenaCloudBackupStore.swift` + `AdenaCloudBackup.mm`, the app's iCloud container `Documents` folder. Info.plist declares no `NSUbiquitousContainers`, so iCloud Drive does not show the folder.
  * Android: `android/app/src/main/java/com/adena/cloudbackup/`, the Drive `appDataFolder` (hidden from the user's Drive) via Drive REST v3. The OAuth access token comes from the Google Identity Services Authorization API and never leaves native code.
* **Sync**: nothing is uploaded without the backup password. After accounts or keyrings change, the backup screen shows *Back up again* and the settings row shows *Out of date*. Each write bumps a revision in the file; a device whose last known revision differs (another device wrote, or the cloud copy was rolled back or damaged) shows *Updated on another device* / *Older backup found* and replaces the file only after an explicit *Replace*.
* **Restore**: backup password (throttled like the wallet password, with its own counter that a factory reset keeps) → new wallet password → `WalletService.restoreWallet`, which restores account order, avatar colors and the selected account, and removes the new vault again if any account fails to rebuild. On iOS the welcome screen offers the restore whenever iCloud is available (a fresh install may not have synced the file list yet); the restore page lists files through `NSMetadataQuery`, starts downloading placeholders and offers *Check again*.
* **Reset / delete**: a factory reset leaves the cloud copy alone. Only the backup screen deletes, and only the backup this wallet made or restored, after a confirmation and the wallet password; onboarding and the restore page cannot delete, so a reset device cannot remove the only recovery copy.

One-time setup outside the repository:

1. **Apple** (developer account): create the iCloud container `iCloud.app.adena.Adena`, enable the iCloud capability on the App ID `app.adena.Adena` and assign the container to it, then regenerate the provisioning profiles. The entitlements (`ios/AdenaMobile/AdenaMobile.entitlements`) already list the container; a device build fails to sign until the profile includes it.
2. **Google Cloud** (project that owns the app):
   * Enable the *Google Drive API* and add the `https://www.googleapis.com/auth/drive.appdata` scope to the OAuth consent screen, and publish the consent screen (plus any verification it asks for) before release.
   * Create an OAuth client of type *Android* for package `app.adena` with the SHA-1 of each signing key (debug keystore, upload key, and the Play App Signing key from the Play Console). The Authorization API matches the app by package name and certificate, so no client id is read by the app.
3. Rebuild the native apps (`pod install`, Gradle) after pulling this change.

On-device checks (not covered by Jest):

* iOS, signed in to iCloud with iCloud Drive on: back up, delete the app, reinstall, restore. Signed out of iCloud: the settings row and the restore option are hidden. Full iCloud storage: *iCloud storage is full*.
* iOS, second device on the same Apple Account: the backup appears after iCloud sync (it can take a while) and restores.
* Android with Play services: first backup shows the Google account / consent sheet; cancel shows *Not signed in*; airplane mode shows *Can't reach Google Drive*; the file does not appear in the Drive app. Revoke access at myaccount.google.com → the backup screen offers *Try again* and asks again.
* Both: wrong backup passwords start the back-off after the free attempts; *Delete backup* removes the file; a factory reset keeps it.
* Both, two devices on one account: restore on device B, back up on device A → B shows *Updated on another device* and asks before replacing.
* iOS, fresh install with an existing backup: *Restore from iCloud* shows at once; the list fills in (or *Check again* finds it) once iCloud metadata syncs, and a not-downloaded file restores. Back up with the device locked right after: the upload is not held back by file protection.
* Android: leave the consent sheet open, kill the app's activity (Don't keep activities) and return: the call fails after the timeout instead of hanging; revoke the token mid-session: the next request clears it and retries once.

### Push notifications (FCM)

Settings → *Notifications* opens a screen with *Allow notifications* and one switch per category (*Received*, *Sent*, *Swaps*, hidden where `FEATURES.swap` is off, as on iOS; `src/domain/notification.ts`). The server sends the pushes; the app only registers the device and its filters.

* **Transport**: Firebase Cloud Messaging on both platforms (`@react-native-firebase/messaging`, `src/infrastructure/push/firebase-push-messaging.ts`). `firebase.json` turns FCM auto-init off, so no FCM token exists until the user turns notifications on.
* **Permission**: turning the switch on asks the OS (iOS prompt / Android 13+ `POST_NOTIFICATIONS`); the switch stays off if it is refused, and the screen links to the system settings. *Enable* on the onboarding *Turn on push notifications* step does the same but only saves the choice; the device registers when onboarding finishes. *Skip* leaves notifications off.
* **Registration** (`NotificationService`): `PUT {notificationApiBase}/v1/devices/{installationId}` with `{ token, platform, subscriptions: [{ chainId, address, publicKey, signature }], topics, relayTopics?, locale }`. Turning notifications off (or revoking the OS permission) sends `DELETE /v1/devices/{installationId}`, relay wake-ups included (see *Web dApps over the relay*); a factory reset does the same and drops the FCM token. Syncs run on unlock, account/network changes, app foreground, token refresh and every switch change, and are skipped when nothing changed.
* **Device identity**: each install creates a random `installationId` and a 256-bit `deviceSecret`. Both requests send `Authorization: Bearer <deviceSecret>`. On a `409` (the id is bound to another secret) the app creates a new identity and registers again.
* **Address ownership**: only accounts with a key subscribe (watch-only accounts do not), up to 20 per device (`MAX_PUSH_SUBSCRIPTIONS`). Each subscription carries a secp256k1 signature by the account key over SHA-256 of `buildSubscriptionProofMessage` (`src/domain/notification.ts`):
  ```text
  Adena push subscription
  installation: <installationId>
  secret: <hex SHA-256 of deviceSecret>
  chain: <chainId>
  address: <address>
  ```
  `publicKey` is the base64 33-byte compressed key and `signature` the base64 64-byte `r||s`. Proofs are signed while the wallet is unlocked and stored, so syncs while locked reuse them; an address without a proof is left out until the next unlocked sync.
* **Scope**: only the current network is subscribed, and only on chains the server follows (`PUSH_SUPPORTED_CHAIN_IDS`: `gnoland-1`; builds on the dev servers, including `qa` uploads, also allow `onyx-1`). Switching networks replaces the subscriptions, so pushes for the previous network stop. On other networks the device stays registered with no addresses.
* **Taps**: tapping a push opens *Activity* after unlock, switching to the account it was sent for when that account is on the current network. Foreground pushes are shown as a toast only while unlocked.
* **App Check**: requests carry `X-Firebase-AppCheck` (Play Integrity on Android, App Attest with DeviceCheck fallback on iOS, the debug provider in `__DEV__` builds). App Check starts on the first registration, so devices that never turn notifications on never attest.
* `REMOTE_RESOURCES.notificationApiBase` comes from the server environment (see *Server environments*); registration is a no-op while it is empty.

One-time setup outside the repository:

1. **Firebase**: add an Android app (`app.adena`) and an iOS app (`app.adena.Adena`) to the Firebase project, upload the APNs auth key (Project settings → Cloud Messaging).
2. Put `google-services.json` in `android/app/` and `GoogleService-Info.plist` in `ios/AdenaMobile/`. Both are git-ignored: the public repository does not ship the Adena Firebase project, so maintainers get them from the team secret store, CI writes them before a release build, and forks use their own Firebase project. Gradle applies the Google Services plugin only when the JSON exists, and the *Copy Firebase config if present* build phase copies the plist into the app bundle only when it exists. Without them the build still succeeds and *Notifications* reports that push is unavailable.
3. **Apple**: enable *Push Notifications* on the App ID and regenerate the provisioning profiles (the entitlements already carry `aps-environment`).
4. iOS now builds with dynamic frameworks (React Native Firebase 27 requires them): run `pod install` again after pulling this change.
5. **App Check**: in the Firebase console register Play Integrity for the Android app (link the Google Play project and add the release SHA-256 certificate fingerprints) and App Attest / DeviceCheck for the iOS app (Team ID and a DeviceCheck key). Enable the *App Attest* capability on the App ID (the entitlements carry `com.apple.developer.devicecheck.appattest-environment = production`) and regenerate the provisioning profiles. Debug builds use the debug provider: register the debug token the SDK logs on first launch (Android: set `FIREBASE_APP_CHECK_DEBUG_TOKEN` at build time to reuse one) under App Check › Manage debug tokens.

The registration server must enforce the following (the app relies on it):

* **App Check**: verify `X-Firebase-AppCheck` with the Firebase Admin SDK and reject requests without a valid token.
* **Device secret**: store only a hash of `deviceSecret`. The first `PUT` for an id binds it; later `PUT`/`DELETE` with another secret get `409`. Never log the secret.
* **Proofs**: rebuild the proof message from the path id, the SHA-256 of the presented secret, `chainId` and `address`; verify the signature and that `bech32(prefix, ripemd160(sha256(publicKey)))` equals `address`. Reject the request if any proof fails.
* **Input limits**: allow-listed `chainId`s with their bech32 prefixes, at most 20 subscriptions, known topics only, bounded token and body sizes, and rate limits per IP and per installation. Delete registrations whose token FCM reports as `UNREGISTERED`.
* **Secrets**: keep the FCM service account key in a secret manager with messaging-only permissions, readable only by the sender worker; do not expose the database publicly.

### Release builds (Android)

Release signing is read from Gradle properties and never committed. Create the upload key once and keep it (and its passwords) out of the repository:

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore upload.keystore -alias upload -keyalg RSA -keysize 2048 -validity 10000
keytool -list -v -keystore upload.keystore -alias upload   # SHA-1 for the Google Cloud OAuth client
```

With Play App Signing, Google holds the app signing key and the first bundle uploaded to the Play Console registers this key as the upload key. Put these in `~/.gradle/gradle.properties` (or pass `ORG_GRADLE_PROJECT_<name>` in CI):

```properties
ADENA_UPLOAD_STORE_FILE=/absolute/path/to/upload.keystore
ADENA_UPLOAD_STORE_PASSWORD=...
ADENA_UPLOAD_KEY_ALIAS=...
ADENA_UPLOAD_KEY_PASSWORD=...
```

`packageRelease` / `bundleRelease` fail if any is missing. Release builds are minified with R8 (`android/app/proguard-rules.pro`). Debug builds use the machine's `~/.android/debug.keystore`, which the Android Gradle plugin creates.

### Server environments

The push registration server and the relay come from `src/config/servers.json`:

| Environment | Push (`notificationApiBase`) | Relay (`relayUrl`) |
| --- | --- | --- |
| `dev` | `https://dev-push.adena.app` | `wss://dev-relay.adena.app` |
| `prd` | `https://push.adena.app` | `wss://relay.adena.app` |

`src/config/app-env.json` picks one. It stays unset in the repository: debug builds then use `dev` and release builds `prd`. QA/RC uploads write it from the tag (`scripts/select-server-env.mjs`): `qa` builds use `dev`, `rc` builds use `prd`, and the upload fails if the chosen environment has an empty URL. Jest replaces `servers.json` with empty URLs, so tests never reach the real servers. Both environments use the same Firebase project, so the Firebase config does not change.

### QA/RC uploads (TestFlight / Play internal testing)

`.github/workflows/mobile-qa.yml` (*[Mobile] QA Build*) and `mobile-rc.yml` (*[Mobile] RC Build*) build release binaries through the shared `_mobile-build.yml` and upload them with fastlane (`fastlane/Fastfile`): iOS to TestFlight (`fastlane ios upload`), Android to the Play *internal testing* track (`fastlane android upload`). To start a build, run the workflow from a branch (an rc from `main` only) with a label, e.g. `gh workflow run mobile-rc.yml --ref main -f label=1`. `_mobile-tag.yml` then tags the commit `adena-wallet/mobile-vX.Y.Z-<qa|rc>.<label>`, with the version from `package.json`, and the tag starts a second run that uploads to both stores. The tag ruleset below lets only that workflow's app make these tags, so they cannot be pushed by hand. To upload an existing tag again, or to one store, run the workflow with that tag as the ref (`gh workflow run mobile-qa.yml --ref adena-wallet/mobile-v1.0.0-qa.1 -f platform=ios`). iOS builds on the `xcode-27` runner.

`qa` builds are for testing against the dev servers. An `rc` build is the store candidate: it uses the prd servers, and the build checked in TestFlight / Play internal testing is the one submitted for review. Both land on the same TestFlight / internal track, told apart only by build number, so check the run's tag before submitting a build; never submit a `qa` build.

Every upload job runs `scripts/check-mobile-tag.sh` before it touches store credentials, so a re-run (including *Re-run failed jobs*) is checked again. It fails unless the person who started or re-ran the attempt is in `STORE_SUBMITTERS` / `STORE_SUBMITTER_TEAM` (the same allow-list as `extension-publish.yml`), and the ref is a mobile tag of the workflow's channel. For a tag made by `_mobile-tag.yml` that person is whoever started the run attempt that made it, which the tag's message records and GitHub confirms, since the tag itself is pushed by the `onbloc-release` app. Any commit can be tagged, and the workflow runs from the tagged commit; the tag ruleset below limits who may create the tags to the app, not which commit they point to. The `mobile-release` approval is therefore the check before the job gets signing credentials: the approver must check the exact tagged commit before approving. Self-approval is allowed, so a release maintainer can start and approve their own upload.

Both stores get the same build number, the run's creation time in unix minutes × 20 (+ 10 for an rc) + run attempt (about 600 million; Play allows up to 2.1 billion), so a re-run (including *Re-run failed jobs*) never reuses a number; a run stops at attempt 9. Uploads to each store run one at a time across refs, and the lane fails before building and again before uploading if the store already has the same or a higher build (TestFlight: the highest upload that is processing or processed, failed ones excluded; Play: the internal track), so an older run or retry, qa or rc, never lands after a newer one. Start a new run in that case; a tag on a commit from before `mobile-qa.yml` and `mobile-rc.yml` still computes the old, lower numbers, so merge `main` into that branch first. Two runs of one channel created in the same minute share numbers, so the second one fails the same way. A store job waiting for its turn is cancelled when another one queues behind it (GitHub keeps one pending job per group); re-run it if it was the newer one. The app version (`MARKETING_VERSION` / `versionName`) comes from `package.json`, and a tag for another version, or for one that is already released, is refused. An rc must also be on `main`, and once both stores have it, its tag is not built again: start a new rc with another label. The upload lanes check for a released version and an already built rc (`scripts/check-tag-open.sh`) again before the build and right before the upload, so re-running one store job does not get around it. (A local Xcode build still shows the `1.0` in the project file.)

### Release and publish

| Workflow | Run from | Does |
| --- | --- | --- |
| *[Mobile] Version Bump* (`mobile-bump.yml`) | `main` | Commits the next version to `package.json` |
| *[Mobile] QA Build*, *[Mobile] RC Build* | any branch (QA), `main` (RC) | Tags the commit, then uploads the builds from the tag (above). An rc that reached both stores also gets a GitHub prerelease with `mobile-build.json`, its build numbers |
| *[Mobile] Release* (`mobile-release.yml`) | the rc tag | Tags the rc's commit `adena-wallet/mobile-vX.Y.Z` and creates the GitHub release |
| *[Mobile] Publish* (`mobile-publish.yml`) | the release tag | Submits the rc's builds to the App Store and Google Play |

Nothing is rebuilt after the rc: Publish submits the builds in `mobile-build.json`, and `scripts/check-rc-build.mjs` checks that record against the rc's workflow run first. Release and Publish use the same allow-list as the uploads, and Publish also needs the `mobile-release` approval; the run's summary shows the build numbers to approve. Right before each submission `scripts/check-latest-release.sh` checks that the tag is still the newest release, so an old run approved or re-run late submits nothing.

Publish holds the release by default (`manual`): the App Store version waits for *Release this version* after approval, and Play gets a production draft that must be sent for review from the Play Console. `automatic` lets both go live once approved, on Play to all users; use `manual` for the first release, since Play accepts only a draft from an app that has never been published. `whats_new` is set for every language of the App Store listing; Apple needs it from the second release on. Play release notes are written in the Play Console.

Publish refuses to run while another App Store version is in review. If an App Store submission fails halfway, App Store Connect can keep an unsent review submission: submit it there, or remove its items and run Publish again.

Before the first release:

- Fill in the store listing, screenshots, privacy and content forms in both consoles, and get production access in the Play Console. Publish does not upload them.
- Keep the `onbloc-release` app on the bypass list of the tag creation ruleset only (one-time setup below): it makes the qa, rc and release tags. Any workflow in this repository can read that app's key, so the `mobile-release` approval stays the check on what gets uploaded.

Secrets on the `mobile-release` environment:

| Secret | Value |
| --- | --- |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect API key id and issuer id |
| `ASC_KEY_P8` | Contents of the `.p8` key file |
| `APPLE_TEAM_ID` | Apple Developer team id |
| `ANDROID_UPLOAD_KEYSTORE_BASE64` | `base64 -i upload.keystore` |
| `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD` | Upload key credentials |
| `PLAY_SERVICE_ACCOUNT_JSON` | Google Cloud service account JSON key |

The Firebase config comes from the repository secrets `GOOGLE_SERVICES_JSON_B64` and `GOOGLE_SERVICE_INFO_PLIST_B64` (see *Push notifications (FCM)*). The run fails if either is missing, and the iOS lane fails if the IPA does not contain `GoogleService-Info.plist`.

Repository variables (optional): `PLAY_RELEASE_STATUS` (`completed` by default; set `draft` while the Play app has never been published, then roll the draft out from the Play Console).

One-time setup:

1. **GitHub**: the workflow checks can be edited away on another ref, so enforce them in settings too. Add two tag rulesets for `adena-wallet/mobile-v*`: one that restricts creations, with the `onbloc-release` app as its only bypass, and one that restricts updates and deletions, with no bypass, so a tag never changes once made. In a single ruleset the bypass would let the app move and delete tags too. On the `mobile-release` environment, set *Deployment branches and tags* to the tag pattern `adena-wallet/mobile-v*` only, and add required reviewers.
2. **App Store Connect**: create the app record for `app.adena.Adena`. Create a *Team* API key with the *Admin* role (Xcode cloud signing creates the distribution certificate and profile with it). Do the iCloud container step from *Cloud backup* above first, or signing fails.
3. **Play Console**: create the app `app.adena`, enroll in Play App Signing, and upload the first AAB by hand (`./gradlew bundleRelease -PADENA_VERSION_CODE=1`); the API cannot create an app. Then add the Play App Signing SHA-1 to the Android OAuth client (*Cloud backup*, step 2).
4. **Service account**: in Google Cloud, create a service account and a JSON key, enable the *Google Play Android Developer API*, then invite the account's email in Play Console → *Users and permissions* with release permissions for this app.
5. **Testers**: add internal testers in TestFlight and in Play Console → *Internal testing* → *Testers*.

### Trying the dApp flow

`scripts/dapp-request.mjs` builds request links and decodes responses:

```bash
node scripts/dapp-request.mjs connect --chain dev.gnoswap
node scripts/dapp-request.mjs decode '<callback url from the connect answer>'   # prints --session and --key
# Every request below also needs: --session <id> --key <base64url>
node scripts/dapp-request.mjs send --chain dev.gnoswap --caller <g1 sender> --to <g1 recipient> --amount 1000ugnot
node scripts/dapp-request.mjs call --chain dev.gnoswap --caller <g1 sender> --pkg gno.land/r/gnoswap/gns --func Transfer --args <g1 recipient>,1000000
node scripts/dapp-request.mjs tx --chain dev.gnoswap --caller <g1 sender> --send <g1 recipient>:1ugnot --call gno.land/r/gnoswap/gns:Transfer:<g1 recipient>,1000
node scripts/dapp-request.mjs send --chain dev.gnoswap --caller <g1 sender> --to <g1 recipient> --amount 1000ugnot --no-callback
node scripts/dapp-request.mjs decode '<callback url from the browser>'
```

A connect answer carries `session: { id, key }`. Every other request names that session and signs its payload: `adena://request?payload=<p>&session=<id>&mac=<m>`, where `m` is the base64url HMAC-SHA256 of the `payload` value (after percent-decoding) under the key. The app is identified by the session, never by `dapp.url`; a request without a valid `mac` is answered `NOT_CONNECTED`. Keep the key secret. Connecting again replaces the session, and disconnecting the app, removing the account or resetting the wallet ends it. Requests use protocol `version: 2`. A connect is refused unless its answer can reach the requester alone. An https connect answer is opened only in the default browser on Android, so there it is refused when no default browser is set or another app launched it. An app-scheme callback is accepted only on Android, from an app that launched the request and opens the scheme itself; iOS apps connect with an https callback or a relay pairing code. On iOS an https answer opens the app associated with the callback's domain, else that site in the browser, and Adena cannot tell which: a native app needs a working universal link to receive it, and the callback page must not log or expose the fragment. A connect whose answer cannot be opened is undone and can be asked again; that includes an Android https answer when the default browser changed after the connect was approved. A QR connect with an https callback on Android hands the connection to the default browser (the connect screen says so): later requests must be launched by that browser, not scanned.

`node scripts/dapp-request.mjs sign --caller <g1 signer> --data '<message>' --purpose auth/SignIn` builds a `sign-arbitrary` request: params `{ signer, data, purpose }`, answered with `{ signed, signature: { pubKey: { typeUrl, value }, signature } }` like the extension's `SignArbitrary` (gno sign-data, bound to the chain id and the callback's https origin; `purpose` is required). It needs a prior connect, an https callback on the connected origin and `expiresAt`, and the signer must be the selected account (`ACCOUNT_MISMATCH` otherwise).

Answers come back in the callback's fragment (`<callback>#response=<base64url JSON>`), so read `location.hash`; the query is left as it was, and a callback must not have a fragment of its own. Over a relay session the site is only declared by the app, so the proof is bound to `adena-relay://<host>` instead of `https://<host>` and the review says the site is unconfirmed; a server takes such proofs only by accepting that origin. A server that verifies a `sign-arbitrary` answer should put a one-time nonce of its own in `data` and accept it once.

Add `--sign-only` for `sign-transaction` (signed, not broadcast). On Android an app-scheme callback is opened only in the app that launched the request when that app handles the scheme. A `sign-transaction` or `sign-arbitrary` answer to an https callback is warned about, since intent resolution does not verify the recipient, and opens only in the resolved default browser, never in another app; without one it is not delivered. Otherwise (QR requests, an Android launcher that no longer handles the scheme or that package visibility hides from Adena) the review warns that a `sign-transaction` or `sign-arbitrary` answer goes back through a link another installed app could also open; after approval it is opened as before. https callbacks on iOS and relay sessions show no warning. When nothing opens the callback, the overlay says so instead of reporting the response sent. Transaction requests (`sign-transaction`, `sign-and-broadcast`) must set `expiresAt` (ms since epoch) no more than 24 hours after the wallet receives them, or they are answered `INVALID_REQUEST`; the script sets one hour (`--expires-in <seconds>`). `expiresAt` stays optional for `connect`. `tx` builds one multi-message transaction (up to 16 messages); repeat `--send` / `--call` in the order the messages should run.


```bash
# Android: opens the overlay sheet on top of the current app
# (quoted twice: the device shell would split the link at `&`)
# `adb` (and Maestro) launch as `com.android.shell`, so an https connect sent this way is refused: open it from the
# default browser instead (e.g. as a link on a test page).
adb shell am start -a android.intent.action.VIEW -d "'adena://request?payload=<base64url JSON>&session=<id>&mac=<mac>'"
# iOS simulator: opens the in-app request screen
xcrun simctl openurl booted "adena://request?payload=<base64url JSON>&session=<id>&mac=<mac>"
```

Build the payload with `buildDappRequestUrl` (`src/deeplink/dapp-protocol.ts`) or see the protocol notes at the top of that file.

### Request links

A request can be opened as `adena://request?…` or as `https://relay.adena.app/request?…` (also `/request/`) with the same query. A callback on `relay.adena.app` is refused, since the answer would open the wallet again. Pairing links stay `adena://pair`.

The `https` form opens Adena only once `relay.adena.app` serves these two files as `application/json` without a redirect. The relay (`adena-push-service` `apps/relay`) serves them; `assetlinks.json` only once its `android_cert_sha256s` is set.

* `/.well-known/apple-app-site-association`

  ```json
  { "applinks": { "details": [{ "appIDs": ["B7JC2QW6YV.app.adena.Adena"], "components": [{ "/": "/request" }, { "/": "/request/" }] }] } }
  ```

* `/.well-known/assetlinks.json`

  ```json
  [{ "relation": ["delegate_permission/common.handle_all_urls"], "target": { "namespace": "android_app", "package_name": "app.adena", "sha256_cert_fingerprints": ["<PLAY_APP_SIGNING_SHA256>"] } }]
  ```

The App ID also needs the Associated Domains capability, otherwise signed iOS builds fail. Until the link is verified (or without Adena installed) it opens in the browser, which sends the request to the relay server.

### Web dApps over the relay

A web app, on another device (e.g. GnoSwap on a PC) or in this phone's browser, connects through the Adena relay (`adena-push-service` `apps/relay`; protocol in its `docs/relay.md`).

* **Pairing**: the app shows `adena://pair?v=1&key=<base64url 32 bytes>&pub=<base64url app X25519 key>&expiresAt=<ms>` as a QR code (valid up to 5 minutes). Scanning it in Adena subscribes to `sha256(key)`, waits up to 20 s for the app's encrypted `pair_proposal` (refused unless its key is the `pub` from the QR), and shows it as a normal connect request for the app's `https` origin. Approving sends the wallet's X25519 key; both sides derive the session key with HKDF-SHA256 (salt = pairing key). Anyone who saw the QR can read the pairing topic, so the account (`address`, `publicKey`, `chainId`) is sent only afterwards, over the session.
* **Same phone**: the web app opens the pairing link itself, then `adena://open` to bring Adena to the front for each request, which still travels over the relay. Both links open the main app, not the Android overlay. Once everything is answered, Android goes back to the browser; iOS has no way back, so a toast asks the user to return. An `adena://open` link names no session.
* **Requests**: `sign-transaction` / `sign-and-broadcast` / `sign-arbitrary` requests on the session topic go through the same validation and request sheet as deep links; the answer goes back over the relay instead of a callback URL. Sessions last 7 days and are bound to the connected app and the approving account: a request is refused while another account is selected. At most 20 sessions are kept (the oldest end first), and they end when either side sends `session_delete`, the app is disconnected in *Connected apps*, its account is removed, or the wallet is reset. A request is acked to the relay only once answered, so it comes back if Adena is closed before the user decides. An answer is stored until the relay accepts it and is resent after a lost connection or a restart, without signing or broadcasting again. Request ids must be unique: an id gets one answer, so while the first request with it is unanswered, another message with that id is acked and gets none of its own, even with other content.
* **Wake-ups**: the relay is connected only while Adena is in the foreground. Session topics are added to the push registration (`relayTopics`), so the server can push "A connected app sent a request" while the app is closed. They are registered only while notifications are on and the OS permission is granted; with notifications off, a request waits until Adena is opened.
* **Storage**: the relay client id and session keys live in the encrypted MMKV store (`relay`), wiped by a factory reset.
* `REMOTE_RESOURCES.relayUrl` comes from the server environment (see *Server environments*); pairing codes are refused while it is empty.

`scripts/relay-dapp.mjs` plays the web app against a running relay (Node 22+):

```bash
node scripts/relay-dapp.mjs --relay ws://127.0.0.1:8082 --chain dev.gnoswap
node scripts/relay-dapp.mjs --relay ws://127.0.0.1:8082 --chain dev.gnoswap --caller <g1 sender> --send <g1 recipient>:1ugnot
node scripts/relay-dapp.mjs --relay ws://127.0.0.1:8082 --chain dev.gnoswap --caller <g1 signer> --data 'Sign in' --purpose auth/SignIn
```

It prints the pairing link (render it with e.g. `qrencode -t ansiutf8 '<link>'`), waits for the approval, sends the transaction or message request if one is given, prints the answer and ends the session (`--keep` leaves it open).
