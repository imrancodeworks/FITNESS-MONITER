const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const crypto = require('crypto');

function demoSeedBlocked() {
  const blocked = process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== '1';
  if (blocked) console.log('Production environment detected: skipping demo seed (set ALLOW_DEMO_SEED=1 to override).');
  return blocked;
}

function generateId() {
  return crypto.randomUUID();
}

// Provision the primary gym (tenant) so every gymId default resolves.
async function ensureDefaultGym() {
  return prisma.gym.upsert({
    where: { id: 'default-gym' },
    update: {},
    create: {
      id: 'default-gym',
      name: process.env.GYM_NAME || 'Fitness Monitoring',
      city: process.env.GYM_CITY || null,
      state: process.env.GYM_STATE || null,
      upiId: process.env.GYM_UPI_ID || '',
      upiMerchantName: process.env.GYM_NAME || 'Fitness Monitoring',
    },
  });
}

async function main() {
  console.log('Seeding demo data...');
  await ensureDefaultGym();
  // SECURITY: the demo seed creates logins with the well-known password "password123".
  // Never allow it on a production database unless explicitly forced.
  if (demoSeedBlocked()) return;
  const memberCount = await prisma.member.count();
  if (memberCount > 0) {
    console.log('Database already contains members. Skipping demo seed to prevent overwriting or duplication.');
    return;
  }
  const bcrypt = require('bcryptjs');
  const hashedPassword = await bcrypt.hash('password123', 10);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@fitnessmonitoring.com' },
    update: {},
    create: {
      name: 'Admin User',
      email: 'admin@fitnessmonitoring.com',
      password: hashedPassword,
      role: 'BRANCH_MANAGER',
      gymId: 'default-gym',
    }
  });

  // Create Membership Plans
  const plansData = [
    { name: '1 Month', durationMonths: 1, durationDays: 0, fee: 1000, isActive: true, order: 1 },
    { name: '3 Months', durationMonths: 3, durationDays: 0, fee: 2500, isActive: true, order: 2 },
    { name: '6 Months', durationMonths: 6, durationDays: 0, fee: 4500, isActive: true, order: 3 },
    { name: '1 Year', durationMonths: 12, durationDays: 0, fee: 8000, isActive: true, order: 4 },
    { name: 'Weekly Pass', durationMonths: 0, durationDays: 7, fee: 400, isActive: true, order: 5 },
    { name: 'Daily Pass', durationMonths: 0, durationDays: 1, fee: 100, isActive: true, order: 6 },
  ];
  
  const plans = [];
  for (const p of plansData) {
    const plan = await prisma.membershipPlan.create({ data: { ...p, gymId: 'default-gym' } });
    plans.push(plan);
  }

  // Create Members
  const now = new Date();
  for (let i = 1; i <= 20; i++) {
    const member = await prisma.member.create({
      data: {
        gymId: 'default-gym',
        memberId: `FM-${String(i).padStart(3, '0')}`,
        fullName: `Demo Member ${i}`,
        phoneNumber: `555-01${String(i).padStart(2, '0')}`,
        emailAddress: `member${i}@example.com`,
        gender: i % 2 === 0 ? 'FEMALE' : 'MALE',
        // Access control: PIN enrolled on the biometric device = member number.
        biometricId: String(i),
        accessStatus: i >= 14 ? 'LOCKED_OUT' : 'ACTIVE', // unpaid (14-17) and expired (18-20) are locked
      }
    });

    // Assign memberships based on i
    let plan = plans[i % plans.length];
    
    // Status distribution: 
    // i=1..8: Fully paid (Active)
    // i=9..13: Partially paid (Active)
    // i=14..17: Unpaid (Active)
    // i=18..20: Expired (Fully paid)

    let startDate = new Date(now);
    let endDate = new Date(now);
    
    if (i >= 18) {
      // Expired
      startDate.setMonth(startDate.getMonth() - 6);
      endDate.setMonth(endDate.getMonth() - 3);
    } else {
      // Active
      startDate.setMonth(startDate.getMonth() - 1);
      endDate.setMonth(endDate.getMonth() + (plan.durationMonths || 1));
    }

    const membership = await prisma.membership.create({
      data: {
        gymId: 'default-gym',
        memberId: member.id,
        planId: plan.id,
        startDate: startDate,
        endDate: endDate,
        fee: plan.fee,
        admissionFee: 500,
        discount: 0,
      }
    });

    const totalDue = plan.fee + 500;

    let amountToPay = 0;
    if (i <= 8 || i >= 18) {
      amountToPay = totalDue; // Fully paid
    } else if (i >= 9 && i <= 13) {
      amountToPay = totalDue / 2; // Partially paid
    } else {
      amountToPay = 0; // Unpaid
    }

    if (amountToPay > 0) {
      const payment = await prisma.payment.create({
        data: {
          gymId: 'default-gym',
          memberId: member.id,
          amount: amountToPay,
          date: startDate,
          method: 'CASH',
          mode: 'CASH',
          recordedById: admin.id,
        }
      });
      await prisma.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          membershipId: membership.id,
          amount: amountToPay,
        }
      });
    }

    // Attendance
    if (i % 3 === 0) {
      // Checked in today
      await prisma.attendance.create({
        data: {
          gymId: 'default-gym',
          memberId: member.id,
          checkIn: now,
          date: now.toISOString().split('T')[0],
          checkInType: 'BIOMETRIC',
          punchDirection: 'IN',
          deviceSerial: 'DEMO-K90-0001',
        }
      });
    } else if (i % 2 === 0) {
      // Checked out today
      const checkInTime = new Date(now);
      checkInTime.setHours(now.getHours() - 2);
      await prisma.attendance.create({
        data: {
          gymId: 'default-gym',
          memberId: member.id,
          checkIn: checkInTime,
          checkOut: now,
          date: now.toISOString().split('T')[0]
        }
      });
    }
  }

  // Demo turnstile reader. Point a real device's ADMS server at this app and
  // register its actual serial number in Access & Attendance → Devices.
  await prisma.biometricDevice.upsert({
    where: { serialNumber: 'DEMO-K90-0001' },
    update: {},
    create: {
      gymId: 'default-gym',
      serialNumber: 'DEMO-K90-0001',
      deviceName: 'Main Turnstile Gate 1',
      deviceModel: 'eSSL K90 Pro',
      secretKey: crypto.randomBytes(24).toString('base64url'),
    },
  });

  console.log('Seeding completed!');
}

// ── Phase 4 demo: trainers, leads and an active PT package ──────────────
// Idempotent and independent of the member seed above, so it also runs on
// databases that already contain members.
async function seedCrmDemo() {
  if (demoSeedBlocked()) return;
  const gymId = 'default-gym';
  if ((await prisma.trainer.count({ where: { gymId } })) > 0) {
    console.log('Trainers already exist. Skipping CRM/PT demo seed.');
    return;
  }

  const [arjun, priya, rahul] = await Promise.all([
    prisma.trainer.create({ data: { gymId, name: 'Arjun Mehta', phone: '555-0301', specialization: 'Strength & Hypertrophy', baseMonthlySalary: 22000, ptCommissionPercent: 25 } }),
    prisma.trainer.create({ data: { gymId, name: 'Priya Nair', phone: '555-0302', specialization: 'Fat Loss & HIIT', baseMonthlySalary: 20000, ptCommissionPercent: 20 } }),
    prisma.trainer.create({ data: { gymId, name: 'Rahul Verma', phone: '555-0303', specialization: 'Functional & Mobility', baseMonthlySalary: 18000, ptCommissionPercent: 20 } }),
  ]);

  const day = 24 * 60 * 60 * 1000;
  const now = new Date();
  const leads = [
    { name: 'Karan Malhotra', source: 'WALK_IN', status: 'NEW', fitnessGoal: 'Muscle Gain', budget: 2000 },
    { name: 'Sneha Iyer', source: 'INSTAGRAM_AD', status: 'NEW', fitnessGoal: 'Weight Loss', budget: 1500 },
    { name: 'Vikram Singh', source: 'GOOGLE_MAPS', status: 'CONTACTED', fitnessGoal: 'General Fitness', lastContactedAt: new Date(now.getTime() - day) },
    { name: 'Ananya Rao', source: 'MEMBER_REFERRAL', status: 'TRIAL_SCHEDULED', fitnessGoal: 'Weight Loss', trialDate: new Date(now.getTime() + 2 * 60 * 60 * 1000), assignedTrainerId: priya.id },
    { name: 'Rohit Sharma', source: 'INSTAGRAM_AD', status: 'TRIAL_SCHEDULED', fitnessGoal: 'Muscle Gain', trialDate: new Date(now.getTime() + 2 * day), assignedTrainerId: arjun.id },
    { name: 'Meera Joshi', source: 'WALK_IN', status: 'TRIAL_ATTENDED', fitnessGoal: 'Flexibility', trialDate: new Date(now.getTime() - day), trialAttended: true, assignedTrainerId: rahul.id },
    { name: 'Aditya Kulkarni', source: 'GOOGLE_MAPS', status: 'LOST', fitnessGoal: 'Muscle Gain', lostReason: 'Pricing High' },
  ];
  for (const [i, l] of leads.entries()) {
    await prisma.lead.create({ data: { gymId, phone: `555-02${String(i + 1).padStart(2, '0')}`, ...l } });
  }

  // Active 12-session PT package for the first demo member, 3 sessions delivered.
  const member = await prisma.member.findFirst({ where: { gymId }, orderBy: { createdAt: 'asc' } });
  if (member) {
    const fee = 12000;
    const commission = Math.round(fee * arjun.ptCommissionPercent) / 100;
    const perSession = Math.round((commission / 12) * 100) / 100;
    const start = new Date(now.getTime() - 10 * day);
    const pkg = await prisma.personalTrainingSession.create({
      data: {
        gymId, trainerId: arjun.id, memberId: member.id, totalSessions: 12, completedSessions: 3,
        startDate: start, endDate: new Date(start.getTime() + 60 * day), packageFee: fee, trainerCommissionAmount: commission,
      },
    });
    for (let n = 1; n <= 3; n++) {
      await prisma.pTSessionLog.create({
        data: { gymId, sessionId: pkg.id, trainerId: arjun.id, memberId: member.id, sessionNumber: n, commissionAmount: perSession, sessionDate: new Date(start.getTime() + n * 2 * day) },
      });
    }
  }
  console.log('CRM & PT demo data seeded.');
}

// ── Phase 5 demo: a 2-branch chain with one login per role ─────────────────
// Demo logins (all use the demo password "password123"; change in production):
//   admin@fitnessmonitoring.com     CHAIN_OWNER     both branches + HQ
//   manager.kny@aimrix.demo         BRANCH_MANAGER  Koramangala (KNY-01)
//   desk.kny@aimrix.demo            FRONT_DESK      Koramangala (KNY-01)
//   manager.tvm@aimrix.demo         BRANCH_MANAGER  Thiruvanmiyur (TVM-02)
//   trainer.arjun@aimrix.demo       TRAINER         Arjun Mehta's PT clients
async function seedChainDemo() {
  if (demoSeedBlocked()) return;
  if ((await prisma.organization.count()) > 0) {
    console.log('Organization already exists. Skipping chain demo seed.');
    return;
  }
  const bcrypt = require('bcryptjs');
  const hash = await bcrypt.hash('password123', 10);

  const org = await prisma.organization.create({
    data: { name: 'Aimrix Fitness Club', ownerEmail: 'admin@fitnessmonitoring.com' },
  });
  await prisma.gym.update({
    where: { id: 'default-gym' },
    data: { organizationId: org.id, branchCode: 'KNY-01', name: 'Aimrix Koramangala', city: 'Bengaluru', state: 'Karnataka' },
  });
  const tvm = await prisma.gym.create({
    data: {
      id: 'aimrix-tvm', organizationId: org.id, branchCode: 'TVM-02', name: 'Aimrix Thiruvanmiyur',
      city: 'Chennai', state: 'Tamil Nadu', upiMerchantName: 'Aimrix Fitness Club',
      // A chain branch cannot be on the single-location Starter plan.
      planTier: 'ENTERPRISE',
    },
  });

  // Existing demo admin becomes the chain owner.
  await prisma.user.updateMany({
    where: { email: 'admin@fitnessmonitoring.com' },
    data: { role: 'CHAIN_OWNER', organizationId: org.id, gymId: 'default-gym' },
  });
  const arjun = await prisma.trainer.findFirst({ where: { gymId: 'default-gym', name: 'Arjun Mehta' } });
  const staff = [
    { email: 'manager.kny@aimrix.demo', name: 'Kavya (Manager KNY)', role: 'BRANCH_MANAGER', gymId: 'default-gym' },
    { email: 'desk.kny@aimrix.demo', name: 'Deepak (Front Desk KNY)', role: 'FRONT_DESK', gymId: 'default-gym' },
    { email: 'manager.tvm@aimrix.demo', name: 'Tamil (Manager TVM)', role: 'BRANCH_MANAGER', gymId: tvm.id },
    { email: 'trainer.arjun@aimrix.demo', name: 'Arjun Mehta', role: 'TRAINER', gymId: 'default-gym', trainerId: arjun ? arjun.id : null },
  ];
  for (const u of staff) {
    await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: { ...u, password: hash, organizationId: org.id },
    });
  }

  // Branch 2: plans, members, payments and today's check-ins.
  const owner = await prisma.user.findFirst({ where: { email: 'manager.tvm@aimrix.demo' } });
  const plan = await prisma.membershipPlan.create({ data: { gymId: tvm.id, name: '3 Months', durationMonths: 3, fee: 3000, order: 1 } });
  await prisma.membershipPlan.create({ data: { gymId: tvm.id, name: '1 Month', durationMonths: 1, fee: 1200, order: 0 } });
  const now = new Date();
  const today = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  for (let i = 1; i <= 6; i++) {
    const start = new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000);
    const end = new Date(start); end.setMonth(end.getMonth() + 3);
    const member = await prisma.member.create({
      data: {
        gymId: tvm.id, memberId: `TV-${String(i).padStart(3, '0')}`, fullName: `Chennai Member ${i}`,
        phoneNumber: `555-04${String(i).padStart(2, '0')}`, biometricId: String(100 + i), isRoamingAllowed: i <= 2,
      },
    });
    const ms = await prisma.membership.create({
      data: { gymId: tvm.id, memberId: member.id, planId: plan.id, startDate: start, endDate: end, fee: plan.fee },
    });
    const paid = i <= 4 ? plan.fee : plan.fee / 2;
    const payment = await prisma.payment.create({
      data: { gymId: tvm.id, memberId: member.id, amount: paid, date: now, method: 'UPI', mode: 'UPI_QR', recordedById: owner.id },
    });
    await prisma.paymentAllocation.create({ data: { paymentId: payment.id, membershipId: ms.id, amount: paid } });
    if (i <= 3) {
      await prisma.attendance.create({ data: { gymId: tvm.id, memberId: member.id, checkIn: now, date: today, checkInType: 'BIOMETRIC' } });
    }
  }
  // Two Koramangala members may also train in Chennai.
  await prisma.member.updateMany({ where: { gymId: 'default-gym', memberId: { in: ['FM-001', 'FM-002'] } }, data: { isRoamingAllowed: true } });
  console.log('Chain demo seeded: Aimrix Fitness Club (KNY-01, TVM-02) with role logins.');
}

main()
  .then(() => seedCrmDemo())
  .then(() => seedChainDemo())
  .catch(console.error)
  .finally(() => prisma.$disconnect());
