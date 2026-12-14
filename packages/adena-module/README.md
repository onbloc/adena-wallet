# Adena Module

The Adena Module handles the management of account information, transaction generation, and signature authentication.

## Index

- [Adena Module](#adena-module)
  - [Index](#index)
  - [Getting Started](#getting-started)
    - [Install Package](#install-package)
    - [Build Package](#build-package)

## Getting Started

---

### Install Package

> ```bash
> pnpm install
> ```

### Build Package

> ```bash
> pnpm run build
> ```

## Third-party code

`src/crypto/slip10.ts` is ported from [`@cosmjs/crypto`](https://github.com/cosmos/cosmjs/tree/v0.39.0/packages/crypto) v0.39.0 under the Apache License 2.0. Its license and NOTICE are in [`licenses/cosmjs/`](licenses/cosmjs/), and the extension build copies them to `licenses/cosmjs/`.
