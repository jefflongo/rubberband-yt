# Rubber Band for YouTube

Cross-browser extension which improves the fidelity of slowed audio on YouTube and websites which use embedded YouTube players using [Rubber Band Library](https://breakfastquay.com/rubberband). This extension was originally created for instrument practice while playing audio through YouTube or Songsterr.

## Build Dependencies

- [NodeJS](https://github.com/nvm-sh/nvm)
- [emsdk](https://github.com/emscripten-core/emsdk)
- [Rust toolchain](https://rustup.rs) with the `wasm32-unknown-emscripten` target
  -   ```bash
      rustup target add wasm32-unknown-emscripten
      ```

## Build
```bash
npm run build
```

The unpacked extension is built to `dist`. Built packages are available in releases.
