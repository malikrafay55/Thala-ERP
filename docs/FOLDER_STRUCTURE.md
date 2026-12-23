# Target monorepo

Paths are planned. Create each slice only in its milestone. Braces enumerate separate entries.

```text
/
  AGENTS.md
  ARCHITECTURE.md
  project_technical_product_brief.md
  docs/{FOLDER_STRUCTURE.md,001_initial_schema.sql,API_CONTRACT.md,IMPLEMENTATION_ROADMAP.md}
  {Cargo.toml,Cargo.lock,package.json,package-lock.json,tsconfig.json,vite.config.ts,index.html,components.json}
  src-tauri/
    {Cargo.toml,build.rs,tauri.conf.json}
    capabilities/default.json
    icons/
    migrations/001_initial_schema.sql
    src/
      main.rs                     Tauri lifecycle and native setup
      lib.rs                      portable server composition
      core/
        {db,auth,rbac,audit,storage,error,licensing,backup,http,clock,config}/mod.rs
        storage/{local_fs,r2}.rs
      modules/
        mod.rs
        <feature>/{mod.rs,routes.rs,service.rs,repo.rs,models.rs,tests.rs}
    tests/{common/mod.rs,contracts.rs,migrations.rs,recovery.rs,<feature>.rs}
  src/
    {main.tsx,App.tsx,index.css,legacy.css}
    shared/
      api/{client.ts,generated/index.ts}
      layout/{Shell.tsx,Search.tsx,BackupIndicator.tsx,Strip.tsx,navigation.ts}
      ui/                         shadcn primitives (components.json) and shared states
      format/{date,text,exportName}.ts
      theme.tsx
      print/{A4.tsx,print.css}
    features/
      <feature>/
        {api.ts,types.ts,index.ts}
        pages/
        components/
        print/
  tests/e2e/<feature>.spec.ts
  scripts/{check-bindings.mjs,seed-demo.mjs}
  tools/license-gen/{Cargo.toml,src/main.rs}
  vendor/worker/{wrangler.toml,src/index.ts,migrations/}
  vendor/dashboard/src/
```

Exact feature names in brief order, also used as permission keys

1. registration
2. profile
3. transfusions
4. labs
5. consultations
6. medicines
7. aid
8. demand
9. blood_donors
10. alerts
11. locations
12. dashboard
13. donations
14. accounting
15. hr
16. administration

Use the same list under both feature roots. First seven belong to Patient Care, next five to Blood Bank & Alerts, next three to NGO Finance & HR and last to Administration. Public mod.rs and index.ts export contracts, service entry points and routed screens. Keep repos and components private. Core owns shared infrastructure, administration owns its HTTP controls. Profile composes permission-filtered service projections. Place workspace Cargo commands at root with src-tauri as default member and verify signer separately when added. Keep data, media, recovery keys, licenses and signing secrets outside the checkout.
