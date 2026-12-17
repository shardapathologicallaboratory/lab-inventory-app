# ADR-001: Migrating Backend to Java 21 + Spring Boot 3 for Future LCMS Merge

## Context
The Laboratory Inventory & Monthly Consumption Desktop Application currently runs on **Electron + React + Tailwind CSS** with an embedded Node/TypeScript backend (`electron/db/`, `electron/services/excelService.ts`, `electron/services/backup.ts`, `electron/ipc/`) using `better-sqlite3` and `Documents/LabInventoryData/lab_inventory.db`.

We are evaluating replacing the Node/TypeScript backend with a **Java 21 + Spring Boot 3** backend now, so that in the future this inventory module can merge directly into a **Java-based LCMS (Laboratory/Clinic Management System)** without rewriting business logic, domain entities, or reporting pipelines.

## Proposed Architecture
1. **Desktop Shell (Unchanged):**
   - Electron remains the Windows `.exe` host for React UI, `electron-updater` (GitHub Releases auto-update), native file dialogs, and offline renderer OCR (`pdfjs-dist` + `tesseract.js`).
2. **Embedded Java Sidecar Process:**
   - `electron/main.ts` spawns `lab-inventory-backend.jar` bound to `127.0.0.1:<ephemeral-port>` with a per-launch random bearer token (`LAB_API_TOKEN`) passed via environment variable/header.
   - `electron-builder` bundles a trimmed `jlink` Java 21 JRE + Spring Boot JAR in `extraResources` so client lab PCs do not require a pre-installed JDK/JRE.
3. **Persistence, Migrations & Data Safety:**
   - Spring Boot connects via `sqlite-jdbc` (`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;`) to `Documents/LabInventoryData/lab_inventory.db`.
   - **Migration Strategy:** Transition from `schema_meta` (`v1`) to **Flyway** (`flyway_schema_history`) while keeping a Spring `ApplicationRunner` / pre-Flyway hook that creates `Documents/LabInventoryData/backups/backup_pre_migration_YYYYMMDD_HHMM.db` via SQLite `VACUUM INTO` / `BACKUP TO` before applying migrations.
   - **Transactions & Backups:** `@Transactional` for multi-line supplier bills, store issues, month-end counts, and Day-1 imports; Spring `@Scheduled` + startup check for weekly rolling backups (retain 10).
4. **Excel Import/Export:**
   - Replace `exceljs` and `xlsx` with **Apache POI** (`XSSFWorkbook`) in Spring Boot.
5. **LCMS Merge Path:**
   - Package core inventory services (`Item`, `SupplierInvoice`, `StoreIssue`, `MonthCount`, `ConsumptionReport`) as a multi-module Maven library (`lab-inventory-core`) so the future Java LCMS can import it and swap SQLite for PostgreSQL/MySQL via Spring Data / JDBC profiles.

## Specific Review Focus Requested
Please evaluate technical risks, hidden tradeoffs, and future maintenance issues with this Java sidecar + Electron integration, specifically:
1. Windows 11 Application Control / Smart App Control & native DLL risks (`sqlite-jdbc` native `.dll`, `jlink` unsigned binaries vs `electron-updater` / NSIS installer).
2. Process lifecycle hazards (orphaned `java.exe` processes on crash/update, port binding, IPC vs localhost HTTP security, startup latency on low-spec lab PCs).
3. Schema migration handoff (`schema_meta` -> Flyway baseline on existing `lab_inventory.db`), SQLite concurrency/locking under Hibernate/Spring Data JPA vs JdbcTemplate, and Hibernate dialect pitfalls if targeting both SQLite (desktop) and PostgreSQL (future LCMS).
4. Packaging size, memory footprint (`-Xmx`), and backup/restore file-locking when `sqlite-jdbc` holds open connections on Windows.
