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

### Publish Future Releases (Recommended: GitHub Actions Cloud Build)

Because Windows 11 Smart App Control on some dev laptops blocks unsigned local NSIS stubs, the easiest way to build and publish `Lab-Inventory-Manager-Setup-X.X.X.exe` + `latest.yml` is via the included GitHub Actions workflow ([release.yml](.github/workflows/release.yml)):

1. Create the repository `shardapathologicallaboratory/lab-inventory-app` on GitHub and push this folder:
   ```powershell
   git remote add origin https://github.com/shardapathologicallaboratory/lab-inventory-app.git
   git add .
   git commit -m "Prepare v1.0.0 release"
   git push -u origin master
   ```
2. Trigger a release build (no `GH_TOKEN` `.env` needed—GitHub Actions uses `GITHUB_TOKEN` automatically):
   ```powershell
   git tag v1.0.0
   git push origin v1.0.0
   ```
   *(For future updates: bump `"version"` in `package.json`, commit, and push a matching `v1.0.1` tag—or click **Actions → Build & Publish Windows Release → Run workflow** on GitHub.)*
3. Download `Lab-Inventory-Manager-Setup-1.0.0.exe` from your GitHub **Releases** tab and install it on your lab desktop.

### Lab Desktop Updates (Online vs. Firewall-Blocked)
- **If the lab desktop can reach GitHub over Ethernet:** The app checks GitHub Releases automatically on launch and shows *"Version X.X.X is ready — Click to Backup Data & Restart to Update."*
- **If Windows Firewall blocks outbound internet on the lab desktop:** The app still runs 100% offline. Download the new `.exe` from GitHub Releases on another PC, copy it via USB, and run it on the lab desktop—it updates only the app binaries and leaves `Documents\LabInventoryData\lab_inventory.db` untouched.

### Alternative: Local One-Command Release (On PCs with Smart App Control Off)
1. Copy `.env.example` to `.env` and add your `GH_TOKEN` (with `repo` scope).
2. Bump `"version"` in `package.json` and run:
   ```powershell
   npm.cmd run release
   ```
