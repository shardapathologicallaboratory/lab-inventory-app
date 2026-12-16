# Lab Inventory Manager

Standalone, offline-capable Windows desktop application (`.exe`) built with **Electron + React + Tailwind CSS + SQLite (`better-sqlite3`)** for **Central Store**, **Biochemistry**, and **Immuno** inventory and monthly consumption tracking.

---

## Data Safety & Storage Separation

- **Application binaries** install to `%LOCALAPPDATA%\Programs\Lab Inventory Manager\`.
- **All persistent lab data** is stored strictly outside the app folder in:
  - Database: `Documents/LabInventoryData/lab_inventory.db` (SQLite WAL mode, ACID transactions)
  - Backups: `Documents/LabInventoryData/backups/`
- **Schema Migrations:** `schema_meta` tracks schema versions (`v1`+). Before any upgrade migration runs on launch, a timestamped snapshot (`backup_pre_migration_YYYYMMDD_HHMM.db`) is created automatically.
- **Rolling Backups:** Automatic weekly backups (`backup_weekly_YYYYMMDD_HHMM.db`, retaining the last 10 weekly copies) plus manual **Backup Now** and **Restore Backup** in **Backups & Settings**.

---

## Development Setup

### Prerequisites
- **Node.js LTS (v20 or v22)** and `npm`
- **Windows 10/11** (for Windows `.exe` builds)

### 1. Install dependencies & run in dev mode
```powershell
npm.cmd install
npm.cmd run dev
```
> **Note on Windows PowerShell:** Use `npm.cmd` if PowerShell script execution policy blocks `npm.ps1`. `package.json` already pins `rollup` to `@rollup/wasm-node` in `overrides` so Vite builds cleanly under Windows Application Control. On Node.js 26 without Python/Visual Studio Build Tools, if `better-sqlite3` lacks a Node 26 prebuild, install with `npm.cmd install --ignore-scripts`, run `node node_modules/electron/install.js`, and fetch the Electron prebuild via `cd node_modules/better-sqlite3; ..\..\node_modules\.bin\prebuild-install.cmd -r electron -t 33.4.11`.

On first launch, SQLite initializes `Documents/LabInventoryData/lab_inventory.db` and seeds sample data (`Central Store`, `Biochemistry`, `Immuno`, supplier `CHEMEX`, reagents `T4`, `PROLACTIN`, `K+`, `CL-`, and consumables `SYRINGE 5 ML`, `PLAIN VIAL`, `EDTA VIAL`).

### 2. Type-check & build local `.exe` installer (without publishing)
```powershell
npm.cmd run typecheck
npm.cmd run dist
```
The Windows NSIS installer is generated in `release/`.

---

## Publishing Updates to GitHub Releases (One Command)

The app uses `electron-updater` configured for GitHub Releases. On startup (and via **Backups & Settings → Check for Updates**), client PCs check GitHub over Ethernet without blocking offline use. When a new version finishes downloading in the background, a banner prompts:
> *"Version X.X.X is ready — Click to Backup Data & Restart to Update."*

### One-Time Setup
1. Copy `.env.example` to `.env`:
   ```env
   GH_OWNER=your-github-username
   GH_REPO=lab-inventory-app
   GH_TOKEN=ghp_your_github_personal_access_token
   ```
   *(You can also set `owner` and `repo` directly under `build.publish[0]` in `package.json`.)*
2. Make sure the GitHub repository (`https://github.com/shardapathologicallaboratory/lab-inventory-app`) exists under your `shardapathologicallaboratory` GitHub account (`package.json` and `.env.example` are already pre-configured with `shardapathologicallaboratory`).
3. Ensure `GH_TOKEN` is a GitHub Personal Access Token with `repo` permission.

### Publish Every Future Release in One Command
1. Bump the version in `package.json` (e.g. `npm.cmd version patch` or edit `"version": "1.0.1"`).
2. Run:
   ```powershell
   npm.cmd run release
   ```
This compiles the React UI + Electron main process, packages the Windows NSIS `.exe` installer + `latest.yml`, creates the GitHub Release for your repo, and uploads the binaries so all lab PCs auto-update cleanly.
