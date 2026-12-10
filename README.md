# Rubber Band for YouTube

Cross-browser extension which improves the fidelity of slowed audio on YouTube and websites which use embedded YouTube players using [Rubber Band Library](https://breakfastquay.com/rubberband). This extension was originally created for instrument practice while playing audio through YouTube or Songsterr.

Once the extension is activated, native video speed control can be used. The extension will automatically process the audio of videos at < 1.0 speed.

## Build Dependencies

The following must be available on the system PATH:

- [NodeJS](https://github.com/nvm-sh/nvm)
- [emsdk](https://github.com/emscripten-core/emsdk)
- [Rust toolchain](https://rustup.rs) with the `wasm32-unknown-emscripten` target
  -   ```bash
      rustup target add wasm32-unknown-emscripten
      ```
- [Clang](https://github.com/llvm/llvm-project/releases) (>=9.0)

## Build

```bash
npm run build
```

The unpacked extension is built to `dist`. Built packages are available in releases.

## Privacy

This extension does not collect, store, or transmit any personal data. It has no telemetry, analytics, or network requests, and no audio or page data leaves your device. All processing happens locally in the browser using the bundled WebAssembly build of Rubber Band. The Firefox manifest declares no data collection.

## License

This project is licensed under the [GNU General Public License, version 2.0 or later](LICENSE.md).

## Third-Party Attribution

This project bundles [Rubber Band Library](https://breakfastquay.com/rubberband/) 4.0.0, copyright 2007-2024 Particular Programs Ltd., licensed under the GNU General Public License, version 2.0 or later. The library is compiled to WebAssembly and included in the extension; its source is available in the [Rubber Band repository](https://github.com/breakfastquay/rubberband).
