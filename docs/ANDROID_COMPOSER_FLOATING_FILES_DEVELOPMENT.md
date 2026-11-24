# Floating native composer file changes

## Requirement and classification

Float the Android composer's active file-editing module above the input area. Showing, expanding or updating the file list must not resize the composer or push the chat viewport upward. Preserve the summary, counts, compact file rows, scrolling and existing diff actions.

PATCH usability/layout correction; target Android `0.133.5-dev.1`, versionCode `490`. Preserve unrelated ongoing web changes and existing APK archives. Commit locally only.

## Steps

1. Remove the file module from the vertical composer layout and place it in the chat root overlay, above the input dock. Give it a themed opaque surface so underlying messages do not bleed through.
2. Anchor the overlay to the input dock across keyboard/composer/root layout changes. Clamp its height to the available area, preserve bounded detail scrolling, and remove listeners before root rebuild/destruction. Hide/reset when there are no active file changes.
3. Keep expansion and file/diff actions within the overlay; never modify message scroll position or reserve extra chat height for it. Update the patch version and concise changelog entry without staging unrelated edits.
4. Build and run existing Android tests offline, verify package/signature, exclusively archive the new APK, record actual validation limits, clean temporary build output and commit task-owned changes. The initial build exposed an existing package-icon XML reference to the removed `code_remote` drawable; repair it to the existing renamed `devwisp` asset so Android resources can link.

## Validation

- The entire file module is now a root overlay rather than a child of the vertical composer dock. Its appearance and expansion reserve no composer/chat height. The summary, counts, current compact rows and file/diff click handlers are retained; no chat scrolling or padding adjustments were added.
- Root, dock and overlay layout listeners update its position above the input area. The header defines the top boundary; detail scrolling is measured against available space with a 110dp cap, including keyboard/narrow-height changes. Listeners are removed before rebuilding the chat root and on Activity destruction. Empty changes reset expansion and hide the overlay. The panel uses an opaque themed surface and stays below drawer/settings/browser layers.
- Corrected the pre-existing `ic_package_foreground.xml` reference from removed `code_remote` to existing `devwisp`, resolving resource linking without adding dependencies.
- Offline `:app:assembleDebug :app:testDebugUnitTest` passed in 2m 6s: 16 suites, 124 tests, zero failures/errors/skips. No implementation-mirroring tests were added for this layout-only correction. The first sandbox attempt could not write the shared Gradle cache; the build was rerun with the approved Gradle permission.
- Verified package `com.sevencnup.codexremote`, version `0.133.5-dev.1`, versionCode `490`, minSdk 26 / targetSdk 35, with original signer SHA-256 `5201a7a330e862cd428823c3b7482bd15d351f45e2debdd246121df5bc0eced1`.
- Exclusively archived `artifacts/devwisp-android-0.133.5-dev.1-debug.apk`, 7,686,158 bytes; SHA-256 `a9a1a0995a2423c60563861f0642a270a3244cfeb574e1fb85b78d155b33741b`. Confirmed the preceding `0.133.4-dev.1` archive checksum is unchanged.
- Exercised the actual Vite update middleware with isolated fixture authentication and an in-memory HTTP response sink: unauthorized access rejected, newest-version metadata correct, full APK response byte-identical. No listener, real credentials or live chats were used.
- Device visual/gesture/keyboard acceptance is not claimed. No phone install or service restart was performed. The temporary build log was removed; unrelated web work and changelog entries remain unstaged. Classification: PATCH, preserving existing file-review tasks while correcting layout behavior. Local commit only.
