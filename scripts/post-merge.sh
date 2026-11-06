#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Install exactly the merged lockfile, then check code and native dependencies.
# These checks do not start a server or access the CRM databases.
npm ci --no-audit --no-fund
npm run build
