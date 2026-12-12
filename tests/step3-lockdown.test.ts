import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/backend/prisma';
import { FEATURE_FLAGS, GROWTH_PRO_FEATURES, ENTERPRISE_FEATURES } from '../src/shared/plan-catalog';
import { assertFeatureForAction, guardFeatureForApi } from '../src/backend/feature-flags';
import { shouldShowGraceBanner, subscriptionStatusAt } from '../src/backend/entitlements';
import { istAddDays } from '../src/shared/ist-date';

const rollback = /ROLLBACK_STEP3_FIXTURES/;

describe('Step 3 subscription and feature lockdown', () => {
  it('keeps Grace visible to managers and lets operations continue only during the grace window', () => {
    const ends = new Date('2026-12-01T18:29:59.999Z');
    const base = { subscriptionStartsAt: new Date('2026-11-01T00:00:00Z'), subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5) };
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: 'ACTIVE' }, istAddDays(ends, 2)), 'GRACE');
    assert.equal(subscriptionStatusAt({ ...base, subscriptionStatus: 'GRACE' }, istAddDays(ends, 6)), 'SUSPENDED');
    assert.equal(shouldShowGraceBanner('CHAIN_OWNER'), true);
    assert.equal(shouldShowGraceBanner('BRANCH_MANAGER'), true);
    assert.equal(shouldShowGraceBanner('FRONT_DESK'), false);
    assert.equal(shouldShowGraceBanner('TRAINER'), false);
  });

  it('applies Starter, Growth Pro, Enterprise, operational toggles, and one-feature platform overrides without tier leakage', async () => {
    const suffix = randomUUID();
    await assert.rejects(prisma.$transaction(async (tx) => {
      const starts = new Date(Date.now() - 86_400_000);
      const ends = new Date(Date.now() + 30 * 86_400_000);
      const createGym = (name: string, planTier: 'STARTER' | 'GROWTH_PRO' | 'ENTERPRISE', featureOverridesJson: object = {}) => tx.gym.create({ data: { name, slug: `${name.toLowerCase().replaceAll(' ', '-')}-${suffix}`, planTier, subscriptionStatus: 'ACTIVE', subscriptionStartsAt: starts, subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5), featureOverridesJson } });
      const starter = await createGym('Step3 Starter', 'STARTER');
      const growth = await createGym('Step3 Growth', 'GROWTH_PRO');
      const enterprise = await createGym('Step3 Enterprise', 'ENTERPRISE');
      const overrideStarter = await createGym('Step3 Override', 'STARTER', { profit_loss_erp: true });
      const suspended = await tx.gym.create({ data: { name: 'Step3 Suspended', slug: `step3-suspended-${suffix}`, planTier: 'ENTERPRISE', subscriptionStatus: 'SUSPENDED', subscriptionStartsAt: starts, subscriptionEndsAt: ends, graceEndsAt: istAddDays(ends, 5) } });
      await tx.setting.createMany({ data: [starter, growth, enterprise, overrideStarter, suspended].flatMap((gym) => [...FEATURE_FLAGS.map((key) => ({ gymId: gym.id, key, value: 'true' })), { gymId: gym.id, key: 'mask_member_phones_for_staff', value: 'true' }]) });

      for (const key of GROWTH_PRO_FEATURES) assert.equal(await (await guardFeatureForApi(starter.id, key, tx))?.status ?? 200, key === 'leads_board' ? 200 : 403, `Starter: ${key}`);
      for (const key of ENTERPRISE_FEATURES) assert.equal((await guardFeatureForApi(growth.id, key, tx))?.status, 403, `Growth Pro: ${key}`);
      for (const key of FEATURE_FLAGS) assert.equal(await guardFeatureForApi(enterprise.id, key, tx), null, `Enterprise: ${key}`);
      assert.equal(await guardFeatureForApi(overrideStarter.id, 'profit_loss_erp', tx), null);
      for (const key of GROWTH_PRO_FEATURES) if (key !== 'profit_loss_erp' && key !== 'leads_board') assert.equal((await guardFeatureForApi(overrideStarter.id, key, tx))?.status, 403, `override isolation: ${key}`);
      for (const key of FEATURE_FLAGS) assert.equal((await guardFeatureForApi(suspended.id, key, tx))?.status, 403, `suspension: ${key}`);
      await assert.rejects(assertFeatureForAction(starter.id, 'profit_loss_erp', tx), /disabled/);
      await assert.rejects(assertFeatureForAction(growth.id, 'slot_booking', tx), /disabled/);
      await assert.doesNotReject(assertFeatureForAction(overrideStarter.id, 'profit_loss_erp', tx));
      throw new Error('ROLLBACK_STEP3_FIXTURES');
    }), rollback);
  });
});
