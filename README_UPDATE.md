# SangerBrowser Round 2 Update Package

## Included Files
- `src/components/StartupWizardModal.tsx`: 4-step Setup Wizard (`Source Selection` -> `Ab1 files` -> `Reference FASTA` -> `Confirmation`), mandatory `Default Sample Ploidy` (no memory/default), Drag & Drop file/folder upload, Staged files Drag & Drop reorder + `CTRL` selection (required for >= 2 samples), multiple Reference FASTA upload, and Database mode support.
- `src/components/ChromatogramCanvas.tsx`: Consistent per-base visual width across screens (`18 px/bp` default, configurable in `Display settings`), and 3-mode `Base letters` selector (`Hidden`, `Major allele`, `Major / Mirror allele` with mirror letters omitted on homozygous sites).
- `src/components/SitePanelsView.tsx`: Synchronized 3-mode `Base letters` selector (`Hidden`, `Major allele`, `Major / Mirror allele`).
- `src/components/SamplesTabView.tsx`: Instant-apply `Order` dropdown (`Custom (Manual)` default, `Order by similarity`, `Sort A→Z`, `Reverse order`) with the `Apply` button removed.
- `apply_updates.py` & `deploy.sh`: Automated patcher for `displayStore.ts`, `storeBridge.ts`, `App.tsx`, and `SettingTabView.tsx` (removes `4 · Display & Visualization`), followed by `npm run build` and Apache deployment.

## How to Apply
1. Extract this ZIP archive on your server (e.g., `unzip sanger-browser-round2-update.zip -d ~/sanger-update`).
2. `cd ~/sanger-browser-web`
3. `bash ~/sanger-update/deploy.sh`
