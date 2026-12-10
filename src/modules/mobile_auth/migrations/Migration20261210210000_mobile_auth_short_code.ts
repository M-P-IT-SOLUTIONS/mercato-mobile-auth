import { Migration } from '@mikro-orm/migrations'

export class Migration20261210210000_mobile_auth_short_code extends Migration {
  override async up(): Promise<void> {
    // 6-digit code shown under the QR code, stored only as an HMAC. Unique among
    // pending codes, so two codes valid at the same time never collide.
    this.addSql(`alter table "mobile_auth_pairings" add column if not exists "short_code_hash" text null;`)
    this.addSql(`create unique index if not exists "mobile_auth_pairings_short_code_pending_unique"
      on "mobile_auth_pairings" ("short_code_hash") where "status" = 'pending' and "short_code_hash" is not null;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop index if exists "mobile_auth_pairings_short_code_pending_unique";`)
    this.addSql(`alter table "mobile_auth_pairings" drop column if exists "short_code_hash";`)
  }
}
