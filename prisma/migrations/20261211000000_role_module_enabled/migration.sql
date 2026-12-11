ALTER TABLE "RoleModuleAccessSettings"
  ADD COLUMN IF NOT EXISTS "moduleEnabled" BOOLEAN NOT NULL DEFAULT true;
