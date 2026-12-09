<p align="center">
  <img src="media/readme/android_hero.png" alt="Ghostgram Android messenger" width="820">
</p>

# Ghostgram for Android

Ghostgram is an independently maintained Android messaging client built from an open-source Android messenger codebase. This repository is the Android client; it does not by itself provide a hosted messaging service.

The project is being rebranded and developed with its own visual identity and product direction. It is not an official Telegram application and is not affiliated with Telegram.

## Project status

- Android client source code is maintained in this repository.
- The application ID is `com.ghostgram.messenger`.
- Ghostgram launcher branding is being introduced in the `test/chatgpt-write-check` development branch.
- Gift, collectible and wallet-related source modules exist in the upstream-derived codebase; their availability depends on server support and has not yet been validated as Ghostgram-specific functionality.
- Builds and feature changes should be tested before being described as release-ready.

## Build on Windows

The repository includes an interactive Windows build script:

```bat
build-android.bat
```

The build requires:

- JDK 17 or newer
- Android SDK and Android build tools 36.0.0
- Android NDK 27.2.12479018
- Git

The project targets Android API 36 and has a minimum supported device API of 23 (Android 6.0). Follow the prompts in the build script for local SDK and signing configuration. Keep signing credentials private and do not commit them.

## Development

1. Fork or clone this repository.
2. Create a feature branch from `main`.
3. Make a focused change and build the relevant Android variant.
4. Test on an emulator or device before opening a pull request.

Do not commit API keys, passwords, signing files, access tokens, or private user data.

## Credits and licensing

Ghostgram is an independent fork based on the open-source Android client code present in this repository. Preserve all applicable upstream notices and license terms. The project includes code licensed under GNU GPL v2 or later; see [LICENSE](LICENSE) and the notices in the source tree.

Ghostgram is not endorsed by, sponsored by, or affiliated with Telegram.
