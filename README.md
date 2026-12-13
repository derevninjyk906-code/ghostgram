# Ghostgram for Android

Ghostgram is an independently maintained messaging project built from an open-source Android messenger codebase. The repository contains the Android client and a separate development API. It is not a production hosted messaging service.

The project has its own visual identity and product direction. It is not an official Telegram application and is not affiliated with Telegram.

## Project status

- Android client source code is maintained in this repository.
- The application ID is `com.ghostgram.messenger`.
- The development branch includes Ghostgram account, server configuration, direct-chat, Premium-status, gift-gallery, collectible-inventory and admin screens.
- These Android screens call the separate API in `ghostgram-server/`; the integration still needs end-to-end testing on an emulator and a real Android device.
- The API supports development accounts, virtual IDs, direct messages, internal Stars, Premium entitlements, collectible gifts, NFT collections and admin operations.
- The inherited Telegram gift and wallet modules are separate from Ghostgram's own backend.
- Builds and feature changes must pass CI and device validation before being described as release-ready.

## Ghostgram backend

The Node.js + PostgreSQL API lives in [`ghostgram-server/`](ghostgram-server/README.md). It is a separate service from Telegram's MTProto network. The Android app must be configured with the deployed API base URL under Settings → Ghostgram Server. The API is a development prototype, not a production service.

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
