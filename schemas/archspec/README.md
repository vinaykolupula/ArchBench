# ArchSpec Schema v0.1

This directory hosts the authoritative JSON Schema definitions for the ArchBench Architecture Specification format (`ArchSpec`).

## Specification Files

- `v0.1.schema.json`: Formal JSON Schema Draft 2020-12 for ArchSpec v0.1. It is the same document as `v1.schema.json`, and both must match `packages/archspec/src/validator/schema.ts`. `pnpm exec tsx scripts/check-schema-sync.ts` fails when they drift.

## Validating an ArchSpec file

```bash
archbench validate archspec.yaml
```

Or using standard JSON Schema tooling:
```bash
ajv validate -s schemas/archspec/v0.1.schema.json -d examples/notification-platform/archspec.yaml
```

