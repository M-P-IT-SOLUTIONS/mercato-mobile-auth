import { Migration } from '@mikro-orm/migrations'

export class Migration20261210190000_mobile_auth extends Migration {
  override async up(): Promise<void> {
    // One row per QR code. Only the SHA-256 of the code is stored: a database
    // read alone cannot be turned into a login.
    this.addSql(`create table if not exists "mobile_auth_pairings" (
      "id" uuid not null default gen_random_uuid(),
      "tenant_id" uuid not null,
      "organization_id" uuid null,
      "user_id" uuid not null,
      "code_hash" text not null,
      "status" text not null default 'pending',
      "expires_at" timestamptz not null,
      "created_at" timestamptz not null default now(),
      "redeemed_at" timestamptz null,
      "session_id" uuid null,
      "device_id" text null,
      "device_name" text null,
      "device_platform" text null,
      constraint "mobile_auth_pairings_pkey" primary key ("id"),
      constraint "mobile_auth_pairings_code_hash_unique" unique ("code_hash"),
      constraint "mobile_auth_pairings_status_check" check ("status" in ('pending', 'redeemed', 'cancelled'))
    );`)
    this.addSql(`create index if not exists "mobile_auth_pairings_user_idx"
      on "mobile_auth_pairings" ("tenant_id", "user_id", "status");`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "mobile_auth_pairings";`)
  }
}
