---
name: Dependency compatibility
description: Compatibility constraints when remediating transitive dependencies.
---

Keep ExcelJS's UUID dependency on a patched CommonJS-compatible release until the parent supports ESM.

**Why:** ExcelJS imports UUID through `require`; moving to an ESM-only UUID release solely to clear a vulnerability could break workbook exports. UUID 11.1.1 provides the required security fix without that module-format change.

**How to apply:** Prefer upgrading the parent when it supports a safe dependency. If an override remains necessary, verify extended conditional-formatting XLSX export, which exercises UUID generation rather than only loading the package.
