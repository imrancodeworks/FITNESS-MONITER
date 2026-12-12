import { connection } from "next/server";
import { Info } from "lucide-react";
import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { requirePageCapability } from "@/backend/auth-guard";
import { assignableRoles, canManageRole } from "@/shared/permissions";
import StaffManager, { type StaffRowData, type TrainerChoice } from "@/frontend/components/staff/StaffManager";
import RolePermissionsPanel, { type RolePermissionGroup } from "@/frontend/components/staff/RolePermissionsPanel";
import { CONFIGURABLE_ROLE_CAPABILITIES, ROLE_LABELS, defaultRoleHas, parseRolePermissionOverrides, resolveCapabilities, type RoleValue } from "@/shared/permissions";
import { ROLE_PERMISSIONS_SETTING } from "@/backend/auth-guard";

export default async function StaffPage() {
  await connection();
  const ctx = await requirePageCapability("staff.manage");
  const gym = await getCurrentGym();

  const [users, trainers] = await Promise.all([
    prisma.user.findMany({
      where: { gymId: gym.id },
      orderBy: [{ isActive: "desc" }, { role: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        trainerId: true,
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: true,
        trainer: { select: { name: true } },
      },
    }),
    prisma.trainer.findMany({
      where: { gymId: gym.id, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, user: { select: { id: true } } },
    }),
  ]);

  const rows: StaffRowData[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    trainerId: u.trainerId,
    trainerName: u.trainer?.name ?? null,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    isSelf: u.id === ctx.userId,
    manageable: u.id !== ctx.userId && canManageRole(ctx.role, u.role),
  }));
  const permissionRow = await prisma.setting.findUnique({ where: { gymId_key: { gymId: gym.id, key: ROLE_PERMISSIONS_SETTING } }, select: { value: true } });
  const overrides = parseRolePermissionOverrides(permissionRow?.value);
  const permissionGroups: RolePermissionGroup[] = (Object.keys(CONFIGURABLE_ROLE_CAPABILITIES) as RoleValue[])
    .filter((role) => canManageRole(ctx.role, role))
    .map((role) => {
      const effective = new Set(resolveCapabilities(role, overrides));
      return { role, roleLabel: ROLE_LABELS[role], items: CONFIGURABLE_ROLE_CAPABILITIES[role]!.map((item) => ({ ...item, enabled: effective.has(item.capability), isDefault: defaultRoleHas(role, item.capability) })) };
    });
  const trainerChoices: TrainerChoice[] = trainers.map((t) => ({ id: t.id, name: t.name, linkedUserId: t.user?.id ?? null }));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Staff &amp; Roles</h1>
        <p className="mt-1 text-sm text-slate-400">Logins and access for {gym.name}.</p>
      </div>
      <StaffManager rows={rows} roles={assignableRoles(ctx.role)} trainers={trainerChoices} branchName={gym.name} />
      {permissionGroups.length > 0 && <RolePermissionsPanel groups={permissionGroups} />}
      <p className="flex items-start gap-2 text-xs text-slate-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        You can only grant roles below your own. Deactivating a login signs that person out everywhere immediately; their past
        payments and records are kept. New logins and resets use a one-time temporary password that must be changed at first sign-in.
      </p>
    </div>
  );
}
