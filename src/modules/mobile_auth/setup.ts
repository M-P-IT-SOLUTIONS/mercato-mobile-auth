import type { ModuleSetupConfig } from '@open-mercato/shared/modules/setup'

// Any staff member may log their own phone in. A paired phone gets the same
// user, roles and permissions as the person who showed the QR code.
// Existing tenants pick this up via `yarn mercato auth sync-role-acls`.
export const setup: ModuleSetupConfig = {
  defaultRoleFeatures: {
    superadmin: ['mobile_auth.*'],
    admin: ['mobile_auth.*'],
    employee: ['mobile_auth.pair'],
  },
}

export default setup
