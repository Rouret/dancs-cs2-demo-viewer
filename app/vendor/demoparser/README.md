# Vendored demoparser

This is a copy of the CS2 parser from [LaihoE/demoparser](https://github.com/LaihoE/demoparser) at commit `314a253ed51488093b5f28f648694e42b561079f`, under the MIT license (see [LICENSE](LICENSE)).

## Local changes

- The `csgoproto` build script is removed. It downloaded the CS2 `.proto` files on every build, which was not reproducible and broke with recent files. The generated code in `csgoproto/src/protobuf.rs` is used instead.
- The `parser` build script is removed. It only ran the `csgoproto` generator, which is no longer included.
- The unused `rand` dependency of `parser` is removed: it does not build for WebAssembly.
- `parser/src/parse_demo.rs` reads the clock only when `CS2_PROF` is set: WebAssembly has no clock and panics.
- `#![allow(warnings)]` is added to `parser/src/lib.rs` and `csgoproto/src/lib.rs`.

## Updating

Copy `src/parser` and `src/csgoproto` from the upstream repository, then apply the changes above again.
