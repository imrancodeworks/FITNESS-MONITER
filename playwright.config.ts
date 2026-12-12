import { defineConfig } from '@playwright/test';

const testPort = process.env.PLAYWRIGHT_PORT || '8890';

const responsiveViewports = [
  { name: 'Small mobile', viewport: { width: 320, height: 640 }, isMobile: true },
  { name: 'Mobile 360', viewport: { width: 360, height: 800 }, isMobile: true },
  { name: 'Mobile 390', viewport: { width: 390, height: 844 }, isMobile: true },
  { name: 'Large mobile', viewport: { width: 430, height: 932 }, isMobile: true },
  { name: 'Tablet portrait', viewport: { width: 768, height: 1024 }, isMobile: true },
  { name: 'Tablet landscape', viewport: { width: 1024, height: 768 }, isMobile: false },
  { name: 'Small laptop', viewport: { width: 1280, height: 720 }, isMobile: false },
  { name: 'Standard desktop', viewport: { width: 1440, height: 900 }, isMobile: false },
  { name: 'Large desktop', viewport: { width: 1920, height: 1080 }, isMobile: false },
  { name: 'Ultrawide', viewport: { width: 2560, height: 1440 }, isMobile: false },
];

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: `http://localhost:${testPort}`,
    trace: 'on-first-retry',
  },
  projects: [
    ...responsiveViewports.map(({ name, viewport, isMobile }) => ({
      name,
      use: { viewport, isMobile },
      testMatch: /(?:auth|release)\.spec\.ts$/,
    })),
    { name: 'Business desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /business-suites\.spec\.ts$/ },
    { name: 'Business mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /business-suites\.spec\.ts$/ },
    { name: 'Super Admin desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /super-admin\.spec\.ts$/ },
    { name: 'Super Admin mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /super-admin\.spec\.ts$/ },
    { name: 'Step 3 desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /step3-lockdown\.spec\.ts$/ },
    { name: 'Step 3 mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /step3-lockdown\.spec\.ts$/ },
    { name: 'Step 4 desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /step4-demo-mode\.spec\.ts$/ },
    { name: 'Step 4 mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /step4-demo-mode\.spec\.ts$/ },
    { name: 'Plan locks desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /plan-locks-limits\.spec\.ts$/ },
    { name: 'SaaS control plane desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /saas-control-plane\.spec\.ts$/ },
    { name: 'Limits and password reset', use: { viewport: { width: 1440, height: 900 } }, testMatch: /limits-and-reset\.spec\.ts$/ },
    { name: 'Company schemas', use: { viewport: { width: 1440, height: 900 } }, testMatch: /company-(schemas|lifecycle)\.spec\.ts$/ },
    { name: 'Leads export', use: { viewport: { width: 1440, height: 900 } }, testMatch: /leads-export\.spec\.ts$/ },
    { name: 'Payroll and POS desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /payroll-pos\.spec\.ts$/ },
    { name: 'Payroll and POS mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /payroll-pos\.spec\.ts$/ },
    // Role × plan regression matrix (SUPER_ADMIN, CHAIN_OWNER, BRANCH_MANAGER, FRONT_DESK, TRAINER, MEMBER × STARTER, GROWTH_PRO, ENTERPRISE).
    { name: 'Role matrix desktop', use: { viewport: { width: 1440, height: 900 } }, testMatch: /role-plan-matrix.spec.ts$/ },
    { name: 'Role matrix mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /role-plan-matrix.spec.ts$/ },
    // HTTP contract probes: every JSON route refuses unknown fields.
    { name: 'API contracts', use: { viewport: { width: 1440, height: 900 } }, testMatch: /api-contracts.spec.ts$/ },
    // TEN-07: every action and id-taking URL called with another tenant's ids.
    { name: 'Tenant isolation', use: { viewport: { width: 1440, height: 900 } }, testMatch: /tenant-isolation.spec.ts$/ },
    // TEN-02/03/04: first-login password, subscription lifecycle screens, opt-in modules.
    // RBAC, anti-escalation and session security (SEC-01 … SEC-05).
    { name: 'Session security', use: { viewport: { width: 1440, height: 900 } }, testMatch: /session-security.spec.ts$/ },
    { name: 'Core operations', use: { viewport: { width: 1440, height: 900 } }, testMatch: /core-operations.spec.ts$/ },
    { name: 'Ops resilience', use: { viewport: { width: 1440, height: 900 } }, testMatch: /ops-resilience.spec.ts$/ },
    { name: 'Tenancy lifecycle', use: { viewport: { width: 1440, height: 900 } }, testMatch: /tenancy-lifecycle.spec.ts$/ },
    { name: 'Section 5 access', use: { viewport: { width: 1440, height: 900 } }, testMatch: /section5-access.spec.ts$/ },
    { name: 'Growth modules', use: { viewport: { width: 1440, height: 900 } }, testMatch: /growth-modules.spec.ts$/ },
    { name: 'Enterprise modules', use: { viewport: { width: 1440, height: 900 } }, testMatch: /enterprise-modules.spec.ts$/ },
    { name: 'SaaS control plane mobile 390', use: { viewport: { width: 390, height: 844 }, isMobile: true }, testMatch: /saas-control-plane\.spec\.ts$/ },
  ],
  webServer: {
    command: 'node scripts/start-e2e-server.cjs',
    url: `http://localhost:${testPort}`,
    reuseExistingServer: !process.env.CI,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
