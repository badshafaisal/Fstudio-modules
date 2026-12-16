# Fstudio Official Modules

Self-contained optional tool plugins for **[Fstudio](https://github.com/badshafaisal/Fstudio)**.

Every top-level folder containing a valid `module.json` is an independent tool bundle (`backend/` Python + `frontend/` React).

## How Publishing Works (100% Automatic)
Pushing changes to `main` automatically runs `.github/workflows/release-modules.yml`, which:
1. Validates every `<module_id>/module.json` and packages deterministic `<module_id>.zip` bundles.
2. Computes exact SHA-256 checksums and generates `modules_catalog.json`.
3. Publishes all `.zip` bundles + `modules_catalog.json` to the **`modules-latest`** GitHub Release.

Fstudio users simply click **Refresh** in **Studio Manager → Install Tools** to install or update any module in 1 click.

## Updating a Module
1. Edit the module's files inside `Fstudio/modules/<id>/` and test locally.
2. Bump `"version"` inside `modules/<id>/module.json` (so existing users see the **Update** button).
3. Commit and push this repository (`cd modules && git add -A && git commit -m "..." && git push origin main`).
