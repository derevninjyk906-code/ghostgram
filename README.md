# Ghostgram for Android

Ghostgram is an independently maintained messaging project built from an open-source Android messenger codebase. This repository contains the Android client and an early, separate API prototype; it does not yet provide a production hosted messaging service.

The project is being rebranded and developed with its own visual identity and product direction. It is not an official Telegram application and is not affiliated with Telegram.

## Project status

- Android client source code is maintained in this repository.
- The application ID is `com.ghostgram.messenger`.
- Ghostgram launcher branding is being introduced in the development branch.
- An independent development API for accounts, virtual IDs, collectible gifts and an internal Ghostgram Stars balance is under `ghostgram-server/`; it is not yet connected to the Android client.
- The inherited Telegram gift and wallet modules are not proof of Ghostgram backend support.
- Builds and feature changes must be tested before being described as release-ready.

## Ghostgram backend prototype

The early Node.js + PostgreSQL API lives in [`ghostgram-server/`](ghostgram-server/README.md). It supports development account registration/login, internal virtual IDs, admin-assigned collectible IDs, an original gift catalog and a basic collectible inventory. It is not production-ready and is not yet wired into the Android app.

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
